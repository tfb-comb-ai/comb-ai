from __future__ import annotations

import codecs
import json
import shutil
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import duckdb
import httpx
import pyarrow as pa
import pyarrow.parquet as pq
from sqlalchemy.orm import Session, sessionmaker

from contracts.errors import (
    AppError,
    ErrorCode,
    InvalidRequestError,
    OutboundHostDeniedError,
    RunCancelledError,
)
from contracts.flow import (
    AggregateConfig,
    Condition,
    ConditionConfig,
    DatabaseConfig,
    EndConfig,
    FileConfig,
    FlowNode,
    HttpConfig,
    IterateConfig,
    LandConfig,
    LoopConfig,
    NotifyConfig,
    ObjectConfig,
    PollConfig,
    RenameConfig,
    ScriptConfig,
    ShapeEntry,
    StartConfig,
    StepResult,
    TemplateConfig,
    ToolConfig,
    TransformConfig,
    WriteConfig,
)
from contracts.outbound_policy import OutboundPolicyRules
from db.models import TableAsset
from modules.data_platform import connection as db_engine
from modules.data_platform import repository
from modules.data_platform import variables as variable_store
from modules.data_platform.guard import check_outbound_url, host_allowed, pinned
from modules.flow import landing
from modules.flow.frames import (
    Frame,
    FrameWriter,
    arrow_table,
    concat,
    mixed_error,
    run_dir,
)
from modules.flow.responses import (
    EMPTY,
    SMALL_BYTES,
    Fetched,
    as_rows,
    at,
    decimal_safe_json,
)
from modules.flow.shape import describe as describe_shape
from modules.flow.variables import VariablePool
from modules.scripting import sandbox

REQUEST_TIMEOUT = 60.0


@dataclass
class NodeOutput:
    value: Any = None
    rows: list[dict[str, Any]] | None = None
    note: str = ""

    shape: list[ShapeEntry] = field(default_factory=list)

    frame: Frame | None = None

    @property
    def count(self) -> int | None:
        if self.frame is not None:
            return self.frame.rows
        return len(self.rows) if self.rows is not None else None

    def sample(self, limit: int) -> list[dict[str, Any]]:
        if self.frame is not None:
            return self.frame.head(limit)
        return (self.rows or [])[:limit]


@dataclass(frozen=True)
class RunMeta:
    run_id: str = ""
    workflow_id: str = ""

    name: str = ""
    started_at: str = ""

    url: str = ""

    trial: bool = False

    space_id: str | None = None

    environment_id: str | None = None

    tenant_id: str = "default"


def _default_tenant_only(node: FlowNode, ctx: NodeContext, what: str) -> None:
    if ctx.run.tenant_id != "default":
        raise InvalidRequestError(f"「{node.label}」{what}", code=ErrorCode.FORBIDDEN)


class Waiting(Exception):  # noqa: N818
    def __init__(self, *, state: dict[str, Any], resume_at: datetime, note: str) -> None:
        super().__init__(note)
        self.state = state
        self.resume_at = resume_at
        self.note = note


class UpstreamStatusError(InvalidRequestError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message, code=ErrorCode.UPSTREAM_ERROR)
        self.status = status


DEFAULT_MAX_ROWS = 1_000_000


@dataclass
class NodeContext:
    pool: VariablePool
    session: Session
    session_factory: sessionmaker[Session]
    data_root: Path
    outbound_policy: OutboundPolicyRules
    client: httpx.Client

    inputs: list[str]

    max_rows: int = DEFAULT_MAX_ROWS

    run: RunMeta = field(default_factory=RunMeta)

    steps: list[StepResult] = field(default_factory=list)

    request_timeout: float = REQUEST_TIMEOUT

    should_stop: Callable[[], str] = lambda: ""

    params: dict[str, str] = field(default_factory=dict)

    spool: Path | None = None

    spool_min_free_mb: int = 0

    response_max_bytes: int = 64 * 1024 * 1024

    resume: dict[str, Any] | None = None

    def spool_dir(self, node_id: str, *parts: str) -> Path:

        if self.spool is None:
            self.spool = run_dir(self.data_root, f"adhoc-{id(self.pool):x}")
        return self.spool.joinpath(node_id, *parts)

    def writer(self, node: FlowNode, *parts: str) -> FrameWriter:
        return FrameWriter(
            self.spool_dir(node.id, *parts), source=node.label, min_free_mb=self.spool_min_free_mb
        )


_at = at
_as_rows = as_rows


def _assert_secret_targets(ctx: NodeContext, url: str, parts: list[str]) -> None:

    bindings = ctx.pool.secret_bindings
    if not bindings:
        return
    host = urlparse(url).hostname or ""
    for name, value, hosts in bindings:
        if not any(value in part for part in parts if part):
            continue
        if not host_allowed(host, hosts):
            raise OutboundHostDeniedError(
                f"凭证 {name} 只允许发往 {'、'.join(hosts)}，这次的目标是 {host or '(空)'}"
            )


def _with_host(host: dict[str, str], headers: dict[str, str]) -> dict[str, str]:

    if any(key.lower() == "host" for key in headers):
        return dict(headers)
    return {**headers, **host}


def _request(
    ctx: NodeContext,
    *,
    method: str,
    url: str,
    headers: dict[str, str],
    query: dict[str, str],
    body: str = "",
) -> Any:

    addresses = check_outbound_url(url, ctx.outbound_policy)
    _assert_secret_targets(ctx, url, [url, body, *headers.values(), *query.values()])

    target, host, extensions = pinned(url, addresses)
    kwargs: dict[str, Any] = {
        "headers": _with_host(host, headers),
        "params": query,
        "extensions": extensions,
    }
    if body.strip():
        kwargs["content"] = body.encode()
        kwargs["headers"].setdefault("Content-Type", "application/json")

    if ctx.request_timeout > 0:
        kwargs["timeout"] = ctx.request_timeout
    else:
        kwargs["timeout"] = None
    response = ctx.client.request(method, target, **kwargs)
    if response.status_code >= 400:
        raise InvalidRequestError(
            f"上游返回 {response.status_code}：{response.text[:200]}",
            code=ErrorCode.UPSTREAM_ERROR,
        )
    text = response.text

    if len(text) > ctx.response_max_bytes:
        raise InvalidRequestError(
            f"上游这次返回了约 {len(text) // (1024 * 1024)}MB，超过整份解析的上限 "
            f"{ctx.response_max_bytes // (1024 * 1024)}MB，停下了。取数据行请用「发起请求」"
            "节点的数据行位置（会按行流式处理），这里只适合取 token、任务 ID 这类小值。",
            code=ErrorCode.UPSTREAM_ERROR,
        )
    try:
        return decimal_safe_json(text)
    except ValueError as exc:
        raise InvalidRequestError("上游返回的不是 JSON", code=ErrorCode.UPSTREAM_ERROR) from exc


