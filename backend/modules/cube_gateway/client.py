from __future__ import annotations

import hashlib
import json
import re
import threading
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from decimal import Decimal
from types import TracebackType
from typing import Any

import httpx
import jwt

from contracts.errors import InvalidQueryError, InvalidRequestError, UpstreamError
from core.logging import get_logger, request_id_var

_call_budget: ContextVar[tuple[float, float] | None] = ContextVar("cube_call_budget", default=None)

_waited: ContextVar[float | None] = ContextVar("cube_waited_seconds", default=None)


@contextmanager
def budget(seconds: float) -> Iterator[None]:

    mine = time.monotonic() + seconds
    outer = _call_budget.get()
    token = _call_budget.set((mine, seconds) if outer is None or mine < outer[0] else outer)
    try:
        yield
    finally:
        _call_budget.reset(token)


_DETAIL_LIMIT = 500
logger = get_logger(__name__)


_CUBE_REQUEST_ID = re.compile(r"[A-Za-z0-9-]{1,36}")
_CONNECT_TIMEOUT = 3.0


_JOIN_PATH = re.compile(r"Can't find join path to join ((?:'[^']+'(?:, )?)+)")


_OWN_REFUSAL = re.compile(
    r"(字段 [A-Za-z0-9_.]+ 已脱敏，不能用来筛选或排序|没有权限使用字段 [A-Za-z0-9_.]+"
    r"|数据范围访问组有变化，请重新连接)"
)


_CLICKHOUSE_OLD = re.compile(r"这个 ClickHouse 版本.{0,400}?(?:不执行|可以重试|升级到 21\.3 以上)")


_NO_JVM = re.compile(r"这台 Cube 的镜像没有 Java.{0,300}?改成抽数")
_TIME_MARK = re.compile(r"/\*(?:sz[0-9a-f]{16}<|>sz[0-9a-f]{16})\*/")


_CLICKHOUSE_UNSUPPORTED = (
    (
        re.compile(
            r"Syntax error: failed at position \d+ \('\('\) \(line 2, col \d+\): \(\s+SELECT"
        ),
        "这个 ClickHouse 版本（20.8 一类）不支持同比、环比、滚动累计这类多阶段计算，"
        "请去掉这类度量，或升级到 21.3 以上",
    ),
    (
        re.compile(r"Cannot determine join keys in JOIN ON expression"),
        "ClickHouse 不支持滚动累计（滚动窗口要按时间范围关联），请去掉这个度量",
    ),
)


def _members(query: Mapping[str, Any]) -> set[str]:

    def walk(items: Any) -> Iterator[str]:
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, Mapping):
                continue
            if isinstance(item.get("member"), str):
                yield item["member"]
            yield from walk(item.get("and"))
            yield from walk(item.get("or"))

    found = {m for m in query.get("dimensions") or [] if isinstance(m, str)}
    found |= {m for m in query.get("segments") or [] if isinstance(m, str)}
    found |= {
        t["dimension"]
        for t in query.get("timeDimensions") or []
        if isinstance(t, Mapping) and isinstance(t.get("dimension"), str)
    }
    return found | set(walk(query.get("filters")))


def _join_path_message(cubes: str, query: Any) -> str:

    head = f"这几个字段连不到一起：{cubes} 之间没有多对一的关联路径。"
    with_measures = (
        "多事实视图里几张表的度量一起查时，只能按它们共用的维度分组、筛选（比如月份表、园区表的字段）；"
        "把只属于其中一张表的字段换成共用的，或者分开查"
    )
    no_measures = (
        "只查维度、不带度量时，这几张表要经过某张事实表才能连起来，引擎不知道该走哪张："
        "请带上一个度量一起查（度量决定按哪张事实表组合这些维度），或者分开查每个字段的取值"
    )
    extra = (
        "这次只查了一张表的字段，却被要求连到别的表——多半是模型的行权限 / 数据绑定要连到那张表、"
        "这张表连不过去：请模型管理员在行权限里把这张表设成不按行权限过滤，或重新发布模型"
    )
    if not isinstance(query, Mapping):
        return f"{head}{with_measures}。{no_measures}"
    if query.get("measures"):
        return head + with_measures
    members = _members(query)
    trial = any(m.split(".", 1)[0].startswith("trial__") for m in members)
    if trial or len(members) <= 1:
        return head + extra
    return head + no_measures


