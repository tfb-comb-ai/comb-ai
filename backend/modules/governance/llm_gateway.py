from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import time
import uuid
from collections.abc import AsyncGenerator, AsyncIterator, Callable
from contextlib import AbstractContextManager
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlsplit

import anyio
import httpx
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from contracts.ai_agent import (
    AiModelCheck,
    AiModelCompat,
    AiModelTestOut,
    AiModelThinking,
    ApiFormat,
)
from contracts.errors import (
    AppError,
    ContentBlockedError,
    ContextTooLongError,
    InvalidRequestError,
    NotFoundError,
    RateLimitedError,
    UpstreamError,
    UpstreamRejectedError,
)
from core.crypto import get_cipher
from core.logging import request_id_var
from db.models import AiModel
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url
from modules.governance import ai_agent, ai_usage, anthropic_compat, content_guard, signup
from modules.governance.audit import record as audit_record
from modules.governance.tokens import Principal

log = logging.getLogger(__name__)

LLM_TIMEOUT = 120.0
TEST_TIMEOUT = 30.0

UPSTREAM_TRANSPORT: httpx.AsyncBaseTransport | None = None

SessionFactory = Callable[[], AbstractContextManager[Session]]


ANTHROPIC_VERSION = "2023-06-01"


@dataclass(frozen=True)
class _Target:
    key: str
    base_url: str
    api_format: str
    model: str
    cap: int
    temperature: float | None
    compat: AiModelCompat
    thinking: AiModelThinking | None
    can_see: bool
    guard: content_guard.Config | None = None
    ids: content_guard.Ids | None = None
    quota: int | None = None
    total: int | None = None


@dataclass(frozen=True)
class _Plan:
    url: str
    headers: dict[str, str]
    body: dict[str, Any]
    model: str
    stream: bool
    input_chars: int

    protocol: ApiFormat = "openai_chat"
    convert: bool = False
    guard: content_guard.Config | None = None
    ids: content_guard.Ids | None = None
    quota: int | None = None
    total: int | None = None


def _requested_model(body: dict[str, Any]) -> str | None:
    value = body.get("model")
    return None if value is None else str(value)


def _without_images(messages: Any) -> tuple[Any, bool]:

    if not isinstance(messages, list):
        return messages, False
    found, out = False, []
    for message in messages:
        content = message.get("content") if isinstance(message, dict) else None
        if isinstance(content, list):
            kept = [
                p for p in content if not (isinstance(p, dict) and p.get("type") == "image_url")
            ]
            if len(kept) != len(content):
                found, message = True, {**message, "content": kept}
        out.append(message)
    return out, found


def _select(
    principal: Principal,
    requested: str | None,
    session_factory: SessionFactory,
    caller: content_guard.Caller | None = None,
) -> _Target:

    with session_factory() as session:
        quota, total = signup.llm_limit(session, principal) or (None, None)
        resolved = ai_agent.resolve(session, principal, requested)
        model, provider = resolved.model, resolved.provider
        check_outbound_url(provider.base_url, outbound_policy.rules(session))
        daily = ai_agent.get_settings(session).daily_token_quota
        if daily is not None:
            used = ai_usage.used_today(
                session, tenant_id=principal.tenant_id, actor_id=principal.actor_id
            )
            if used >= daily:
                raise RateLimitedError(
                    "今日额度已用完，请明天再试或联系管理员", params={"reason": "llm_quota_daily"}
                )

        policy = (
            None
            if principal.tenant_id == ai_agent.DEFAULT_TENANT
            else ai_agent.tenant_policy(session, principal.tenant_id)
        )
        if policy is not None and policy.daily_token_quota is not None:
            tenant_used = ai_usage.tenant_used_today(session, tenant_id=principal.tenant_id)
            if tenant_used >= policy.daily_token_quota:
                raise RateLimitedError(
                    "本租户今日额度已用完，请明天再试或联系平台运营方",
                    params={"reason": "llm_quota_tenant"},
                )
        guard = content_guard.active(session)
        ids = None
        if guard is not None:
            caller = caller or content_guard.Caller(request_id_var.get() or uuid.uuid4().hex)
            ids = content_guard.ids_for(session, principal, caller)
        return _Target(
            key=get_cipher().decrypt(provider.api_key_enc),
            base_url=provider.base_url,
            api_format=provider.api_format,
            model=model.model,
            cap=model.max_output_tokens,
            temperature=model.temperature,
            compat=AiModelCompat(**(model.compat or {})),
            thinking=AiModelThinking(**model.thinking) if model.thinking else None,
            can_see="image" in (model.input_modalities or []),
            guard=guard,
            ids=ids,
            quota=quota,
            total=total,
        )


