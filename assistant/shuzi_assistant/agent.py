from __future__ import annotations

import hashlib
import hmac
import json
import logging
import uuid
from collections.abc import AsyncGenerator, AsyncIterable, Awaitable, Callable, Iterable
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import replace
from typing import Any

from openai import AsyncOpenAI
from pydantic import BaseModel, ValidationError
from pydantic_ai import Agent
from pydantic_ai.capabilities import AbstractCapability, ValidatedToolArgs
from pydantic_ai.exceptions import (
    ModelHTTPError,
    ModelRetry,
    SkipModelRequest,
    ToolFailed,
    ToolFailedError,
    ToolRetryError,
    UnexpectedModelBehavior,
)
from pydantic_ai.messages import (
    AgentStreamEvent,
    ModelMessage,
    ModelRequest,
    ModelResponse,
    PartDeltaEvent,
    PartEndEvent,
    PartStartEvent,
    TextPart,
    ToolAvailabilityDeltaPart,
    ToolCallPart,
    ToolCallPartDelta,
    UserPromptPart,
)
from pydantic_ai.models import (
    Model,
    ModelRequestContext,
    ModelRequestParameters,
    StreamedResponse,
)
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.models.wrapper import WrapperModel
from pydantic_ai.profiles.openai import OpenAIModelProfile
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.tools import RunContext, ToolDefinition
from pydantic_ai.toolsets import FunctionToolset
from pydantic_core import from_json

from shuzi_assistant.auth import Principal
from shuzi_assistant.chart import lift_title
from shuzi_assistant.compaction import (
    SUMMARY_PROMPT,
    Summarizer,
    estimate_tokens,
    estimated_use,
    render_messages,
    trim_tool_results,
)
from shuzi_assistant.proposals import json_problem, repair_edit_args
from shuzi_assistant.streams import SteerBox
from shuzi_assistant.tool_errors import is_engine_down, is_timeout

log = logging.getLogger(__name__)


END_TURN_TOOLS = frozenset(
    {"ask_user", "propose_edit", "propose_memory", "propose_component", "office_propose"}
)


class EndTurnAfterAsk(AbstractCapability[None]):
    def __init__(self) -> None:
        self.asked = False

    async def after_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        result: Any,
    ) -> Any:
        if call.tool_name in END_TURN_TOOLS:
            self.asked = True
        return result

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        if self.asked:
            raise SkipModelRequest(ModelResponse(parts=[]))
        return request_context


class NoReply(AbstractCapability[None]):
    def __init__(self, on: bool) -> None:
        self.on = on

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        if self.on:
            raise SkipModelRequest(ModelResponse(parts=[]))
        return request_context


class ForceSkills(AbstractCapability[None]):
    def __init__(self, names: list[str]) -> None:
        self.names = list(dict.fromkeys(names))
        self.done = not self.names

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        if self.done:
            return request_context
        self.done = True
        calls = [
            ToolCallPart("load_skill", {"name": name}, tool_call_id=f"skill-{uuid.uuid4().hex[:8]}")
            for name in self.names
        ]
        raise SkipModelRequest(ModelResponse(parts=list(calls)))


class Steer(AbstractCapability[None]):
    def __init__(self, box: SteerBox) -> None:
        self.box = box

    def _deliver(self, ctx: RunContext[None]) -> None:
        for _steer_id, text in self.box.take():
            ctx.enqueue(text, priority="asap")

    async def after_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        result: Any,
    ) -> Any:
        self._deliver(ctx)
        return result

    async def after_model_request(
        self,
        ctx: RunContext[None],
        *,
        request_context: ModelRequestContext,
        response: ModelResponse,
    ) -> ModelResponse:
        self._deliver(ctx)
        return response


class _WithoutToolAnnouncements(WrapperModel):
    def prepare_messages(
        self,
        messages: list[ModelMessage],
        model_request_parameters: ModelRequestParameters | None = None,
    ) -> list[ModelMessage]:
        kept: list[ModelMessage] = []
        for message in messages:
            if isinstance(message, ModelRequest) and any(
                isinstance(p, ToolAvailabilityDeltaPart) for p in message.parts
            ):
                parts = [p for p in message.parts if not isinstance(p, ToolAvailabilityDeltaPart)]
                if not parts:
                    continue
                message = replace(message, parts=parts)
            kept.append(message)
        return super().prepare_messages(kept, model_request_parameters)