_CALLER_DB_ERROR = re.compile(r"operator does not exist|invalid input syntax for type")
_ROW_MULTIPLICATION = re.compile(r"([A-Za-z0-9_.]+) references cubes .*lead to row multiplication")
_TEXT_VS_TIME = re.compile(
    r"operator does not exist: (?:text|character varying) [<>=!]+ (?:timestamp|date)"
)


_CLICKHOUSE_REASONS = {
    153: "除以 0",
    62: "用到的写法这个库不支持",
    43: "类型对不上",
    53: "类型对不上",
    386: "类型对不上",
    42: "函数的参数个数不对",
    46: "用到的函数在这个 ClickHouse 版本里没有",
    47: "成员 SQL 里的某个列或标识符找不到",
    215: "某个列既没有聚合、也不在分组里",
    6: "某个值转换不了类型或超出范围",
    69: "某个值转换不了类型或超出范围",
    70: "某个值转换不了类型或超出范围",
}
_CLICKHOUSE_CODE = re.compile(r"Code: (\d+)[.,](?: e\.displayText\(\) =)? DB::Exception: ")


_CLICKHOUSE_MEMORY = 241
_CLICKHOUSE_LIMITS = (_CLICKHOUSE_MEMORY, 159, 160)


_CLICKHOUSE_LIMIT_TEXT = re.compile(
    r"memory limit(?: \([^)]*\))? exceeded|Timeout exceeded: elapsed"
    r"|Estimated query execution time \(",
    re.I,
)


_QUERY_MEMORY = re.compile(r"Memory limit \(for query\) exceeded|Query memory limit exceeded")


def _raise_clickhouse_limit(error: str) -> None:
    match = _CLICKHOUSE_CODE.search(error)
    code = int(match.group(1)) if match else None

    wrapped = "Query failed: " in error and "; query id: " in error
    text = None if match or not wrapped else _CLICKHOUSE_LIMIT_TEXT.search(error)
    if code not in _CLICKHOUSE_LIMITS and text is None:
        return
    logger.warning("cube_clickhouse_limit", code=code, error=error[:_DETAIL_LIMIT])
    memory = code == _CLICKHOUSE_MEMORY or (text is not None and "emory" in text.group(0))
    if memory and not _QUERY_MEMORY.search(error):
        raise UpstreamError("数仓服务器内存紧张，这条查询没算完：稍后再查")
    if memory:
        raise InvalidQueryError(
            "这条查询超出了数仓单条查询的内存上限，原样再查还会失败："
            "请加筛选、缩小时间范围，或减少度量和维度后再查"
        )
    raise CubeEngineTimeoutError("查询超时", params={"engine": True})


def _clickhouse_refusal(error: str) -> str | None:
    match = _CLICKHOUSE_CODE.search(error)
    reason = _CLICKHOUSE_REASONS.get(int(match.group(1))) if match else None
    if match and reason:
        logger.warning("cube_clickhouse_refusal", code=match.group(1), error=error[:_DETAIL_LIMIT])
    return reason


def _first_line(error: str) -> str:

    line = error.strip().splitlines()[0] if error.strip() else ""
    line = re.split(r"\s*Query:", line, maxsplit=1)[0]
    return _scrub(re.sub(r"^(?:Error|UserError):\s*", "", line))[:300]