def _input_chars(messages: Any, tools: Any, can_see: bool) -> int:

    text_messages, has_image = _without_images(messages)
    if has_image and not can_see:
        raise InvalidRequestError(
            "这个大模型不能识图，请换一个支持图片输入的大模型，或去掉图片后再发"
        )
    return len(json.dumps(text_messages, ensure_ascii=False)) + len(
        json.dumps(tools or [], ensure_ascii=False)
    )


def _upstream(
    base_url: str, api_format: str, key: str, body: dict[str, Any]
) -> tuple[str, dict[str, str], dict[str, Any]]:

    if api_format == "anthropic":
        url, headers = _anthropic_endpoint(base_url, key)
        return url, headers, anthropic_compat.to_anthropic(body)
    return (
        f"{base_url.rstrip('/')}/chat/completions",
        {"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        body,
    )


def _anthropic_endpoint(base_url: str, key: str) -> tuple[str, dict[str, str]]:

    base = base_url.rstrip("/")
    url = f"{base}/messages" if base.endswith("/v1") else f"{base}/v1/messages"
    headers = {
        "x-api-key": key,
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
    }
    if urlsplit(base).hostname != "api.anthropic.com":
        headers["Authorization"] = f"Bearer {key}"
    return url, headers


def _prepare(
    principal: Principal,
    body: dict[str, Any],
    session_factory: SessionFactory,
    caller: content_guard.Caller | None = None,
) -> _Plan:

    return _chat_plan(_select(principal, _requested_model(body), session_factory, caller), body)


def _chat_plan(target: _Target, body: dict[str, Any]) -> _Plan:

    input_chars = _input_chars(body.get("messages", []), body.get("tools"), target.can_see)
    stream = bool(body.get("stream"))
    sent: dict[str, Any] = {**body, "model": target.model}
    capped = False
    for field in ("max_tokens", "max_completion_tokens"):
        if field in sent:
            sent[field] = _out_cap(sent[field], target.cap, strict=target.quota is not None)
            capped = True
    if not capped:
        sent["max_tokens"] = target.cap
    if target.quota is not None:
        sent.pop("n", None)
    _apply_compat(sent, target.compat)
    _apply_thinking(sent, target.thinking, sent.pop("thinking", None))
    if target.temperature is not None:
        sent["temperature"] = target.temperature
    if stream:
        sent["stream_options"] = {**(body.get("stream_options") or {}), "include_usage": True}
    url, headers, sent = _upstream(target.base_url, target.api_format, target.key, sent)
    anthropic = target.api_format == "anthropic"
    return _Plan(
        url=url,
        headers=headers,
        body=sent,
        model=target.model,
        stream=stream,
        input_chars=input_chars,
        protocol="anthropic" if anthropic else "openai_chat",
        convert=anthropic,
        guard=target.guard,
        ids=target.ids,
        quota=target.quota,
        total=target.total,
    )


def _out_cap(value: Any, cap: int, *, strict: bool) -> int:

    if not value and not strict:
        return cap
    try:
        tokens = int(value)
    except (TypeError, ValueError):
        tokens = 0
    if tokens < 1 or isinstance(value, bool):
        raise InvalidRequestError("max_tokens 必须是正整数", params={"reason": "max_tokens"})
    return min(tokens, cap)


def _passthrough_plan(
    target: _Target, body: dict[str, Any], as_openai: dict[str, Any], beta: str | None
) -> _Plan:

    input_chars = _input_chars(as_openai["messages"], as_openai.get("tools"), target.can_see)
    sent: dict[str, Any] = {
        **body,
        "model": target.model,
        "max_tokens": _out_cap(
            body.get("max_tokens"),
            target.cap,
            strict=target.quota is not None and "max_tokens" in body,
        ),
    }
    if target.temperature is not None:
        sent["temperature"] = target.temperature
    url, headers = _anthropic_endpoint(target.base_url, target.key)
    if beta:
        headers["anthropic-beta"] = beta
    return _Plan(
        url=url,
        headers=headers,
        body=sent,
        model=target.model,
        stream=bool(body.get("stream")),
        input_chars=input_chars,
        protocol="anthropic",
        guard=target.guard,
        ids=target.ids,
        quota=target.quota,
        total=target.total,
    )


def _messages_plan(
    principal: Principal,
    body: dict[str, Any],
    as_openai: dict[str, Any],
    beta: str | None,
    session_factory: SessionFactory,
    caller: content_guard.Caller | None = None,
) -> _Plan:
    target = _select(principal, _requested_model(body), session_factory, caller)
    if target.api_format == "anthropic":
        return _passthrough_plan(target, body, as_openai, beta)
    return _chat_plan(target, as_openai)


def _delta_chars(obj: dict[str, Any]) -> int:

    total = 0
    for choice in obj.get("choices") or []:
        part = choice.get("delta") or choice.get("message") or {}
        for field in ("content", "reasoning_content"):
            value = part.get(field)
            if isinstance(value, str):
                total += len(value)
    return total


class _Meter:
    def __init__(self, stream: bool, *, anthropic: bool = False) -> None:
        self.stream = stream
        self.anthropic = anthropic
        self.usage: dict[str, Any] | None = None
        self.out_chars = 0
        self.received = False
        self._buffer = ""
        self._raw_usage: dict[str, Any] | None = None

    def feed(self, chunk: bytes) -> None:
        self.received = True
        self._buffer += chunk.decode("utf-8", errors="ignore")
        if not self.stream:
            return
        *lines, self._buffer = self._buffer.split("\n")
        for line in lines:
            self._line(line)

    def finish(self) -> None:
        if self.stream:
            self._line(self._buffer)
        else:
            self._parse(self._buffer)

    def _line(self, line: str) -> None:
        line = line.strip()
        if line.startswith("data:"):
            self._parse(line.removeprefix("data:").strip())

    def _parse(self, text: str) -> None:
        if not text or text == "[DONE]":
            return
        try:
            obj = json.loads(text)
        except ValueError:
            return
        if not isinstance(obj, dict):
            return
        if self.anthropic:
            self._anthropic(obj)
            return
        self.out_chars += _delta_chars(obj)
        if isinstance(obj.get("usage"), dict):
            self.usage = obj["usage"]

    def _anthropic(self, obj: dict[str, Any]) -> None:
        kind = obj.get("type")
        usage: Any = None
        if kind == "message_start":
            usage = (obj.get("message") or {}).get("usage")
        elif kind in ("message_delta", "message"):
            usage = obj.get("usage")
        if kind == "content_block_delta":
            delta = obj.get("delta") or {}
            for field in ("text", "thinking"):
                if isinstance(delta.get(field), str):
                    self.out_chars += len(delta[field])
        elif kind == "message":
            for block in obj.get("content") or []:
                if isinstance(block, dict):
                    for field in ("text", "thinking"):
                        if isinstance(block.get(field), str):
                            self.out_chars += len(block[field])
        if isinstance(usage, dict):
            fresh = {k: v for k, v in usage.items() if v is not None}
            self._raw_usage = {**(self._raw_usage or {}), **fresh}
            self.usage = anthropic_compat.openai_usage(self._raw_usage)


class _Reverse:
    def __init__(self, stream: bool) -> None:
        self._stream = anthropic_compat.OpenAIStreamTranslator() if stream else None
        self._raw = b""

    def feed(self, chunk: bytes) -> bytes:
        if self._stream is not None:
            return self._stream.feed(chunk)
        self._raw += chunk
        return b""

    def finish(self) -> bytes:
        if self._stream is not None:
            return self._stream.finish()
        try:
            parsed = json.loads(self._raw)
        except ValueError as exc:
            raise UpstreamError("AI 服务调用失败") from exc
        if not isinstance(parsed, dict):
            raise UpstreamError("AI 服务调用失败")
        response = anthropic_compat.to_openai_response(parsed)
        return json.dumps(response, ensure_ascii=False).encode()


def _account(
    principal: Principal, plan: _Plan, meter: _Meter, session_factory: SessionFactory
) -> int:

    if not meter.received:
        return 0
    usage = meter.usage
    if usage:
        details = usage.get("prompt_tokens_details") or {}
        input_tokens = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
        output_tokens = int(usage.get("completion_tokens") or usage.get("output_tokens") or 0)
        cache_read = int(details.get("cached_tokens") or usage.get("cache_read_input_tokens") or 0)
        cache_write = int(usage.get("cache_creation_input_tokens") or 0)
        estimated = False
    else:
        input_tokens = math.ceil(plan.input_chars / 2)
        output_tokens = math.ceil(meter.out_chars / 2)
        cache_read = cache_write = 0
        estimated = True
    with session_factory() as session:
        ai_usage.record(
            session,
            tenant_id=principal.tenant_id,
            actor_id=principal.actor_id,
            model=plan.model,
            input_tokens=input_tokens,
            cache_read_tokens=cache_read,
            cache_write_tokens=cache_write,
            output_tokens=output_tokens,
            estimated=estimated,
        )
    return input_tokens + output_tokens


def _hold(principal: Principal, plan: _Plan, session_factory: SessionFactory) -> tuple[Any, int]:

    if plan.quota is None:
        return None, 0
    out = max(int(plan.body.get(f) or 0) for f in ("max_tokens", "max_completion_tokens"))
    if out < 1:
        raise InvalidRequestError("max_tokens 必须是正整数", params={"reason": "max_tokens"})
    tokens = math.ceil(plan.input_chars / 2) + out
    with session_factory() as session:
        day = ai_usage.reserve(
            session,
            tenant_id=principal.tenant_id,
            actor_id=principal.actor_id,
            limit=plan.quota,
            tokens=tokens,
        )
        if day is None:
            raise RateLimitedError(
                signup.LLM_QUOTA.format(limit=plan.quota), params={"reason": "llm_quota"}
            )
        if plan.total is not None and not ai_usage.reserve_total(
            session, day=day, limit=plan.total, tokens=tokens
        ):
            raise RateLimitedError(signup.LLM_TOTAL, params={"reason": "llm_quota_total"})
    return day, tokens


async def _relay(
    principal: Principal, plan: _Plan, session_factory: SessionFactory
) -> AsyncGenerator[bytes, None]:

    held_day, held = None, 0
    meter = _Meter(plan.stream, anthropic=plan.protocol == "anthropic" and not plan.convert)
    reverse = _Reverse(plan.stream) if plan.convert else None
    guard = plan.guard
    body = plan.body
    if guard is not None and guard.inbound:
        body, _ = await asyncio.gather(
            _guard_inbound(principal, plan, guard, session_factory),
            _guard_tools(principal, plan, guard, session_factory),
        )
    watch = guard is not None and guard.outbound
    sentry = (
        content_guard.StreamGuard(guard, anthropic=meter.anthropic, ids=_ids(plan))
        if watch and plan.stream and guard is not None
        else None
    )
    whole: list[bytes] | None = [] if watch and not plan.stream else None

    def forward(out: bytes) -> list[bytes]:
        meter.feed(out)
        if whole is not None:
            whole.append(out)
            return []
        return [out] if sentry is None else sentry.feed(out)

    try:
        with anyio.CancelScope(shield=True):
            held_day, held = await run_in_threadpool(_hold, principal, plan, session_factory)
        async with httpx.AsyncClient(
            timeout=LLM_TIMEOUT, follow_redirects=False, transport=UPSTREAM_TRANSPORT
        ) as http:
            try:
                request = http.build_request("POST", plan.url, headers=plan.headers, json=body)
                response = await http.send(request, stream=True)
            except httpx.HTTPError as exc:
                raise UpstreamError("AI 服务调用失败") from exc
            try:
                if response.status_code >= 400:
                    raise await _upstream_failure(response, plan.model)
                async for chunk in response.aiter_bytes():
                    out = chunk if reverse is None else reverse.feed(chunk)
                    if out:
                        for piece in forward(out):
                            yield piece
                        if sentry is not None and sentry.denied():
                            break
            finally:
                await response.aclose()
            stopped = sentry is not None and sentry.denied()
            if reverse is not None and not stopped and (tail := reverse.finish()):
                for piece in forward(tail):
                    yield piece
        meter.finish()
        if whole is not None and guard is not None:
            yield await _guard_answer(
                principal, plan, guard, b"".join(whole), meter, session_factory
            )
        elif sentry is not None:
            for piece in await sentry.finish():
                yield piece
    finally:
        if sentry is not None:
            sentry.cancel()

        def settle() -> None:
            if sentry is not None:
                _audit_guard(principal, plan, "outbound", sentry.verdicts(), session_factory)
            used = _account(principal, plan, meter, session_factory)
            if held_day is not None:
                with session_factory() as session:
                    ai_usage.release(
                        session,
                        tenant_id=principal.tenant_id,
                        actor_id=principal.actor_id,
                        day=held_day,
                        tokens=held,
                        total_actual=used if plan.total is not None else None,
                    )

        with anyio.CancelScope(shield=True):
            await run_in_threadpool(settle)


def _ids(plan: _Plan) -> content_guard.Ids:
    assert plan.ids is not None
    return plan.ids


def _refuse(verdicts: list[content_guard.Verdict]) -> None:

    for verdict in verdicts:
        if verdict.action == "deny":
            if verdict.failed:
                raise UpstreamError("内容安全检查暂时不可用，请稍后再试")
            raise ContentBlockedError("内容未通过安全检查")


async def _guard_tools(
    principal: Principal,
    plan: _Plan,
    guard: content_guard.Config,
    session_factory: SessionFactory,
) -> None:

    texts = content_guard.tool_results(plan.body.get("messages"))
    if not texts:
        return
    ids = _ids(plan)
    verdicts = list(
        await asyncio.gather(
            *(
                content_guard.check(guard, direction=content_guard.INBOUND, content=piece, ids=ids)
                for text in texts
                for piece in content_guard.pieces(text)
            )
        )
    )
    await run_in_threadpool(_audit_guard, principal, plan, "tool", verdicts, session_factory)
    _refuse(verdicts)


async def _guard_inbound(
    principal: Principal,
    plan: _Plan,
    guard: content_guard.Config,
    session_factory: SessionFactory,
) -> dict[str, Any]:

    found = content_guard.inbound(plan.body.get("messages"))
    if found is None:
        return plan.body
    index, content, history = found
    if len(content) > content_guard.MAX_CHARS:
        verdicts = list(
            await asyncio.gather(
                *(
                    content_guard.check(
                        guard, direction=content_guard.INBOUND, content=piece, ids=_ids(plan)
                    )
                    for piece in content_guard.pieces(content)
                )
            )
        )
        await run_in_threadpool(_audit_guard, principal, plan, "inbound", verdicts, session_factory)
        _refuse(verdicts)
        return plan.body
    verdict = await content_guard.check(
        guard,
        direction=content_guard.INBOUND,
        content=content,
        history=history,
        ids=_ids(plan),
    )
    await run_in_threadpool(_audit_guard, principal, plan, "inbound", [verdict], session_factory)
    _refuse([verdict])
    if verdict.action == "mask" and verdict.masked is not None:
        messages = content_guard.replace_user_text(plan.body["messages"], index, verdict.masked)
        return {**plan.body, "messages": messages}
    return plan.body


async def _guard_answer(
    principal: Principal,
    plan: _Plan,
    guard: content_guard.Config,
    raw: bytes,
    meter: _Meter,
    session_factory: SessionFactory,
) -> bytes:

    try:
        obj = json.loads(raw)
    except ValueError:
        return raw
    if not isinstance(obj, dict):
        return raw
    text = content_guard.answer_text(obj, meter.anthropic)
    if not text.strip():
        return raw
    usage = meter.usage or {}
    verdict = await content_guard.check(
        guard,
        direction=content_guard.OUTBOUND,
        content=text,
        ids=_ids(plan),
        token_usage=int(usage.get("completion_tokens") or usage.get("output_tokens") or 0) or None,
    )
    await run_in_threadpool(_audit_guard, principal, plan, "outbound", [verdict], session_factory)
    if verdict.action == "deny":
        obj = content_guard.replace_answer(
            obj, meter.anthropic, content_guard.BLOCKED_REPLY, blocked=True
        )
    elif verdict.action == "mask" and verdict.masked is not None:
        obj = content_guard.replace_answer(obj, meter.anthropic, verdict.masked, blocked=False)
    else:
        return raw
    return json.dumps(obj, ensure_ascii=False).encode()


def _audit_guard(
    principal: Principal,
    plan: _Plan,
    direction: str,
    verdicts: list[content_guard.Verdict],
    session_factory: SessionFactory,
) -> None:

    hits = [
        v
        for v in verdicts
        if not v.failed
        and (
            v.action in ("deny", "mask")
            or (v.action == "log" and (v.rule_id or v.rule_name or v.risk))
        )
    ]
    if not hits:
        return
    with session_factory() as session:
        for v in hits:
            audit_record(
                session,
                actor=principal,
                action="ai.content_guard",
                resource=plan.model,
                detail={
                    "direction": direction,
                    "action": v.action,
                    "rule_id": v.rule_id,
                    "rule_name": v.rule_name,
                    "risk": v.risk,
                    "model": plan.model,
                    "sha256": v.sha256,
                    "request_id": v.request_id,
                },
            )


async def stream_chat(
    principal: Principal,
    body: dict[str, Any],
    *,
    session_factory: SessionFactory,
    caller: content_guard.Caller | None = None,
) -> AsyncIterator[bytes]:

    plan = await run_in_threadpool(_prepare, principal, body, session_factory, caller)
    upstream = _relay(principal, plan, session_factory)
    try:
        async for chunk in upstream:
            yield chunk
    finally:
        await upstream.aclose()


async def stream_messages(
    principal: Principal,
    body: dict[str, Any],
    *,
    session_factory: SessionFactory,
    beta: str | None = None,
    caller: content_guard.Caller | None = None,
) -> AsyncIterator[bytes]:

    model = str(body.get("model") or "")
    sent = anthropic_compat.to_openai(body)
    plan = await run_in_threadpool(
        _messages_plan, principal, body, sent, beta, session_factory, caller
    )
    passthrough = plan.protocol == "anthropic"
    upstream = _relay(principal, plan, session_factory)
    try:
        if not plan.stream:
            raw = b"".join([chunk async for chunk in upstream])
            if passthrough:
                yield raw
                return
            try:
                parsed = json.loads(raw)
            except ValueError as exc:
                raise UpstreamError("AI 服务调用失败") from exc
            if not isinstance(parsed, dict):
                raise UpstreamError("AI 服务调用失败")
            yield json.dumps(
                anthropic_compat.from_openai(parsed, model=model), ensure_ascii=False
            ).encode()
            return
        translator = None if passthrough else anthropic_compat.StreamTranslator(model)
        yielded = False
        try:
            async for chunk in upstream:
                for frame in [chunk] if translator is None else translator.feed(chunk):
                    yielded = True
                    yield frame
        except (AppError, httpx.HTTPError) as exc:
            failure = exc if isinstance(exc, AppError) else UpstreamError("AI 服务调用失败")
            if not yielded:
                if failure is exc:
                    raise
                raise failure from exc
            log.warning("大模型网关：Claude 协议流式中途失败：%s", _redact(str(exc)))
            yield anthropic_compat.error_event(failure.http_status, failure.message)
            return
        for frame in translator.finish() if translator is not None else []:
            yield frame
    finally:
        await upstream.aclose()


_LONG_SECRET = re.compile(r"(?i)(sk-|pat_|bearer\s+|api[_-]?key[\"':=\s]+)[A-Za-z0-9._\-]{6,}")
_OPAQUE = re.compile(r"[A-Za-z0-9+/_\-]{32,}")

_CONTEXT_OVERFLOW = re.compile(
    r"(?i)context_length_exceeded|maximum context length|context length|context window|"
    r"too many tokens|prompt is too long|input is too long|"
    r"超出.{0,6}(上下文|长度)|超过.{0,6}(上下文|长度)"
)


def _redact(text: str) -> str:

    text = _LONG_SECRET.sub(lambda m: m.group(1) + "***", text)
    return _OPAQUE.sub("***", " ".join(text.split()))[:300]


async def _upstream_failure(response: httpx.Response, model: str) -> Exception:

    status = response.status_code
    try:
        raw = (await response.aread())[:4000].decode("utf-8", errors="replace")
    except httpx.HTTPError:
        raw = ""
    log.warning("大模型网关：上游 %s 返回 HTTP %s：%s", model, status, _redact(raw))
    if status == 429:
        return RateLimitedError("服务商限流或额度用完，请稍后再试")
    if status in (400, 413) and _CONTEXT_OVERFLOW.search(raw):
        return ContextTooLongError("请求超出了大模型的上下文长度")
    if 400 <= status < 500 and status != 408:
        hint = _HINTS.get(status, "服务商拒绝了这次请求")
        return UpstreamRejectedError(
            f"服务商拒绝了这次请求（HTTP {status}：{hint}），请管理员检查大模型配置"
        )
    return UpstreamError("AI 服务调用失败")


async def primed(first: bytes, rest: AsyncIterator[bytes]) -> AsyncIterator[bytes]:

    try:
        yield first
        async for chunk in rest:
            yield chunk
    finally:
        await rest.aclose()  # type: ignore[attr-defined]


_HINTS = {
    400: "请求被服务商拒绝，检查模型名是否正确",
    401: "密钥无效或没有权限",
    403: "密钥无效或没有权限",
    404: "地址或模型名不对",
    429: "服务商限流或额度用完",
}


def _apply_thinking(sent: dict[str, Any], thinking: AiModelThinking | None, requested: Any) -> None:

    if thinking is None:
        return
    level_id = str(requested) if requested is not None else thinking.default
    if level_id is None:
        return
    level = thinking.level(level_id)
    if level is None:
        raise InvalidRequestError(f"这个大模型没有「{level_id}」这一档思考强度")
    sent.update(level.params)


def _apply_compat(sent: dict[str, Any], compat: AiModelCompat) -> None:

    if not compat.strict and isinstance(sent.get("tools"), list):
        sent["tools"] = [
            {**tool, "function": {k: v for k, v in tool["function"].items() if k != "strict"}}
            if isinstance(tool, dict) and isinstance(tool.get("function"), dict)
            else tool
            for tool in sent["tools"]
        ]
    if not compat.parallel_tool_calls:
        sent.pop("parallel_tool_calls", None)
    if not compat.tool_choice_required and sent.get("tool_choice") == "required":
        sent["tool_choice"] = "auto"
    if compat.max_tokens_field is not None:
        other = "max_completion_tokens" if compat.max_tokens_field == "max_tokens" else "max_tokens"
        if other in sent:
            sent[compat.max_tokens_field] = sent.pop(other)


def _test_plan(model_id: int, session_factory: SessionFactory) -> _Target:
    with session_factory() as session:
        model = session.get(AiModel, model_id)
        if model is None:
            raise NotFoundError("模型不存在")
        provider = model.provider
        if not provider.api_key_enc:
            raise InvalidRequestError("这个服务商还没有填密钥")
        check_outbound_url(provider.base_url, outbound_policy.rules(session))
        return _Target(
            key=get_cipher().decrypt(provider.api_key_enc),
            base_url=provider.base_url,
            api_format=provider.api_format,
            model=model.model,
            cap=model.max_output_tokens,
            temperature=model.temperature,
            compat=AiModelCompat(**(model.compat or {})),
            thinking=None,
            can_see=False,
        )


_PING_TOOL = {
    "type": "function",
    "function": {
        "name": "ping",
        "description": "连通性测试用的工具",
        "parameters": {"type": "object", "properties": {}},
    },
}


async def test_model(model_id: int, *, session_factory: SessionFactory) -> AiModelTestOut:

    target = await run_in_threadpool(_test_plan, model_id, session_factory)
    base = {
        "model": target.model,
        "max_tokens": 16,
        "messages": [{"role": "user", "content": "ping"}],
    }
    variants: list[tuple[Literal["basic", "tools", "stream"], dict[str, Any]]] = [
        ("basic", {}),
        ("tools", {"tools": [_PING_TOOL], "tool_choice": "auto"}),
        ("stream", {"stream": True}),
    ]
    checks: list[AiModelCheck] = []
    latency = 0
    async with httpx.AsyncClient(
        timeout=TEST_TIMEOUT, follow_redirects=False, transport=UPSTREAM_TRANSPORT
    ) as http:
        for name, extra in variants:
            payload = {**base, **extra}
            _apply_compat(payload, target.compat)

            url, headers, payload = _upstream(
                target.base_url, target.api_format, target.key, payload
            )
            started = time.monotonic()
            try:
                async with http.stream("POST", url, headers=headers, json=payload) as response:
                    await response.aread()
                    status = response.status_code
            except httpx.HTTPError:
                checks.append(AiModelCheck(name=name, ok=False, message="连不上服务商"))
                continue
            if name == "basic":
                latency = round((time.monotonic() - started) * 1000)
            hint = _HINTS.get(status, "服务商返回了错误")
            checks.append(
                AiModelCheck(
                    name=name,
                    ok=status < 400,
                    message="正常" if status < 400 else f"HTTP {status}：{hint}",
                )
            )
    failed = [c for c in checks if not c.ok]
    message = (
        "连接正常"
        if not failed
        else "；".join(f"{_CHECK_NAMES[c.name]}：{c.message}" for c in failed)
    )
    return AiModelTestOut(ok=not failed, latency_ms=latency, message=message, checks=checks)


_CHECK_NAMES = {"basic": "最小请求", "tools": "带工具的请求", "stream": "流式请求"}