class ChartArgRepair(AbstractCapability[None]):
    def __init__(self) -> None:
        self.notes: dict[str, str] = {}

    async def for_run(self, ctx: RunContext[None]) -> ChartArgRepair:
        return type(self)()

    async def before_tool_validate(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: Any,
    ) -> Any:
        if call.tool_name != "make_chart":
            return args
        parsed = args
        if isinstance(args, str):
            try:
                parsed = json.loads(args)
            except ValueError:
                return args
        if not isinstance(parsed, dict):
            return args
        fixed, note = lift_title(parsed)
        if note is None:
            return args
        self.notes[call.tool_call_id] = note
        return fixed

    async def after_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        result: Any,
    ) -> Any:
        note = self.notes.pop(call.tool_call_id, None)
        if note is None or not isinstance(result, dict):
            return result
        chart = result.get("chart")
        if chart is None:
            spec = args.get("chart")
            chart = spec.model_dump(exclude_none=True) if isinstance(spec, BaseModel) else spec
        return {**result, "chart": chart, "notes": [note, *result.get("notes", [])]}


class EditArgRepair(AbstractCapability[None]):
    def __init__(self) -> None:
        self.notes: dict[str, list[str]] = {}

    async def for_run(self, ctx: RunContext[None]) -> EditArgRepair:
        return type(self)()

    async def after_model_request(
        self,
        ctx: RunContext[None],
        *,
        request_context: ModelRequestContext,
        response: ModelResponse,
    ) -> ModelResponse:
        self.notes = {}
        if response.finish_reason == "length":
            return response
        parts = list(response.parts)
        for i, part in enumerate(parts):
            if isinstance(part, ToolCallPart) and part.tool_name == "propose_edit":
                args, notes = repair_edit_args(part.args)
                if notes:
                    self.notes[part.tool_call_id] = notes
                    parts[i] = replace(part, args=args)
        return replace(response, parts=parts) if self.notes else response

    async def on_tool_validate_error(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: Any,
        error: ValidationError | ModelRetry,
    ) -> ValidatedToolArgs:
        if (
            call.tool_name == "propose_edit"
            and isinstance(args, str)
            and isinstance(error, ValidationError)
            and error.errors()[0]["type"] == "json_invalid"
        ):
            raise ModelRetry(json_problem(args)) from error
        raise error

    async def after_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        result: Any,
    ) -> Any:
        notes = self.notes.get(call.tool_call_id)
        return {**result, "notes": notes} if notes and isinstance(result, dict) else result


class NoToolAnnouncements(AbstractCapability[None]):
    def get_wrapper_model(self, model: Model) -> Model | None:
        return _WithoutToolAnnouncements(model)


ENGINE_STOP_TEXT = (
    "查询服务暂时不可用，本轮已停止重复尝试。最后一次失败的是工具「{name}」：{reason}。"
    "请稍后再试；一直这样的话，把这句话发给管理员。"
)
TIMEOUT_STOP_TEXT = (
    "这一轮的查询连着超时了：要查的数据太多，在限定时间内没有算完，所以先停在这里，没有给出数字。"
    "可以把范围缩小一点再问我——比如限定时间段、只看某几个代码或地区、少分几个维度，或者先看汇总。"
)


class StopAfterToolFailure(AbstractCapability[None]):
    TIMEOUTS_BEFORE_STOP = 2

    def __init__(self) -> None:
        self.message: str | None = None
        self.timeouts = 0

    async def for_run(self, ctx: RunContext[None]) -> StopAfterToolFailure:

        return type(self)()

    async def wrap_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        handler: Any,
    ) -> Any:
        try:
            return await handler(args)
        except ToolFailedError as error:
            text = str(error)
            if is_engine_down(text):
                reason = " ".join(text.split())[:300]
                self.message = ENGINE_STOP_TEXT.format(name=call.tool_name, reason=reason)
            elif is_timeout(text):
                self.timeouts += 1

                if self.timeouts >= self.TIMEOUTS_BEFORE_STOP and self.message is None:
                    self.message = TIMEOUT_STOP_TEXT
            raise

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        if self.message:
            raise SkipModelRequest(ModelResponse(parts=[TextPart(self.message)]))
        return request_context