def _fetch(
    ctx: NodeContext,
    *,
    target: Path,
    method: str,
    url: str,
    headers: dict[str, str],
    query: dict[str, str],
    body: str = "",
) -> Fetched:

    addresses = check_outbound_url(url, ctx.outbound_policy)
    _assert_secret_targets(ctx, url, [url, body, *headers.values(), *query.values()])

    pinned_url, host, extensions = pinned(url, addresses)
    kwargs: dict[str, Any] = {
        "headers": _with_host(host, headers),
        "params": query,
        "extensions": extensions,
    }
    if body.strip():
        kwargs["content"] = body.encode()
        kwargs["headers"].setdefault("Content-Type", "application/json")
    kwargs["timeout"] = ctx.request_timeout if ctx.request_timeout > 0 else None
    target.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    with ctx.client.stream(method, pinned_url, **kwargs) as response:
        if response.status_code >= 400:
            head = b""
            for chunk in response.iter_bytes():
                head += chunk
                if len(head) >= 4096:
                    break
            raise UpstreamStatusError(
                response.status_code,
                f"上游返回 {response.status_code}：{head.decode('utf-8', 'replace')[:200]}",
            )
        charset = (response.charset_encoding or "utf-8").lower().replace("_", "-")

        decoder = None if charset in ("utf-8", "utf8") else codecs.getincrementaldecoder(charset)()
        checked = 0
        with open(target, "wb") as out:
            for chunk in response.iter_bytes():
                data = decoder.decode(chunk).encode("utf-8") if decoder else chunk
                out.write(data)
                size += len(data)
                if size - checked >= 64 * 1024 * 1024:
                    checked = size
                    halt_if_asked(ctx)
                    _ensure_free(ctx, target)
            if decoder:
                tail = decoder.decode(b"", final=True).encode("utf-8")
                out.write(tail)
                size += len(tail)
    return Fetched(target, size, max_bytes=ctx.response_max_bytes)


def _ensure_free(ctx: NodeContext, target: Path) -> None:
    if ctx.spool_min_free_mb <= 0:
        return
    free = shutil.disk_usage(target.parent).free // (1024 * 1024)
    if free < ctx.spool_min_free_mb:
        raise InvalidRequestError(
            f"下载上游响应时磁盘只剩 {free}MB（下限 {ctx.spool_min_free_mb}MB），停下了。"
            "清理磁盘或调大数据盘后重跑。",
            code=ErrorCode.UPSTREAM_ERROR,
        )