def _raise_known_query_error(text: str, query: Any = None, *, status: int = 400) -> None:
    try:
        body = json.loads(text)
    except (json.JSONDecodeError, UnicodeDecodeError):
        return
    error = body.get("error") if isinstance(body, dict) else None
    if isinstance(error, str) and _ENGINE_TIMEOUT.search(error):
        raise CubeEngineTimeoutError("查询超时", params={"engine": True})
    if isinstance(error, str):
        _raise_clickhouse_limit(error)
    own = _OWN_REFUSAL.search(error) if isinstance(error, str) else None
    if own:
        raise InvalidQueryError(own.group(1))
    no_jvm = _NO_JVM.search(error) if isinstance(error, str) else None
    if no_jvm:
        raise CubeTransportError(no_jvm.group(0))
    old_clickhouse = _CLICKHOUSE_OLD.search(error) if isinstance(error, str) else None
    if old_clickhouse:
        raise InvalidQueryError(_scrub(old_clickhouse.group(0)))
    if isinstance(error, str):
        for pattern, message in _CLICKHOUSE_UNSUPPORTED:
            if pattern.search(error):
                raise InvalidQueryError(message)
    match = _JOIN_PATH.search(error) if isinstance(error, str) else None
    if match:
        cubes = "、".join(re.findall(r"'([^']+)'", match.group(1)))
        raise InvalidQueryError(_join_path_message(cubes, query))
    if status != 400 or not isinstance(error, str):
        return

    multiplied = _ROW_MULTIPLICATION.search(error)
    if multiplied:
        raise InvalidQueryError(
            f"{multiplied.group(1)} 跨了一对多的表，会把行数放大（row multiplication），"
            "这样算出的数不对，引擎拒绝了：别把这个度量和另一侧表的字段一起查，或请模型管理员改写它",
            params={"engine_error": _first_line(error)},
        )
    if _TEXT_VS_TIME.search(error):
        raise InvalidQueryError(
            "日期范围筛选（inDateRange / beforeDate / afterDate、timeDimensions 的 dateRange）"
            "用在了文字类型的字段上：数据库不能拿文字和日期比较。"
            "请改用 equals / gte / lte 按文字筛选，或换成模型里时间类型的字段",
            params={"engine_error": _first_line(error)},
        )
    refused = _clickhouse_refusal(error)
    if refused:
        raise InvalidQueryError(
            f"查询不成立：数据库算不了这条查询（ClickHouse：{refused}）。原样再查还会失败——"
            "多半是用到的某个度量 / 维度的 SQL 在这个库上算不了："
            "换掉相关字段逐个试，或请模型维护者修正它的 SQL"
        )
    if body.get("type") == "UserError" or _CALLER_DB_ERROR.search(error):
        line = re.sub(r"(invalid input syntax for type [^:]+):.*", r"\1", _first_line(error))
        raise InvalidQueryError(f"查询不成立：{line}")


_PHYSICAL = re.compile(r"analytics_[a-f0-9]{16,}|\bt_[a-f0-9]{16,}\b|\b[a-f0-9]{64}\b")


def _scrub(text: str) -> str:
    return _PHYSICAL.sub("…", text)[:_DETAIL_LIMIT]


class CubeTransportError(UpstreamError): ...


class CubeUnreachableError(CubeTransportError): ...


class CubeTimeoutError(UpstreamError):
    queue_size_checked: bool = False


class CubeResultTooLargeError(InvalidQueryError): ...


class CubeEngineTimeoutError(CubeTimeoutError): ...


_ENGINE_TIMEOUT = re.compile(
    r"Query execution timeout after|canceling statement due to statement timeout"
)


class CubeProtocolError(UpstreamError): ...


_HEX64 = re.compile(r"^[a-f0-9]{64}$")


def rank(urls: Sequence[str], key: str) -> list[str]:

    return sorted(
        urls, key=lambda url: hashlib.sha256(f"{key}\0{url}".encode()).digest(), reverse=True
    )


def _route_key(context: Mapping[str, Any]) -> str:

    pool = context.get("pool")
    if isinstance(pool, str) and _HEX64.match(pool):
        return pool
    model = context.get("model")
    return model if isinstance(model, str) else ""


_META_TTL = 300.0
_META_CACHE_SIZE = 512
_META_CACHE: dict[tuple[Any, ...], tuple[float, dict[str, Any], str | None]] = {}


def _meta_key(urls: list[str], pin: str | None, context: dict[str, Any]) -> tuple[Any, ...]:
    return (
        tuple(urls),
        pin,
        context.get("kind"),
        context.get("channel"),
        context.get("tenant"),
        context.get("model"),
        context.get("pool"),
        tuple(context.get("groups") or ()),
    )