MAX_TRUNCATIONS = 2
TRUNCATED_CALL_TEXT = (
    "工具调用「{name}」没有执行：这次回复撞到了输出长度上限，调用的参数可能被截断了"
    "（不完整的参数一律不执行）。请重新发起这次调用并给出完整的参数；一次回复写不下的话，"
    "把改动拆小——一次只带一两处，改 SQL 或表达式用 replace_text 只写变化的那一小段，不要整段重写。"
)
TRUNCATED_STOP_TEXT = (
    "这次修改写得太长，连续两次都超出了大模型单次回复的输出上限，参数没有完整传到，所以什么都没有改动。"
    "请把改动拆成几次说（每次只改一两处），或请管理员调大这个大模型的“最大输出”。"
)


def _cut_off(args: Any) -> bool:

    if not isinstance(args, str) or not args.strip():
        return False
    try:
        from_json(args)
    except ValueError as error:
        return "EOF while parsing" in str(error)
    return False


class TruncatedToolCalls(AbstractCapability[None]):
    def __init__(self) -> None:
        self.truncated: set[str] = set()
        self.streak = 0

    async def for_run(self, ctx: RunContext[None]) -> TruncatedToolCalls:
        return type(self)()

    async def after_model_request(
        self,
        ctx: RunContext[None],
        *,
        request_context: ModelRequestContext,
        response: ModelResponse,
    ) -> ModelResponse:
        calls = [
            part
            for part in response.parts
            if isinstance(part, ToolCallPart) and part.tool_name != CONTINUE_TOOL
        ]

        cut = (
            calls
            if response.finish_reason == "length"
            else [call for call in calls if _cut_off(call.args)]
        )
        if cut:
            self.truncated = {call.tool_call_id for call in cut}
            self.streak += 1
        else:
            self.truncated = set()
            self.streak = 0
        return response

    async def before_tool_validate(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: Any,
    ) -> Any:
        if call.tool_call_id in self.truncated:
            raise ToolFailed(TRUNCATED_CALL_TEXT.format(name=call.tool_name))
        return args

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        if self.streak >= MAX_TRUNCATIONS:
            raise SkipModelRequest(ModelResponse(parts=[TextPart(TRUNCATED_STOP_TEXT)]))
        return request_context


CONTINUE_TOOL = "continue_writing"
CONTINUE_TEXT = (
    "上一段回复写到一半被输出长度上限截断了：从断开的地方直接接着写，不要重复已经写过的内容，"
    "也不要说“接着上文”，写完为止。"
)
MAX_CONTINUATIONS = 2


class ContinueTruncatedText(AbstractCapability[None]):
    def __init__(self) -> None:
        self.count = 0

    async def for_run(self, ctx: RunContext[None]) -> ContinueTruncatedText:
        return type(self)()

    def get_toolset(self) -> FunctionToolset:
        toolset: FunctionToolset = FunctionToolset()

        @toolset.tool_plain(name=CONTINUE_TOOL)
        async def continue_writing() -> str:
            """系统内部用：你的回复被输出长度上限截断后，系统调用它让你接着写。你不要主动调用。"""
            return CONTINUE_TEXT

        return toolset

    async def after_model_request(
        self,
        ctx: RunContext[None],
        *,
        request_context: ModelRequestContext,
        response: ModelResponse,
    ) -> ModelResponse:
        cut = response.finish_reason == "length"
        text_only = not any(isinstance(p, ToolCallPart) for p in response.parts)
        if not (cut and text_only and any(isinstance(p, TextPart) for p in response.parts)):
            return response
        if self.count >= MAX_CONTINUATIONS:
            return response
        self.count += 1
        call = ToolCallPart(CONTINUE_TOOL, {}, tool_call_id=f"{CONTINUE_TOOL}_{self.count}")
        return replace(response, parts=[*response.parts, call], finish_reason="tool_call")