def run_start(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = StartConfig.model_validate(node.config)
    params = {**config.params, **ctx.params}

    params = {
        key: variable_store.substitute(
            value, lambda name: str(ctx.pool.resolve_selector([variable_store.PREFIX, name]))
        )
        for key, value in params.items()
    }

    overridden = sorted(k for k, v in ctx.params.items() if config.params.get(k) != v)
    note = "、".join(f"{k}={v}" for k, v in params.items()) or "没有启动参数"
    if overridden:
        note += f"（本次改了 {'、'.join(overridden)}）"
    return NodeOutput(value=params, note=note)


def run_end(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    EndConfig.model_validate(node.config)
    arrived = [nid for nid in ctx.inputs if ctx.pool.has(nid)]
    rows, frame = _pass_through(ctx, node, arrived)
    names = [ctx.pool.label_of(nid) for nid in arrived]
    note = f"流程结束，{'、'.join(names)} 到达" if names else "流程结束"
    return NodeOutput(value={"arrived": names}, rows=rows, frame=frame, note=note)


def run_http(node: FlowNode, ctx: NodeContext) -> NodeOutput:
    config = HttpConfig.model_validate(node.config)
    url = ctx.pool.render(config.url)
    headers = ctx.pool.render_map(config.headers)
    query = ctx.pool.render_map(config.query)
    body = ctx.pool.render(config.body) if config.body else ""

    if config.ready_path.strip():
        return _wait_for_result(
            ctx,
            node,
            method=config.method,
            url=url,
            headers=headers,
            query=query,
            body=body,
            ready_path=config.ready_path,
            items_path=config.items_path,
            pluck=config.pluck,
            success_path=config.success_path,
            message_path=config.message_path,
            interval_seconds=config.interval_seconds,
            timeout_seconds=config.timeout_seconds,
        )

    if config.pluck:
        payload = _request(
            ctx, method=config.method, url=url, headers=headers, query=query, body=body
        )
        value = _at(payload, config.pluck)
        if value is None:
            raise InvalidRequestError(
                f"响应里取不到 {config.pluck}。实际响应："
                f"{json.dumps(payload, ensure_ascii=False)[:200]}",
                code=ErrorCode.UPSTREAM_ERROR,
            )
        return NodeOutput(value=value, note=f"取到 {brief(value)}", shape=describe_shape(payload))

    return _fetch_list(
        ctx,
        node,
        method=config.method,
        url=url,
        headers=headers,
        query=query,
        body=body,
        items_path=config.items_path,
        page_param=config.page_param,
        has_more_path=config.has_more_path,
        max_pages=config.max_pages,
    )


def _fetch_list(
    ctx: NodeContext,
    node: FlowNode,
    *,
    method: str,
    url: str,
    headers: dict[str, str],
    query: dict[str, str],
    body: str,
    items_path: str,
    page_param: str,
    has_more_path: str,
    max_pages: int,
) -> NodeOutput:

    collected = _Collected(ctx, node)
    shape: list[ShapeEntry] = []
    page = 0
    while True:
        page_query = dict(query)
        if page_param:
            page_query[page_param] = str(page)
        fetched = _fetch(
            ctx,
            target=ctx.spool_dir(node.id, "raw", f"page-{page}.json"),
            method=method,
            url=url,
            headers=headers,
            query=page_query,
            body=body,
        )
        try:
            collected.take(fetched, items_path)

            shape = shape or fetched.shape()
            more = bool(page_param and has_more_path and fetched.at(has_more_path))
        finally:
            fetched.discard()
        if not more:
            break
        page += 1
        if page >= max_pages:
            raise InvalidRequestError(
                f"翻页超过 {max_pages} 页仍未结束，可能是 has_more 判断写错了",
                code=ErrorCode.UPSTREAM_ERROR,
            )

    rows, frame = collected.done()
    count = frame.rows if frame else len(rows)
    note = f"{count} 行" + (f"（{page + 1} 页）" if page_param else "")
    if frame is not None:
        return NodeOutput(frame=frame, note=note, shape=shape)
    return NodeOutput(value=rows, rows=rows, note=note, shape=shape)


class _Collected:
    def __init__(self, ctx: NodeContext, node: FlowNode) -> None:
        self.ctx = ctx
        self.node = node
        self.rows: list[dict[str, Any]] = []
        self.bytes = 0
        self.frames: list[Frame] = []
        self.pages = 0

    def take(self, fetched: Fetched, items_path: str) -> None:
        self.bytes += fetched.size
        self.pages += 1
        if not self.frames and fetched.small and self.bytes <= SMALL_BYTES:
            for batch in fetched.rows(items_path):
                self.rows.extend(batch)
            return
        if self.rows:
            self._write(self.rows, "memory")
            self.rows = []
        fast = fetched.frame(
            items_path, self.ctx.spool_dir(self.node.id, "pages"), data_root=self.ctx.data_root
        )
        if fast is EMPTY:
            return
        if fast is not None:
            self.frames.append(fast)
            return
        writer = self.ctx.writer(self.node, f"page-{self.pages}")
        for batch in fetched.rows(items_path):
            halt_if_asked(self.ctx)
            writer.add_rows(batch)
        frame = writer.finish()
        if frame is not None:
            self.frames.append(frame)

    def _write(self, rows: list[dict[str, Any]], name: str) -> None:
        writer = self.ctx.writer(self.node, name)
        writer.add_rows(rows)
        frame = writer.finish()
        if frame is not None:
            self.frames.append(frame)

    def done(self) -> tuple[list[dict[str, Any]], Frame | None]:
        if not self.frames:
            return self.rows, None
        return [], concat(self.frames)


def _check_status(
    ctx: NodeContext,
    node: FlowNode,
    url: str,
    headers: dict[str, str],
    state: dict[str, Any],
    *,
    query: dict[str, str] | None = None,
    method: str = "GET",
    body: str = "",
) -> Fetched | None:

    try:
        return _fetch(
            ctx,
            target=ctx.spool_dir(node.id, "raw", "poll.json"),
            method=method,
            url=url,
            headers=headers,
            query=query or {},
            body=body,
        )
    except httpx.TransportError as exc:
        state["last"] = f"网络错误（{type(exc).__name__}），稍后再问"
    except UpstreamStatusError as exc:
        if exc.status < 500 and exc.status != 429:
            raise
        state["last"] = f"上游返回 {exc.status}，稍后再问"
    return None


def _at_or_none(fetched: Fetched, path: str) -> Any:
    return fetched.at(path) if path else None


def _upstream_failure(
    fetched: Fetched, *, failed_path: str, success_path: str, message_path: str
) -> str | None:

    failed = _at_or_none(fetched, failed_path)
    if failed not in (None, False, "", 0, "false"):
        return str(failed).strip()[:500]
    ok = _at_or_none(fetched, success_path)
    if ok is False or (isinstance(ok, str) and ok.strip().lower() == "false"):
        message = _at_or_none(fetched, message_path)
        if message in (None, ""):
            return f"{success_path} 为 false"
        return str(message).strip()[:500]
    return None


def _sleep(ctx: NodeContext, seconds: float) -> None:

    end = time.monotonic() + seconds
    while (left := end - time.monotonic()) > 0:
        halt_if_asked(ctx)
        time.sleep(min(1.0, left))


QUICK_WINDOW = 60

_MIN_RESUME_GAP = 10


def run_poll(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = PollConfig.model_validate(node.config)
    return _wait_for_result(
        ctx,
        node,
        method="GET",
        url=ctx.pool.render(config.url),
        headers=ctx.pool.render_map(config.headers),
        query=ctx.pool.render_map(config.query),
        body="",
        ready_path=config.ready_path,
        items_path=config.items_path,
        pluck="",
        success_path=config.success_path,
        message_path=config.message_path,
        interval_seconds=config.interval_seconds,
        timeout_seconds=config.timeout_seconds,
    )


def _wait_for_result(
    ctx: NodeContext,
    node: FlowNode,
    *,
    method: str,
    url: str,
    headers: dict[str, str],
    query: dict[str, str],
    body: str,
    ready_path: str,
    items_path: str,
    pluck: str,
    success_path: str,
    message_path: str,
    interval_seconds: float,
    timeout_seconds: float,
) -> NodeOutput:

    state = dict(ctx.resume or {}) or {
        "started_at": datetime.now(timezone.utc).isoformat(),
        "checks": 0,
        "last": "开始等待",
    }
    started = datetime.fromisoformat(state["started_at"])

    deadline = started + timedelta(seconds=timeout_seconds)
    window = time.monotonic() + (0 if ctx.resume else QUICK_WINDOW)

    while True:
        halt_if_asked(ctx)
        state["checks"] = int(state.get("checks", 0)) + 1
        fetched = _check_status(
            ctx, node, url, headers, state, query=query, method=method, body=body
        )
        if fetched is not None:
            try:
                reason = _upstream_failure(
                    fetched, failed_path="", success_path=success_path, message_path=message_path
                )
                if reason:
                    raise InvalidRequestError(
                        f"上游任务失败：{reason}", code=ErrorCode.UPSTREAM_ERROR
                    )
                if fetched.at(ready_path) is not None:
                    waited = (datetime.now(timezone.utc) - started).total_seconds()
                    done = f"等了 {_spell_seconds(waited)}、问了 {state['checks']} 次"

                    shape = fetched.shape()
                    if pluck:
                        value = fetched.at(pluck)
                        return NodeOutput(
                            value=value, note=f"{done}，取到 {brief(value)}", shape=shape
                        )
                    collected = _Collected(ctx, node)
                    collected.take(fetched, items_path)
                    rows, frame = collected.done()
                    note = f"{done}，{frame.rows if frame else len(rows)} 行"
                    if frame is not None:
                        return NodeOutput(frame=frame, note=note, shape=shape)
                    return NodeOutput(value=rows, rows=rows, note=note, shape=shape)
                state["last"] = "还没好"
            finally:
                fetched.discard()

        now = datetime.now(timezone.utc)
        gap = timedelta(seconds=interval_seconds)

        if now + gap >= deadline:
            raise InvalidRequestError(
                f"等了 {_spell_seconds(timeout_seconds)}仍未就绪"
                f"（每 {interval_seconds:g} 秒问一次，共 {state['checks']} 次，"
                f"最近：{state['last']}）。上游任务可能还在跑——把「最长等多久」调大，"
                "或者检查「完成标志位置」写对了没有。",
                code=ErrorCode.UPSTREAM_ERROR,
            )
        if time.monotonic() + interval_seconds <= window:
            _sleep(ctx, interval_seconds)
            continue
        waited = (now - started).total_seconds()
        raise Waiting(
            state=state,
            resume_at=min(now + max(gap, timedelta(seconds=_MIN_RESUME_GAP)), deadline),
            note=(
                f"等待上游：已等 {_spell_seconds(waited)}、问了 {state['checks']} 次，"
                f"最近：{state['last']}"
            ),
        )


def _spell_seconds(seconds: float) -> str:

    total = int(round(seconds))
    if total < 60:
        return f"{total} 秒"
    if total >= 3600:
        hours, rest = divmod(total // 60, 60)
        return f"{hours} 小时" if rest == 0 else f"{hours} 小时 {rest} 分"
    minutes, rest = divmod(total, 60)
    return f"{minutes} 分钟" if rest == 0 else f"{minutes} 分 {rest} 秒"


def _gather_input(ctx: NodeContext, node: FlowNode) -> list[dict[str, Any]]:

    rows: list[dict[str, Any]] = []
    for nid in _produced(ctx, node):
        rows.extend(ctx.pool.rows_of(nid))
    return rows


def _produced(ctx: NodeContext, node: FlowNode) -> list[str]:

    if not ctx.inputs:
        raise InvalidRequestError(
            f"「{node.label}」没有上游节点，取不到输入", code=ErrorCode.INVALID_CONFIG
        )

    produced = [nid for nid in ctx.inputs if ctx.pool.has(nid)]
    if not produced:
        raise InvalidRequestError(
            f"「{node.label}」的上游一个都没产出数据", code=ErrorCode.INVALID_CONFIG
        )
    return produced


def _input_frames(ctx: NodeContext, node: FlowNode, produced: list[str]) -> list[Frame]:

    out: list[Frame] = []
    for nid in produced:
        frame = ctx.pool.frame_of(nid)
        if frame is None:
            rows = ctx.pool.rows_of(nid)
            if not rows:
                continue
            writer = ctx.writer(node, f"from-{nid}")
            writer.add_rows(rows)
            frame = writer.finish()
        if frame is not None:
            out.append(frame)
    return out


def _pass_through(
    ctx: NodeContext, node: FlowNode, nids: list[str]
) -> tuple[list[dict[str, Any]] | None, Frame | None]:

    produced = [nid for nid in nids if ctx.pool.has(nid)]
    if not any(ctx.pool.frame_of(nid) is not None for nid in produced):
        return [row for nid in produced for row in ctx.pool.rows_of(nid)], None
    frames = _input_frames(ctx, node, produced)
    return (None, concat(frames)) if frames else ([], None)


def _register_inputs(
    connection: Any, ctx: NodeContext, node: FlowNode, frames: dict[str, Frame] | None = None
) -> list[str]:

    produced = [nid for nid in ctx.inputs if ctx.pool.has(nid)]
    labels = [ctx.pool.label_of(nid) for nid in produced]

    names: list[str] = []
    for node_id in produced:
        label = ctx.pool.label_of(node_id)
        name = label if labels.count(label) == 1 else node_id
        if name == "input":
            name = node_id
        frame = (frames or {}).get(node_id)
        if frame is not None:
            quoted = name.replace('"', '""')
            connection.execute(f'CREATE VIEW "{quoted}" AS SELECT * FROM {frame.source_sql()}')
        else:
            rows = ctx.pool.rows_of(node_id)

            table, _ = arrow_table(rows, source=label)
            connection.register(name, table)
        names.append(name)
    return names


NOTE_MAX_CHARS = 48


def brief(value: object) -> str:

    text = str(value).strip().replace("\n", " ")
    return text if len(text) <= NOTE_MAX_CHARS else f"{text[:NOTE_MAX_CHARS]}…"


def halt_if_asked(ctx: NodeContext) -> None:

    reason = ctx.should_stop()
    if reason:
        raise RunCancelledError(reason)


_arrow_table = arrow_table


def _explain_sql_error(exc: duckdb.Error, available: list[str]) -> str:

    first = str(exc).splitlines()[0]
    if "does not exist" not in first.lower():
        return first
    usable = "、".join(f'"{name}"' for name in ["input", *available])
    return f"{first} 这一步能用的表：{usable}（input 是所有上游拼在一起的那份）"


def _transform_sql(config: TransformConfig, ctx: NodeContext) -> str:

    if config.mode == "steps":
        from modules.flow.transform_steps import compile_steps

        return compile_steps(config.steps)
    return config.sql


def run_transform(node: FlowNode, ctx: NodeContext) -> NodeOutput:
    config = TransformConfig.model_validate(node.config)
    produced = _produced(ctx, node)
    if not sum(ctx.pool.count_of(nid) for nid in produced):
        raise InvalidRequestError("上游没有产出行，无法转换", code=ErrorCode.INVALID_CONFIG)

    raw = _transform_sql(config, ctx)
    sql = ctx.pool.render(raw) if "{{" in raw else raw

    frames: dict[str, Frame] | None = None
    if any(ctx.pool.frame_of(nid) is not None for nid in produced):
        frames = {}
        for nid in produced:
            found = _input_frames(ctx, node, [nid])
            if found:
                frames[nid] = found[0]
        whole = concat(list(frames.values()))
        if whole.mixed:
            raise mixed_error(node.label, {name: [] for name in sorted(whole.mixed)})
        flattened = sorted(whole.nested)
        allowed = list(whole.parts)
    else:
        table, flattened = arrow_table(_gather_input(ctx, node), source=node.label)
        allowed = []
    from modules.sql_console.sandbox import sandboxed

    output_dir = ctx.spool_dir(node.id)
    output_dir.mkdir(parents=True, exist_ok=True)
    output = (output_dir / f"part-{uuid.uuid4().hex[:8]}-00000.parquet").resolve()
    with sandboxed(ctx.data_root, allowed_paths=[*allowed, output]) as connection:
        if frames is None:
            connection.register("input", table)
        else:
            connection.execute(f"CREATE VIEW input AS SELECT * FROM {whole.source_sql()}")

        available = _register_inputs(connection, ctx, node, frames)
        body = sql.strip().rstrip(";").strip()
        target = str(output).replace("'", "''")
        try:
            copied = connection.execute(
                f"COPY ({body}) TO '{target}' (FORMAT PARQUET, COMPRESSION ZSTD)"
            ).fetchone()
        except duckdb.Error as exc:
            raise InvalidRequestError(
                _explain_sql_error(exc, available), code=ErrorCode.INVALID_QUERY
            ) from exc

    frame = Frame(
        parts=(output,),
        rows=int(copied[0]) if copied else 0,
        columns=tuple(pq.read_schema(output).names),
    )
    note = f"{frame.rows} 行"
    if flattened:
        note += f"；「{'」「'.join(flattened)}」是嵌套结构，已按 JSON 文本提供"
    return NodeOutput(frame=frame, note=note)


def run_land(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = LandConfig.model_validate(node.config)

    frames = _input_frames(ctx, node, _produced(ctx, node))
    target = ctx.session.get(TableAsset, config.dataset_id) if config.dataset_id else None
    foreign = (
        ctx.run.environment_id is not None
        and target is not None
        and target.environment_id != ctx.run.environment_id
    )
    if ctx.run.trial or foreign:
        rows = landing.check(
            config,
            space_id=ctx.run.space_id,
            frame=concat(frames) if frames else None,
            workdir=ctx.spool_dir(node.id, "mapped"),
            session=ctx.session,
        )
        return NodeOutput(
            value={"status": "preview", "version_id": None, "rows_written": 0, "rows": rows},
            note=f"试运行不落地：预检通过，部署后运行会写入 {rows} 行"
            if ctx.run.trial
            else f"目标表是生产的（这个环境没改过它）：只预检不写，预检通过，会写入 {rows} 行",
        )
    outcome = landing.execute(
        config,
        workflow_id=ctx.run.workflow_id,
        node_id=node.id,
        frame=concat(frames) if frames else None,
        workdir=ctx.spool_dir(node.id, "mapped"),
        session_factory=ctx.session_factory,
        tenant_id=ctx.session.info.get("tenant_id", "default"),
        data_root=ctx.data_root,
        authorize=ctx.session.info.get("authorize_flow_landing"),
    )

    return NodeOutput(
        value={
            "status": outcome.status,
            "version_id": outcome.version_id,
            "rows_written": outcome.rows_written,
        },
        note=f"{outcome.status}，写入 {outcome.rows_written} 行",
    )


def run_write(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = WriteConfig.model_validate(node.config)
    if not config.connection_id or not config.table:
        raise InvalidRequestError(
            f"「{node.label}」要选数据源并填目标表", code=ErrorCode.INVALID_CONFIG
        )
    rows = _gather_input(ctx, node)
    target = f"{config.schema_name}.{config.table}" if config.schema_name else config.table
    if ctx.run.trial or ctx.run.environment_id is not None:
        return NodeOutput(
            value={"table": target, "rows_written": 0, "mode": config.mode, "rows": len(rows)},
            note=f"试运行不写回数据源：部署后运行会{config.mode} 写入 {target} {len(rows)} 行"
            if ctx.run.trial
            else f"测试环境不写回数据源：生产运行会{config.mode} 写入 {target} {len(rows)} 行",
        )

    spec = repository.connection_spec(repository.get_connection(ctx.session, config.connection_id))
    spec = db_engine.resolve_secrets(spec, ctx.pool.render)
    written = db_engine.write_rows(
        spec,
        ctx.pool.render(spec.dsn),
        rows,
        table=config.table,
        schema=config.schema_name,
        mode=config.mode,
        primary_key=config.primary_key,
        data_root=ctx.data_root,
    )
    return NodeOutput(
        value={"table": target, "rows_written": written, "mode": config.mode},
        note=f"{config.mode} 写入 {target}：{written} 行",
    )


def _compare(left: Any, operator: str, right: str) -> bool:

    if operator == "empty":
        return left is None or left == "" or left == []
    if operator == "not_empty":
        return not (left is None or left == "" or left == [])

    text = "" if left is None else str(left)
    if operator == "eq":
        return text == right
    if operator == "ne":
        return text != right
    if operator == "contains":
        return right in text
    if operator == "not_contains":
        return right not in text

    try:
        a, b = float(text), float(right)
    except ValueError as exc:
        raise InvalidRequestError(
            f"「{text[:30]}」和「{right[:30]}」没法做数值比较", code=ErrorCode.INVALID_CONFIG
        ) from exc
    return {
        "gt": a > b,
        "gte": a >= b,
        "lt": a < b,
        "lte": a <= b,
    }[operator]


def run_condition(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = ConditionConfig.model_validate(node.config)
    if not config.conditions:
        raise InvalidRequestError(
            f"「{node.label}」一个判断条件都没配", code=ErrorCode.INVALID_CONFIG
        )

    def evaluate(condition: Condition) -> bool:
        left = ctx.pool.render(condition.left) if "{{" in condition.left else condition.left
        return _compare(left, condition.operator, condition.right)

    results = [evaluate(c) for c in config.conditions]
    taken = all(results) if config.logic == "and" else any(results)

    rows, frame = _pass_through(ctx, node, ctx.inputs) if ctx.inputs else ([], None)

    return NodeOutput(
        value=taken,
        rows=rows,
        frame=frame,
        note=f"走 {'true' if taken else 'false'} 分支（{sum(results)}/{len(results)} 条满足）",
    )


def run_iterate(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = IterateConfig.model_validate(node.config)
    items = _gather_input(ctx, node)
    if len(items) > config.max_items:
        raise InvalidRequestError(
            f"上游给了 {len(items)} 行，超过上限 {config.max_items}。"
            "先用 SQL 转换筛一下，或者调高上限。",
            code=ErrorCode.INVALID_CONFIG,
        )

    def fetch_one(
        index: int, item: dict[str, Any]
    ) -> tuple[int, list[dict[str, Any]], str | None, list[ShapeEntry]]:

        scoped = ctx.pool.child_with_item(item)
        try:
            payload = _request(
                ctx,
                method=config.method,
                url=scoped.render(config.url),
                headers=scoped.render_map(config.headers),
                query=scoped.render_map(config.query),
                body=scoped.render(config.body) if config.body else "",
            )
        except AppError as exc:
            if config.on_error == "skip":
                return index, [], exc.message, []
            raise

        shape = describe_shape(payload) if index == 0 else []
        return index, _as_rows(_at(payload, config.items_path)), None, shape

    collected: dict[int, list[dict[str, Any]]] = {}
    shape: list[ShapeEntry] = []
    skipped = 0
    with ThreadPoolExecutor(max_workers=config.concurrency) as pool:
        for index, rows, error, one_shape in pool.map(
            lambda pair: fetch_one(*pair), list(enumerate(items))
        ):
            halt_if_asked(ctx)
            collected[index] = rows
            shape = shape or one_shape
            if error:
                skipped += 1

    ordered: list[dict[str, Any]] = []
    for index in range(len(items)):
        ordered.extend(collected.get(index, []))

    note = f"{len(items)} 项 → {len(ordered)} 行"
    if skipped:
        note += f"（{skipped} 项失败已跳过）"
    return NodeOutput(value=ordered, rows=ordered, note=note, shape=shape)


def run_rename(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = RenameConfig.model_validate(node.config)
    rows = _gather_input(ctx, node)
    if not config.rules:
        raise InvalidRequestError(
            f"「{node.label}」一条改名规则都没配", code=ErrorCode.INVALID_CONFIG
        )

    mapping = {rule.source: rule.target for rule in config.rules}

    present = {key for row in rows[:20] for key in row}
    if present and not (set(mapping) & present):
        raise InvalidRequestError(
            f"改名规则里的源字段一个都没在数据里出现。数据里实际有："
            f"{'、'.join(sorted(present)[:10])}",
            code=ErrorCode.INVALID_CONFIG,
        )

    renamed: list[dict[str, Any]] = []
    for row in rows:
        item: dict[str, Any] = {}
        for key, value in row.items():
            if key in mapping:
                item[mapping[key]] = value
            elif config.keep_unmapped:
                item[key] = value
        renamed.append(item)

    dropped = "" if config.keep_unmapped else "，未映射的列已丢弃"
    return NodeOutput(
        value=renamed, rows=renamed, note=f"{len(renamed)} 行，改名 {len(mapping)} 列{dropped}"
    )


def run_template(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    from jinja2 import TemplateError
    from jinja2.sandbox import SandboxedEnvironment

    config = TemplateConfig.model_validate(node.config)
    if not config.template.strip():
        raise InvalidRequestError(f"「{node.label}」模板是空的", code=ErrorCode.INVALID_CONFIG)

    rows = [row for nid in ctx.inputs if ctx.pool.has(nid) for row in ctx.pool.rows_of(nid)]
    env = SandboxedEnvironment(autoescape=False)
    try:
        rendered = env.from_string(config.template).render(
            rows=rows, count=len(rows), **ctx.pool.jinja_context()
        )
    except TemplateError as exc:
        raise InvalidRequestError(f"模板渲染失败：{exc}", code=ErrorCode.INVALID_CONFIG) from exc

    return NodeOutput(value=rendered, note=f"{len(rendered)} 字符：{brief(rendered)}")


def run_loop(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = LoopConfig.model_validate(node.config)
    if not config.url:
        raise InvalidRequestError(f"「{node.label}」没配地址", code=ErrorCode.INVALID_CONFIG)

    rows: list[dict[str, Any]] = []
    shape: list[ShapeEntry] = []
    cursor = config.initial_cursor
    rounds = 0
    for index in range(config.max_iterations):
        halt_if_asked(ctx)
        rounds = index + 1
        scoped = ctx.pool.child_with_item({"cursor": cursor, "index": index})

        scoped.publish("loop", label="loop", value={"cursor": cursor, "index": index})
        local = replace(ctx, pool=scoped)
        payload = _request(
            local,
            method=config.method,
            url=scoped.render(config.url),
            headers=scoped.render_map(config.headers),
            query=scoped.render_map(config.query),
            body=scoped.render(config.body) if config.body else "",
        )
        shape = shape or describe_shape(payload)
        rows.extend(_as_rows(_at(payload, config.items_path)))

        if config.has_more_path and not _at(payload, config.has_more_path):
            break
        next_cursor = _at(payload, config.cursor_path) if config.cursor_path else None
        if not next_cursor:
            break
        cursor = str(next_cursor)
        if config.interval_seconds:
            time.sleep(config.interval_seconds)
    else:
        raise InvalidRequestError(
            f"「{node.label}」转了 {config.max_iterations} 轮游标还没到头，"
            f"停下来了。检查一下游标位置配得对不对。",
            code=ErrorCode.UPSTREAM_ERROR,
        )

    return NodeOutput(value=rows, rows=rows, note=f"{rounds} 轮，共 {len(rows)} 行", shape=shape)


def run_aggregate(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = AggregateConfig.model_validate(node.config)
    produced = [nid for nid in ctx.inputs if ctx.pool.has(nid)]
    if not produced:
        raise InvalidRequestError(
            f"「{node.label}」的上游一个都没产出数据", code=ErrorCode.INVALID_CONFIG
        )

    if config.mode == "first":
        chosen = next((nid for nid in produced if ctx.pool.count_of(nid)), produced[0])
        picked, frame = _pass_through(ctx, node, [chosen])
        note = f"取「{ctx.pool.label_of(chosen)}」的 {ctx.pool.count_of(chosen)} 行"
    else:
        picked, frame = _pass_through(ctx, node, produced)
        note = f"合并 {len(produced)} 路，共 {sum(ctx.pool.count_of(n) for n in produced)} 行"

    if frame is not None and not config.dedupe_by:
        return NodeOutput(frame=frame, note=note)

    rows = frame.materialize(limit=ctx.max_rows, label=node.label) if frame else list(picked or [])

    if config.dedupe_by:
        seen: set[tuple[Any, ...]] = set()
        deduped: list[dict[str, Any]] = []
        for row in rows:
            key = tuple(row.get(column) for column in config.dedupe_by)
            if key in seen:
                continue
            seen.add(key)
            deduped.append(row)
        note += f"，按 {'、'.join(config.dedupe_by)} 去重后 {len(deduped)} 行"
        rows = deduped

    return NodeOutput(value=rows, rows=rows, note=note)


def run_database(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = DatabaseConfig.model_validate(node.config)
    if not config.connection_id:
        raise InvalidRequestError(f"「{node.label}」要选数据源", code=ErrorCode.INVALID_CONFIG)
    if config.mode == "sql" and not config.sql.strip():
        raise InvalidRequestError(f"「{node.label}」要写 SQL", code=ErrorCode.INVALID_CONFIG)
    if config.mode == "ui" and not config.table.strip():
        raise InvalidRequestError(f"「{node.label}」要选数据表", code=ErrorCode.INVALID_CONFIG)

    spec = repository.connection_spec(repository.get_connection(ctx.session, config.connection_id))

    spec = db_engine.resolve_secrets(spec, ctx.pool.render)
    dsn = ctx.pool.render(spec.dsn)

    writer = ctx.writer(node)

    def consume(table: pa.Table) -> None:
        halt_if_asked(ctx)
        writer.add_table(table)

    if config.mode == "sql":
        db_engine.for_each_batch(
            spec, dsn, ctx.pool.render(config.sql), consume=consume, data_root=ctx.data_root
        )
        return _database_output(writer)

    from modules.data_platform.table_query import build_select

    with db_engine.connected(spec, dsn, data_root=ctx.data_root) as engine:
        sql = build_select(
            engine,
            schema=config.schema_name,
            table=config.table,
            column_mode=config.column_mode,
            columns=config.columns,
            known_columns=(
                db_engine.column_names(engine, spec, table=config.table, schema=config.schema_name)
                if config.column_mode == "exclude"
                else None
            ),
            filters=[
                item.model_copy(update={"values": [ctx.pool.render(v) for v in item.values]})
                for item in config.filters
            ],
            order_by=config.order_by,
            offset=config.offset,
        )
        db_engine.for_each_batch_on(engine, spec, sql, consume=consume)

    return _database_output(writer)


def _database_output(writer: FrameWriter) -> NodeOutput:
    frame = writer.finish()
    assert frame is not None
    return NodeOutput(frame=frame, note=f"{frame.rows} 行")


def _jsonable_row(row: Any) -> list[Any]:

    from datetime import date
    from datetime import datetime as dt
    from decimal import Decimal

    out: list[Any] = []
    for value in row:
        if isinstance(value, Decimal):
            out.append(str(value))
        elif isinstance(value, (dt, date)):
            out.append(value.isoformat())
        elif isinstance(value, (bytes, bytearray)):
            out.append(value.decode("utf-8", "replace"))
        else:
            out.append(value)
    return out


def _parse_bytes(
    raw: bytes,
    *,
    fmt: str,
    delimiter: str,
    encoding: str,
    items_path: str,
    label: str,
    sheet: str = "",
) -> list[dict[str, Any]]:

    import csv
    import io

    if fmt == "parquet":
        import pyarrow.parquet as pq

        rows: list[dict[str, Any]] = pq.read_table(io.BytesIO(raw)).to_pylist()
        return rows

    if fmt == "json":
        return _as_rows(_at(decimal_safe_json(raw.decode(encoding)), items_path))
    if fmt == "jsonl":
        return [
            decimal_safe_json(line) for line in raw.decode(encoding).splitlines() if line.strip()
        ]
    if fmt == "csv":
        text_io = io.StringIO(raw.decode(encoding, "replace"))
        return list(csv.DictReader(text_io, delimiter=delimiter))
    if fmt == "xlsx":
        from modules.data_platform import tabular

        book = tabular.parse(raw, "上游文件.xlsx")
        picked = next((s for s in book if s.name == sheet), None) if sheet else book[0]
        if picked is None:
            raise InvalidRequestError(
                f"「{label}」在文件里找不到工作表「{sheet}」。有的是："
                f"{'、'.join(s.name for s in book)}",
                code=ErrorCode.INVALID_CONFIG,
            )
        return picked.rows
    raise InvalidRequestError(f"「{label}」不认识的格式 {fmt}", code=ErrorCode.INVALID_CONFIG)


def run_file(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = FileConfig.model_validate(node.config)
    url = ctx.pool.render(config.url)
    path = ctx.pool.render(config.path)
    if bool(url) == bool(path):
        raise InvalidRequestError(
            f"「{node.label}」要么填地址、要么填路径，二选一", code=ErrorCode.INVALID_CONFIG
        )

    if url:
        pinned_url, host, extensions = pinned(url, check_outbound_url(url, ctx.outbound_policy))
        response = ctx.client.get(pinned_url, headers=host, extensions=extensions)
        if response.status_code >= 400:
            raise InvalidRequestError(
                f"取文件失败：HTTP {response.status_code}", code=ErrorCode.UPSTREAM_ERROR
            )
        raw = response.content
        where = url
    else:
        _default_tenant_only(node, ctx, "不能读数据目录里的文件，请改填地址")

        target = (ctx.data_root / path).resolve()
        if not target.is_relative_to(ctx.data_root.resolve()):
            raise InvalidRequestError(
                f"「{node.label}」的路径超出了数据目录", code=ErrorCode.FORBIDDEN
            )
        if not target.is_file():
            raise InvalidRequestError(f"文件不存在：{path}", code=ErrorCode.INVALID_CONFIG)
        raw = target.read_bytes()
        where = path

    rows = _parse_bytes(
        raw,
        fmt=config.format,
        delimiter=config.delimiter,
        encoding=config.encoding,
        items_path=config.items_path,
        label=node.label,
        sheet=ctx.pool.render(config.sheet),
    )
    if len(rows) > config.max_rows:
        raise InvalidRequestError(
            f"{where} 有 {len(rows)} 行，超过上限 {config.max_rows}", code=ErrorCode.INVALID_CONFIG
        )
    return NodeOutput(value=rows, rows=rows, note=f"{len(rows)} 行（{config.format}）")


def run_object(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    try:
        import boto3
        from botocore.config import Config as BotoConfig
    except ImportError as exc:  # pragma: no cover - 未装可选依赖时的提示
        raise InvalidRequestError(
            "没装 boto3，对象存储节点用不了。装它，或者改用「文件解析」节点 + 预签名地址。",
            code=ErrorCode.INVALID_CONFIG,
        ) from exc

    config = ObjectConfig.model_validate(node.config)
    render = ctx.pool.render
    bucket, key = render(config.bucket), render(config.key)
    if not bucket or not key:
        raise InvalidRequestError(
            f"「{node.label}」缺 bucket 或 key", code=ErrorCode.INVALID_CONFIG
        )

    endpoint = render(config.endpoint_url) or None
    if endpoint:
        check_outbound_url(endpoint, ctx.outbound_policy)

    client = boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name=render(config.region) or None,
        aws_access_key_id=render(config.access_key_id) or None,
        aws_secret_access_key=render(config.secret_access_key) or None,
        config=BotoConfig(connect_timeout=15, read_timeout=120, retries={"max_attempts": 2}),
    )
    try:
        raw = client.get_object(Bucket=bucket, Key=key)["Body"].read()
    except Exception as exc:  # noqa: BLE001
        raise InvalidRequestError(
            f"取对象失败：{str(exc).splitlines()[0][:200]}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc

    rows = _parse_bytes(
        raw,
        fmt=config.format,
        delimiter=config.delimiter,
        encoding=config.encoding,
        items_path=config.items_path,
        label=node.label,
    )
    return NodeOutput(value=rows, rows=rows, note=f"{key} → {len(rows)} 行")


_NOTIFY_BODY = {
    "wecom": lambda text: {"msgtype": "text", "text": {"content": text}},
    "dingtalk": lambda text: {"msgtype": "text", "text": {"content": text}},
    "feishu": lambda text: {"msg_type": "text", "content": {"text": text}},
    "slack": lambda text: {"text": text},
}


def run_notify(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    from jinja2 import TemplateError
    from jinja2.sandbox import SandboxedEnvironment

    config = NotifyConfig.model_validate(node.config)
    url = ctx.pool.render(config.url)
    if not url:
        raise InvalidRequestError(
            f"「{node.label}」没配 webhook 地址", code=ErrorCode.INVALID_CONFIG
        )
    if not config.template.strip():
        raise InvalidRequestError(f"「{node.label}」消息模板是空的", code=ErrorCode.INVALID_CONFIG)

    rows = [row for nid in ctx.inputs if ctx.pool.has(nid) for row in ctx.pool.rows_of(nid)]
    env = SandboxedEnvironment(autoescape=False)
    try:
        rendered = env.from_string(config.template).render(
            rows=rows,
            count=len(rows),
            run=ctx.run,
            steps=[item.model_dump(mode="json") for item in ctx.steps],
            **ctx.pool.jinja_context(),
        )
    except TemplateError as exc:
        raise InvalidRequestError(
            f"消息模板渲染失败：{exc}", code=ErrorCode.INVALID_CONFIG
        ) from exc

    if config.channel == "custom":
        body = rendered
    else:
        body = json.dumps(_NOTIFY_BODY[config.channel](rendered), ensure_ascii=False)

    _request(
        ctx,
        method="POST",
        url=url,
        headers=ctx.pool.render_map(config.headers),
        query={},
        body=body,
    )
    return NodeOutput(value=rendered, note=f"已推送：{brief(rendered)}")


def run_script(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    config = ScriptConfig.model_validate(node.config)
    if not config.script:
        raise InvalidRequestError(f"「{node.label}」还没选脚本", code=ErrorCode.INVALID_CONFIG)
    if not config.source.strip():
        raise InvalidRequestError(
            f"「{node.label}」引用的脚本 {config.script} 是空的", code=ErrorCode.INVALID_CONFIG
        )
    rows = ctx.pool.rows_of(ctx.inputs[0]) if ctx.inputs else []

    result = sandbox.run(
        config.source, rows, timeout_s=config.timeout_seconds, memory_mb=config.memory_mb
    )
    if not result.ok:
        raise InvalidRequestError(
            f"「{node.label}」的脚本没跑通：{result.error}", code=ErrorCode.INVALID_CONFIG
        )
    if result.is_rows:
        return NodeOutput(value=result.rows, rows=result.rows, note=f"{len(result.rows)} 行")
    return NodeOutput(value=result.value, note=f"取到 {brief(result.value)}")


def run_tool(node: FlowNode, ctx: NodeContext) -> NodeOutput:

    from modules.capability import service as capability_service

    _default_tenant_only(node, ctx, "外部工具目前只对默认租户开放")
    config = ToolConfig.model_validate(node.config)
    if not config.provider_id or not config.tool_name:
        raise InvalidRequestError(f"「{node.label}」还没选外部工具", code=ErrorCode.INVALID_CONFIG)
    if not config.provider_version:
        raise InvalidRequestError(
            f"「{node.label}」没有钉住能力版本。重新选一次工具就会钉上。",
            code=ErrorCode.INVALID_CONFIG,
        )

    parameters = {
        key: ctx.pool.render(value) if isinstance(value, str) else value
        for key, value in config.parameters.items()
    }
    result = capability_service.invoke(
        ctx.session,
        config.provider_id,
        config.tool_name,
        parameters,
        version=config.provider_version,
    )
    if not result.ok:
        raise InvalidRequestError(
            f"「{node.label}」调用外部工具失败：{result.error}",
            code=ErrorCode.UPSTREAM_ERROR,
        )
    rows = _as_rows(_at(result.data, config.items_path))
    if rows:
        return NodeOutput(value=result.data, rows=rows, note=f"{len(rows)} 行")
    return NodeOutput(value=result.data, note=f"取到 {brief(result.data)}")


RUNNERS = {
    "start": run_start,
    "script": run_script,
    "tool": run_tool,
    "end": run_end,
    "http": run_http,
    "poll": run_poll,
    "transform": run_transform,
    "write": run_write,
    "land": run_land,
    "condition": run_condition,
    "loop": run_loop,
    "aggregate": run_aggregate,
    "database": run_database,
    "object": run_object,
    "file": run_file,
    "notify": run_notify,
    "iterate": run_iterate,
    "rename": run_rename,
    "template": run_template,
}

__all__ = ["NodeContext", "NodeOutput", "RUNNERS"]