_shared: httpx.Client | None = None
_shared_lock = threading.Lock()


def _shared_client() -> httpx.Client:

    global _shared
    with _shared_lock:
        if _shared is None or _shared.is_closed:
            _shared = httpx.Client(
                follow_redirects=False,
                limits=httpx.Limits(
                    max_connections=100, max_keepalive_connections=20, keepalive_expiry=2.0
                ),
            )
        return _shared


class CubeClient:
    _TOKEN_TTL_SECONDS = 60

    def __init__(
        self,
        urls: str | Sequence[str],
        secret: str,
        timeout: float = 60.0,
        transport: httpx.BaseTransport | None = None,
        *,
        pin: str | None = None,
    ) -> None:
        if timeout <= 0:
            raise ValueError("timeout must be positive")
        listed = [urls] if isinstance(urls, str) else list(urls)
        self._urls = [url.strip().rstrip("/") for url in listed if url.strip()]
        if not self._urls:
            raise ValueError("at least one query engine URL is required")
        if pin is not None and pin.rstrip("/") not in self._urls:
            raise InvalidRequestError("只能指定配置里的查询实例")
        self._pin = pin.rstrip("/") if pin is not None else None
        self._secret = secret
        self._timeout = timeout

        self._owns_client = transport is not None
        self._client = (
            httpx.Client(transport=transport, follow_redirects=False)
            if self._owns_client
            else _shared_client()
        )
        self._closed = False

        self.instance: str | None = None

    @property
    def urls(self) -> list[str]:
        return list(self._urls)

    def sql(
        self, sql: str, context: dict[str, Any], *, detail: bool = False
    ) -> list[dict[str, Any]]:

        payload = self._poll("/cubejs-api/v1/cubesql", context, {"query": sql})
        if "error" in payload:
            if detail:
                error = str(payload["error"])
                match = _JOIN_PATH.search(error)
                if match:
                    cubes = "、".join(re.findall(r"'([^']+)'", match.group(1)))
                    raise InvalidQueryError(f"SQL 查询失败：{_join_path_message(cubes, None)}")
                raise InvalidQueryError(f"SQL 查询失败：{_scrub(error)}")
            raise CubeProtocolError("查询失败")
        return self._rows(payload)

    def _poll(
        self, path: str, context: dict[str, Any], body: dict[str, Any], *, detail: bool = False
    ) -> dict[str, Any]:

        deadline = self._deadline()
        headers = self._headers(context)
        started = time.monotonic()
        sticky: str | None = None
        running = False
        try:
            while True:
                payload = self._request_json(
                    "POST",
                    path,
                    deadline=deadline,
                    headers=headers,
                    context=context,
                    sticky=sticky,
                    json_body=body,
                    detail=detail,
                )

                sticky = self.instance
                if payload.get("error") != "Continue wait":
                    return payload
                running = True
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise self._timed_out()
                time.sleep(min(0.1, remaining))
        except CubeTimeoutError as exc:
            if running and not isinstance(exc, CubeEngineTimeoutError):
                exc.params = {
                    **(exc.params or {}),
                    "running": True,
                    "waited_seconds": round(time.monotonic() - started, 1),
                }
            raise

    def _deadline(self) -> float:

        now = time.monotonic()
        mine = now + self._timeout
        outer = _call_budget.get()
        if outer is None or mine <= outer[0]:
            _waited.set(self._timeout)
            return mine
        _waited.set(outer[1])
        if outer[0] - now <= 0:
            raise self._timed_out()
        return outer[0]

    def _timed_out(self) -> CubeTimeoutError:

        waited = _waited.get()
        return CubeTimeoutError(
            "查询超时", params={"timeout_seconds": self._timeout if waited is None else waited}
        )

    def load(self, query: dict[str, Any], context: dict[str, Any]) -> list[dict[str, Any]]:

        return load_rows(self.load_response(query, context))

    def load_response(
        self, query: dict[str, Any], context: dict[str, Any], *, detail: bool = False
    ) -> dict[str, Any]:

        payload = self._poll("/cubejs-api/v1/load", context, {"query": query}, detail=detail)
        if "error" in payload:
            raise CubeProtocolError("查询或模型编译失败")
        self._rows(payload)
        return payload

    def compile_sql(
        self, query: dict[str, Any], context: dict[str, Any], *, detail: bool = False
    ) -> tuple[str, list[Any]]:

        payload = self._request_json(
            "POST",
            "/cubejs-api/v1/sql",
            deadline=self._deadline(),
            headers=self._headers(context),
            context=context,
            json_body={"query": query},
            detail=detail,
        )
        if "error" in payload:
            raise CubeProtocolError("查询编译失败")
        try:
            sql_text, params = payload["sql"]["sql"]
        except (KeyError, TypeError, ValueError) as exc:
            raise CubeProtocolError("查询编译响应缺少 sql 字段") from exc
        if not isinstance(sql_text, str) or not isinstance(params, list):
            raise CubeProtocolError("查询编译响应的 sql 字段格式错误")

        return _TIME_MARK.sub("", sql_text), params

    def meta(self, context: dict[str, Any], *, detail: bool = False) -> dict[str, Any]:

        key = None if self._owns_client or detail else _meta_key(self._urls, self._pin, context)
        if key is not None:
            hit = _META_CACHE.get(key)
            if hit is not None and hit[0] > time.monotonic():
                self.instance = hit[2]
                return hit[1]
        payload = self._request_json(
            "GET",
            "/cubejs-api/v1/meta",
            deadline=self._deadline(),
            headers=self._headers(context),
            context=context,
            detail=detail,
        )
        if "error" in payload:
            suffix = f"：{str(payload['error'])[:_DETAIL_LIMIT]}" if detail else ""
            raise CubeProtocolError("语义模型编译失败" + suffix)
        if key is not None:
            if len(_META_CACHE) >= _META_CACHE_SIZE:
                _META_CACHE.clear()
            _META_CACHE[key] = (time.monotonic() + _META_TTL, payload, self.instance)
        return payload

    def close(self) -> None:
        self._closed = True
        if self._owns_client:
            self._client.close()

    @property
    def closed(self) -> bool:
        return self._closed or self._client.is_closed

    def __enter__(self) -> CubeClient:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.close()

    def ready(self, url: str | None = None) -> bool:

        target = (url or self._pin or self._urls[0]).rstrip("/")
        if target not in self._urls:
            raise InvalidRequestError("只能探测配置里的查询实例")
        try:
            response = self._client.get(
                f"{target}/readyz", timeout=self._timeout, follow_redirects=False
            )
        except httpx.HTTPError:
            return False
        return response.status_code == 200

    def _headers(self, context: dict[str, Any]) -> dict[str, str]:
        issued_at = int(time.time())
        claims = dict(context)
        claims.update(
            iat=issued_at, exp=issued_at + max(self._TOKEN_TTL_SECONDS, int(self._timeout) + 30)
        )
        token = jwt.encode(claims, self._secret, algorithm="HS256")
        headers = {"Authorization": "Bearer " + token}

        request_id = request_id_var.get()
        if request_id and _CUBE_REQUEST_ID.fullmatch(request_id):
            headers["x-request-id"] = request_id
        return headers

    def _send(
        self,
        method: str,
        path: str,
        *,
        deadline: float,
        headers: dict[str, str],
        context: Mapping[str, Any],
        sticky: str | None,
        json_body: dict[str, Any] | None,
    ) -> httpx.Response:

        if sticky:
            candidates = [sticky]
        elif self._pin:
            candidates = [self._pin]
        else:
            candidates = rank(self._urls, _route_key(context))
        failure: httpx.HTTPError | None = None
        for base in candidates:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise self._timed_out()
            try:
                response = self._client.request(
                    method,
                    base + path,
                    headers=headers,
                    json=json_body,
                    timeout=httpx.Timeout(remaining, connect=min(remaining, _CONNECT_TIMEOUT)),
                )
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                failure = exc
                self.instance = base
                continue
            except httpx.TimeoutException as exc:
                raise self._timed_out() from exc
            except httpx.HTTPError as exc:
                raise CubeTransportError("无法连接查询引擎") from exc
            self.instance = base
            return response
        raise CubeUnreachableError("无法连接查询引擎") from failure

    def _request_json(
        self,
        method: str,
        path: str,
        *,
        deadline: float,
        headers: dict[str, str],
        context: Mapping[str, Any],
        sticky: str | None = None,
        json_body: dict[str, Any] | None = None,
        detail: bool = False,
    ) -> dict[str, Any]:
        response = self._send(
            method,
            path,
            deadline=deadline,
            headers=headers,
            context=context,
            sticky=sticky,
            json_body=json_body,
        )

        if response.is_redirect or response.status_code >= 400:
            if response.status_code in (400, 500) and not detail:
                query = json_body.get("query") if json_body else None
                _raise_known_query_error(response.text, query, status=response.status_code)
            message = f"查询引擎返回 HTTP {response.status_code}"
            if detail and not response.is_redirect:
                try:
                    body = json.loads(response.text)
                except (json.JSONDecodeError, UnicodeDecodeError):
                    body = response.text
                error = body.get("error", body) if isinstance(body, dict) else body
                message += f"：{str(error)[:_DETAIL_LIMIT]}"
            raise CubeTransportError(message)
        try:
            payload = json.loads(response.text, parse_float=Decimal)
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            if not path.endswith("/cubesql"):
                raise CubeProtocolError("查询引擎返回了无效 JSON") from exc
            try:
                chunks = [
                    json.loads(line, parse_float=Decimal)
                    for line in response.text.splitlines()
                    if line.strip()
                ]
                payload = {"data": []}
                for chunk in chunks:
                    if not isinstance(chunk, dict):
                        raise ValueError("invalid chunk")
                    if "error" in chunk:
                        raise ValueError("stream error")
                    if "schema" in chunk:
                        payload["schema"] = chunk["schema"]
                    if "data" in chunk:
                        payload["data"].extend(chunk["data"])
            except (ValueError, TypeError, AttributeError) as stream_exc:
                raise CubeProtocolError("查询引擎返回了无效 JSON 流") from stream_exc
        if not isinstance(payload, dict):
            raise CubeProtocolError("查询引擎响应必须是 JSON 对象")
        return payload

    @staticmethod
    def _rows(payload: dict[str, Any]) -> list[dict[str, Any]]:
        data = payload.get("data")
        if not isinstance(data, list):
            raise CubeProtocolError("查询引擎响应缺少有效的 data 数组")
        if all(isinstance(row, Mapping) for row in data):
            return [dict(row) for row in data]

        schema = payload.get("schema")
        if not isinstance(schema, list):
            raise CubeProtocolError("查询引擎响应缺少有效的 schema 数组")
        columns: list[str] = []
        for item in schema:
            if not isinstance(item, Mapping) or not isinstance(item.get("name"), str):
                raise CubeProtocolError("查询结果结构包含无效列")
            columns.append(item["name"])
        if len(columns) != len(set(columns)):
            raise CubeProtocolError("查询结果结构包含重复列别名")

        rows: list[dict[str, Any]] = []
        for row in data:
            if isinstance(row, (str, bytes)) or not isinstance(row, Sequence):
                raise CubeProtocolError("查询结果包含无效行")
            if len(row) != len(columns):
                raise CubeProtocolError("查询结果行与结构列数不一致")
            rows.append(dict(zip(columns, row, strict=True)))
        return rows


__all__ = [
    "CubeClient",
    "CubeProtocolError",
    "CubeEngineTimeoutError",
    "CubeResultTooLargeError",
    "CubeTimeoutError",
    "CubeTransportError",
    "CubeUnreachableError",
    "load_rows",
    "rank",
]


def load_rows(payload: dict[str, Any]) -> list[dict[str, Any]]:

    return [
        {name.removeprefix("analysis."): value for name, value in row.items()}
        for row in CubeClient._rows(payload)
    ]