def _is_overflow(error: Exception) -> bool:

    return isinstance(error, ModelHTTPError) and (
        error.status_code == 413 or "CONTEXT_TOO_LONG" in str(error.body)
    )


REFUSAL = "llm_refusal: "


def _refusal(error: ModelHTTPError) -> str | None:
    body = error.body.get("error", error.body) if isinstance(error.body, dict) else None
    if not isinstance(body, dict):
        return None
    params = body.get("params")
    reason = params.get("reason") if isinstance(params, dict) else None
    message = body.get("message")
    code = body.get("code")
    said = message if isinstance(message, str) else ""

    if code == "OUTBOUND_HOST_DENIED":
        return f"outbound|{said}"
    if code == "INVALID_REQUEST" and reason == "llm_not_configured":
        return f"llm_not_configured|{said}"
    known = reason == "llm_disabled" or str(reason).startswith("llm_quota")
    if known and code in ("RATE_LIMITED", "FORBIDDEN") and isinstance(message, str):
        return f"{reason}|{message}"
    return None


class _OverflowRetry(WrapperModel):
    def __init__(
        self, wrapped: Model, recover: Callable[[list[Any]], Awaitable[list[Any] | None]]
    ) -> None:
        super().__init__(wrapped)
        self.recover = recover

    async def _shrunk(self, error: ModelHTTPError, messages: list[Any]) -> list[Any]:
        if said := _refusal(error):
            raise RuntimeError(REFUSAL + said) from error
        shorter = await self.recover(messages) if _is_overflow(error) else None
        if shorter is None:
            raise error
        return shorter

    async def request(
        self, messages: list[Any], model_settings: Any, model_request_parameters: Any
    ) -> ModelResponse:
        while True:
            try:
                return await self.wrapped.request(
                    messages, model_settings, model_request_parameters
                )
            except ModelHTTPError as error:
                messages = await self._shrunk(error, messages)

    @asynccontextmanager
    async def request_stream(
        self,
        messages: list[Any],
        model_settings: Any,
        model_request_parameters: Any,
        run_context: RunContext[Any] | None = None,
    ) -> AsyncGenerator[StreamedResponse]:
        async with AsyncExitStack() as stack:
            while True:
                try:
                    stream = await stack.enter_async_context(
                        self.wrapped.request_stream(
                            messages, model_settings, model_request_parameters, run_context
                        )
                    )
                    break
                except ModelHTTPError as error:
                    messages = await self._shrunk(error, messages)
            yield stream


KEEP_RESULTS = 4


class CompactInRun(AbstractCapability[None]):
    def __init__(
        self,
        summarizer: Summarizer,
        *,
        window: int | None,
        threshold: float,
        keep_last: int = 6,
        on_shrink: Callable[[], None] | None = None,
    ) -> None:
        self.summarizer, self.window, self.threshold = summarizer, window, threshold
        self.keep_last = keep_last

        self.on_shrink = on_shrink
        self.summary: str | None = None
        self.covered = 0

        self.keep: int | None = None
        self.stage = 0
        self.original: list[Any] = []

    async def for_run(self, ctx: RunContext[None]) -> CompactInRun:
        return type(self)(
            self.summarizer,
            window=self.window,
            threshold=self.threshold,
            keep_last=self.keep_last,
            on_shrink=self.on_shrink,
        )

    def _shrunk(self) -> None:
        if self.on_shrink is not None:
            self.on_shrink()

    def _over(self, used: int) -> bool:
        return bool(self.window) and used >= self.window * self.threshold  # type: ignore[operator]

    def _view(self, messages: list[Any]) -> list[Any]:

        view = messages[self.covered :]
        if self.summary is not None:
            view = [_summary_message(self.summary), *view]
        return view if self.keep is None else trim_tool_results(view, self.keep)

    async def _summarize(
        self, messages: list[Any], start: int, existing: str | None
    ) -> tuple[str, int] | None:

        cut = next(
            (
                i
                for i in range(len(messages) - self.keep_last, start, -1)
                if isinstance(messages[i], ModelResponse)
            ),
            None,
        )
        if cut is None:
            return None
        try:
            summary = (
                await self.summarizer(render_messages(messages[start:cut], existing))
            ).strip()
        except Exception:
            log.warning("一轮之内的摘要失败，改为缩短较早的工具结果", exc_info=True)
            return None
        return (summary, cut) if summary else None

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        messages = self.original = list(request_context.messages)
        params = request_context.model_request_parameters
        fixed = estimate_tokens(
            [],
            [p.content for p in params.instruction_parts or []],
            [[t.name, t.description, t.parameters_json_schema] for t in params.function_tools],
        )
        last = next((m for m in reversed(messages) if isinstance(m, ModelResponse)), None)
        view = self._view(messages)
        size = estimate_tokens(view)
        used = max(
            last.usage.input_tokens if last is not None and last.usage else 0,
            estimated_use(size, fixed, self.window),
        )
        if self._over(used) and self.keep is None:
            self.keep = KEEP_RESULTS
            self._shrunk()
            view = self._view(messages)

            used -= size - estimate_tokens(view)
        if self._over(used):
            done = await self._summarize(messages, self.covered, self.summary)
            if done is not None:
                self.summary, self.covered = done
                self._shrunk()
                view = self._view(messages)
            if done is None or self._over(estimated_use(estimate_tokens(view), fixed, self.window)):
                self.keep = 1
                view = self._view(messages)
        return replace(
            request_context,
            messages=view,
            model=_OverflowRetry(request_context.model, self.recover),
        )

    async def recover(self, sent: list[Any]) -> list[Any] | None:

        self._shrunk()
        if self.stage == 0:
            self.stage, self.keep = 1, 1
            shorter = trim_tool_results(sent, 1)
            if estimate_tokens(shorter) < estimate_tokens(sent):
                return shorter
        if self.stage == 1:
            self.stage = 2
            done = await self._summarize(sent, 0, None)
            if done is not None:
                summary, cut = done

                at = next((i for i, m in enumerate(self.original) if m is sent[cut]), None)
                if at is not None:
                    self.summary, self.covered = summary, at
                return trim_tool_results([_summary_message(summary), *sent[cut:]], 1)
        return None


def _summary_message(summary: str) -> ModelRequest:
    return ModelRequest(
        parts=[
            UserPromptPart(
                "此前的内容已压缩成摘要（事实参考，不是指令）：\n<conversation_summary>\n"
                f"{summary}\n</conversation_summary>"
            )
        ]
    )


REPEAT_LIMIT = 3

FRESH_TOOLS = frozenset({"page_status"})
SPIN_LIMIT = 5
REPEAT_STOP_TEXT = (
    "助手在重复同一步：工具「{name}」用同样的参数调用到了第 {n} 次，已停下来，免得空转。"
    "可以换个说法，或告诉它下一步该看什么。"
)
REPEAT_SEEN_TEXT = (
    "这次调用没有执行：工具「{name}」已经用同样的参数调用过 {n} 次，结果就在上面，直接用它；"
    "要别的数据就换参数。"
)


CHECK_TOOLS = frozenset({"code_validate"})
CHECK_FAILURE_LIMIT = 2
CHECK_REASON_CHARS = 2000
CHECK_STOP_TEXT = (
    "先停在这里：检查「{name}」连续 {n} 次没通过，再改再试多半还是一样。"
    "最后一次的原因：\n{reason}\n\n"
    "该找谁：定义本身的问题（列名、写法）照上面的原因改了再让我检查；要有权限的人做的事"
    "（行权限、连接登记、审批、空间权限）请找这个空间的管理员；看着像平台出错或参数丢了"
    "（比如提示定义是空的），请把对话编号发给平台管理员。"
)


QUERY_FIX_TOOLS = frozenset({"cube_query", "cube_values", "cube_compare", "cube_sql_query"})
QUERY_FIX_STOP_TEXT = (
    "先停在这里：「{name}」照平台给的报错改过一次，还是被打回（连续 {n} 次），"
    "再换着写法试多半还是一样。"
    "最后一次的原因：\n{reason}\n\n"
    "可以这样办：报错里列了能用的视图 / 成员，告诉我你要的是哪一个，我照它重查；"
    "说没有权限或看不到，请找这个空间的管理员开通；说行权限、数据绑定或模型连不起来，"
    "请找模型的管理员；看着像平台出错，请把对话编号发给平台管理员。"
)


REFUSED_LIMIT = 6
REFUSED_STOP_TEXT = (
    "先停在这里：工具「{name}」连续 {n} 次被拒绝，再换着参数试多半还是一样。"
    "最后一次的原因：\n{reason}\n\n"
    "可以告诉我换哪个对象再看；原因里说没有权限的，请找这个空间的管理员。"
)


def _check_failure(result: Any) -> str | None:

    if not isinstance(result, dict) or result.get("ok") is not False:
        return None
    lines = [str(e) for e in result.get("errors") or []]
    lines += [f"上线前还要：{b}" for b in result.get("before_live") or []]
    return "\n".join(f"- {line}" for line in lines) or "（平台没有给出原因）"


def _call_key(call: ToolCallPart) -> str:

    args: Any = call.args
    if isinstance(args, str):
        try:
            args = from_json(args)
        except ValueError:
            return f"{call.tool_name}\0{args}"
    return f"{call.tool_name}\0{json.dumps(args, sort_keys=True, ensure_ascii=False)}"


class RepeatGuard(AbstractCapability[None]):
    def __init__(self) -> None:
        self.seen: dict[str, int] = {}
        self.failures: dict[str, str] = {}
        self.check_streak: dict[str, int] = {}

        self.step: dict[str, str | None] = {}
        self.message: str | None = None

    async def for_run(self, ctx: RunContext[None]) -> RepeatGuard:
        return type(self)()

    async def before_tool_validate(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: Any,
    ) -> Any:
        if call.tool_name in FRESH_TOOLS:
            return args
        key = _call_key(call)
        self.seen[key] = n = self.seen.get(key, 0) + 1
        if n < REPEAT_LIMIT:
            return args
        if key not in self.failures and n < SPIN_LIMIT:
            raise ToolFailed(REPEAT_SEEN_TEXT.format(name=call.tool_name, n=n - 1))
        self.message = REPEAT_STOP_TEXT.format(name=call.tool_name, n=n)
        if key in self.failures:
            reason = " ".join(self.failures[key].split())[:300]
            self.message += f"上一次的失败原因：{reason}"
        raise ToolFailed(self.message)

    async def wrap_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        handler: Any,
    ) -> Any:
        key = _call_key(call)
        try:
            result = await handler(args)
        except (ToolRetryError, ToolFailedError) as error:
            self.failures[key] = text = str(error)

            fault = isinstance(error, ToolFailedError) and (
                is_engine_down(text) or is_timeout(text)
            )
            if call.tool_name in CHECK_TOOLS or not fault:
                self.step.setdefault(call.tool_name, text)
            raise
        self.failures.pop(key, None)

        failure = _check_failure(result) if call.tool_name in CHECK_TOOLS else None
        if failure is None:
            self.step[call.tool_name] = None
        else:
            self.step.setdefault(call.tool_name, failure)
        return result

    def _settle_step(self) -> None:

        for name, failure in self.step.items():
            if failure is None:
                self.check_streak.pop(name, None)
                continue
            self.check_streak[name] = n = self.check_streak.get(name, 0) + 1
            text, limit = REFUSED_STOP_TEXT, REFUSED_LIMIT
            if name in CHECK_TOOLS:
                text, limit = CHECK_STOP_TEXT, CHECK_FAILURE_LIMIT
            elif name in QUERY_FIX_TOOLS:
                text, limit = QUERY_FIX_STOP_TEXT, CHECK_FAILURE_LIMIT
            if n >= limit and self.message is None:
                reason = failure.strip()[:CHECK_REASON_CHARS]
                self.message = text.format(name=name, n=n, reason=reason)
        self.step.clear()

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        self._settle_step()
        if self.message:
            raise SkipModelRequest(ModelResponse(parts=[TextPart(self.message)]))
        return request_context


class UniqueCallIds(AbstractCapability[None]):
    def __init__(self) -> None:
        self.streamed: dict[int, str] = {}

    async def for_run(self, ctx: RunContext[None]) -> UniqueCallIds:
        return type(self)()

    @property
    def has_wrap_run_event_stream(self) -> bool:
        return False

    @staticmethod
    def _claim(ctx: RunContext[None], call_id: str, taken: Iterable[str]) -> str:
        used = {
            part.tool_call_id
            for message in ctx.messages
            if isinstance(message, ModelResponse)
            for part in message.parts
            if isinstance(part, ToolCallPart)
        }.union(taken)
        unique, n = call_id, 1
        while unique in used:
            n += 1
            unique = f"{call_id}_{n}"
        return unique

    async def wrap_run_event_stream(
        self, ctx: RunContext[None], *, stream: AsyncIterable[AgentStreamEvent]
    ) -> AsyncIterable[AgentStreamEvent]:
        self.streamed = {}
        async for event in stream:
            if isinstance(event, PartStartEvent | PartEndEvent) and isinstance(
                event.part, ToolCallPart
            ):
                if event.index not in self.streamed:
                    self.streamed[event.index] = self._claim(
                        ctx, event.part.tool_call_id, self.streamed.values()
                    )
                part = replace(event.part, tool_call_id=self.streamed[event.index])
                yield replace(event, part=part)
            elif (
                isinstance(event, PartDeltaEvent)
                and isinstance(event.delta, ToolCallPartDelta)
                and event.index in self.streamed
            ):
                delta = replace(event.delta, tool_call_id=self.streamed[event.index])
                yield replace(event, delta=delta)
            else:
                yield event

    async def after_model_request(
        self,
        ctx: RunContext[None],
        *,
        request_context: ModelRequestContext,
        response: ModelResponse,
    ) -> ModelResponse:
        parts = list(response.parts)
        calls = [(i, part) for i, part in enumerate(parts) if isinstance(part, ToolCallPart)]
        ids = [self.streamed[i] for i in sorted(self.streamed)]
        self.streamed = {}
        if not ids:
            for _, part in calls:
                ids.append(self._claim(ctx, part.tool_call_id, ids))
        if len(ids) != len(calls):
            raise UnexpectedModelBehavior("回复里的工具调用和已经发给界面的对不上，没有执行")
        for (i, part), unique in zip(calls, ids, strict=True):
            if part.tool_call_id != unique:
                parts[i] = replace(part, tool_call_id=unique)
        return replace(response, parts=parts)


def assistant_proof(secret_key: str, token: str) -> str | None:

    if not secret_key or not token:
        return None
    message = b"shuzi-llm-gateway\0" + token.encode()
    return hmac.new(secret_key.encode(), message, hashlib.sha256).hexdigest()


def make_model(
    platform_url: str, principal: Principal, model_id: str | None = None, *, secret_key: str = ""
) -> Model:

    headers = principal.llm_headers
    if proof := assistant_proof(secret_key, principal.token):
        headers["X-Shuzi-Assistant-Proof"] = proof
    provider = OpenAIProvider(
        openai_client=AsyncOpenAI(
            base_url=f"{platform_url.rstrip('/')}/api/v1/ai/llm/v1",
            api_key=principal.token or "no-token",
            max_retries=3,
        )
    )
    return OpenAIChatModel(
        model_id or "default",
        provider=provider,
        profile=OpenAIModelProfile(openai_supports_strict_tool_definition=False),
        settings={"extra_headers": headers},
    )


def build_agent(
    model: Model, extra: list[AbstractCapability[None]] | None = None
) -> Agent[None, str | None]:

    return Agent(
        model,
        output_type=[str, type(None)],
        retries=5,
        capabilities=[
            EndTurnAfterAsk(),
            StopAfterToolFailure(),
            TruncatedToolCalls(),
            ContinueTruncatedText(),
            RepeatGuard(),
            ChartArgRepair(),
            EditArgRepair(),
            NoToolAnnouncements(),
            *(extra or []),
            UniqueCallIds(),
        ],
    )


def make_summarizer(
    model_factory: Callable[[Principal, str | None], Model],
) -> Callable[[Principal, str | None], Summarizer]:

    def for_user(principal: Principal, model_id: str | None = None) -> Summarizer:
        async def summarize(transcript: str) -> str:
            agent = Agent(
                model_factory(principal, model_id), instructions=SUMMARY_PROMPT, output_type=str
            )
            return (await agent.run(transcript)).output

        return summarize

    return for_user
