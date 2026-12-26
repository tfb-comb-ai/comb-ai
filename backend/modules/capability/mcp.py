from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

import httpx

from contracts.capability import ToolResult, ToolSpec
from contracts.errors import ErrorCode, InvalidRequestError
from contracts.outbound_policy import OutboundPolicyRules
from modules.capability.normalize import from_json_schema, shape_of
from modules.data_platform.guard import check_outbound_url, pinned

PROTOCOL_VERSION = "2025-06-18"

STATELESS_VERSION = "2026-07-28"
_CLIENT_INFO = {"name": "shuzi", "version": "1"}
_VERSION_META = "io.modelcontextprotocol/protocolVersion"
_STATELESS_META = {
    _VERSION_META: STATELESS_VERSION,
    "io.modelcontextprotocol/clientCapabilities": {},
    "io.modelcontextprotocol/clientInfo": _CLIENT_INFO,
}
UNSUPPORTED_VERSION = -32022


def _decimal_safe(text: str) -> Any:

    def walk(value: Any) -> Any:
        if isinstance(value, Decimal):
            return str(value)
        if isinstance(value, dict):
            return {key: walk(item) for key, item in value.items()}
        if isinstance(value, list):
            return [walk(item) for item in value]
        return value

    return walk(json.loads(text, parse_float=Decimal))


def _payload(response: httpx.Response) -> dict[str, Any]:

    content_type = response.headers.get("content-type", "")
    text = response.text
    if "text/event-stream" not in content_type:
        if not text.strip():
            return {}
        parsed_body = _decimal_safe(text)
        return parsed_body if isinstance(parsed_body, dict) else {}
    last: dict[str, Any] = {}
    for line in text.splitlines():
        if not line.startswith("data:"):
            continue
        chunk = line[5:].strip()
        if not chunk or chunk == "[DONE]":
            continue
        try:
            parsed = _decimal_safe(chunk)
        except ValueError:
            continue
        if isinstance(parsed, dict) and ("result" in parsed or "error" in parsed):
            last = parsed
    return last


class Session:
    def __init__(
        self,
        server_url: str,
        *,
        credentials: dict[str, str] | None = None,
        outbound_policy: OutboundPolicyRules,
        timeout_s: float = 60,
    ) -> None:
        check_outbound_url(server_url, outbound_policy)
        self._url = server_url
        self._policy = outbound_policy
        self._timeout = timeout_s
        self._headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            "MCP-Protocol-Version": PROTOCOL_VERSION,
            **{key: value for key, value in (credentials or {}).items() if value},
        }
        self._client: httpx.Client | None = None
        self._next_id = 0

        self._stateless = False

    def __enter__(self) -> Session:
        self._client = httpx.Client(follow_redirects=False, timeout=self._timeout)
        try:
            self._stateless = self._discover()
            if not self._stateless:
                self._handshake()
        except BaseException:
            self.__exit__()
            raise
        return self

    def __exit__(self, *_: object) -> None:
        if self._client is not None:
            self._client.close()
            self._client = None

    def _post(self, body: dict[str, Any], headers: dict[str, str]) -> httpx.Response:
        assert self._client is not None, "要在 with 里用"

        target, host, extensions = pinned(self._url, check_outbound_url(self._url, self._policy))
        return self._client.post(
            target, headers={**headers, **host}, json=body, extensions=extensions
        )

    def _body(self, method: str, params: dict[str, Any] | None, notify: bool) -> dict[str, Any]:
        body: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            body["params"] = params
        if not notify:
            self._next_id += 1
            body["id"] = self._next_id
        return body

    def _stateless_headers(self, method: str, params: dict[str, Any]) -> dict[str, str]:
        headers = {**self._headers, "MCP-Protocol-Version": STATELESS_VERSION, "Mcp-Method": method}
        if method == "tools/call" and params.get("name"):
            headers["Mcp-Name"] = str(params["name"])
        return headers

    def _send(self, method: str, params: dict[str, Any] | None, *, notify: bool = False) -> Any:
        if self._stateless:
            params = {**(params or {}), "_meta": _STATELESS_META}
            headers = self._stateless_headers(method, params)
        else:
            headers = self._headers
        response = self._post(self._body(method, params, notify), headers)
        if response.status_code >= 400:
            raise InvalidRequestError(
                f"MCP 服务器返回 {response.status_code}：{response.text[:200]}",
                code=ErrorCode.UPSTREAM_ERROR,
            )
        if notify:
            return None
        message = _payload(response)
        if not isinstance(message, dict):
            raise InvalidRequestError(
                "MCP 服务器返回的不是 JSON-RPC", code=ErrorCode.UPSTREAM_ERROR
            )
        if "error" in message:
            detail = message["error"]
            text = detail.get("message") if isinstance(detail, dict) else str(detail)
            raise InvalidRequestError(f"MCP 报错：{text}", code=ErrorCode.UPSTREAM_ERROR)
        return message.get("result")

    def _discover(self) -> bool:

        params = {"_meta": _STATELESS_META}
        response = self._post(
            self._body("server/discover", params, False),
            self._stateless_headers("server/discover", params),
        )
        if response.status_code >= 500:
            raise InvalidRequestError(
                f"MCP 服务器返回 {response.status_code}：{response.text[:200]}",
                code=ErrorCode.UPSTREAM_ERROR,
            )
        if response.status_code >= 400:
            return False
        try:
            message = _payload(response)
        except ValueError:
            return False
        error = message.get("error") if isinstance(message, dict) else None
        if error is not None or not isinstance(message.get("result"), dict):
            data = error.get("data") if isinstance(error, dict) else None
            supported = data.get("supported") if isinstance(data, dict) else None
            if (
                isinstance(error, dict)
                and error.get("code") == UNSUPPORTED_VERSION
                and isinstance(supported, list)
                and STATELESS_VERSION in supported
            ):
                raise InvalidRequestError(
                    f"MCP 报错：{error.get('message')}", code=ErrorCode.UPSTREAM_ERROR
                )
            return False
        versions = message["result"].get("supportedVersions")
        return not isinstance(versions, list) or STATELESS_VERSION in versions

    def _handshake(self) -> None:
        self._send(
            "initialize",
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": _CLIENT_INFO,
            },
        )

        self._send("notifications/initialized", {}, notify=True)

    def list_tools(self) -> list[ToolSpec]:
        out: list[ToolSpec] = []
        cursor: str | None = None

        for _ in range(50):
            params = {"cursor": cursor} if cursor else {}
            result = self._send("tools/list", params) or {}
            for raw in result.get("tools") or []:
                if not isinstance(raw, dict) or not raw.get("name"):
                    continue
                raw_in = raw.get("inputSchema")
                schema = raw_in if isinstance(raw_in, dict) else {}
                raw_out = raw.get("outputSchema")
                output = raw_out if isinstance(raw_out, dict) else {}
                out.append(
                    ToolSpec(
                        name=str(raw["name"]),
                        label=str(raw.get("title") or raw.get("name")),
                        description=str(raw.get("description") or ""),
                        params=from_json_schema(schema or {}),
                        output_shape=shape_of(output or {}),
                        safe_to_repeat=False,
                        raw={"kind": "mcp"},
                    )
                )
            cursor = result.get("nextCursor")
            if not cursor:
                break
        return out

    def call(self, name: str, arguments: dict[str, Any]) -> ToolResult:
        result = self._send("tools/call", {"name": name, "arguments": arguments}) or {}
        return _to_result(result)


def _to_result(result: dict[str, Any]) -> ToolResult:

    logs: list[str] = []
    texts: list[str] = []
    for item in result.get("content") or []:
        if not isinstance(item, dict):
            continue
        if item.get("type") == "text":
            texts.append(str(item.get("text") or ""))
        else:
            logs.append(f"（忽略了一段 {item.get('type')} 内容）")

    if result.get("isError"):
        return ToolResult(ok=False, error="\n".join(texts) or "MCP 工具报错但没说原因", logs=logs)

    structured = result.get("structuredContent")
    if structured is not None:
        return ToolResult(ok=True, data=structured, logs=logs)
    if texts:
        joined = "\n".join(texts)

        try:
            return ToolResult(ok=True, data=_decimal_safe(joined), logs=logs)
        except ValueError:
            return ToolResult(ok=True, data=joined, logs=logs)
    return ToolResult(ok=False, error="MCP 工具没有返回任何内容", logs=logs)


def discover(
    server_url: str,
    *,
    credentials: dict[str, str] | None = None,
    outbound_policy: OutboundPolicyRules,
    timeout_s: float = 60,
) -> list[ToolSpec]:
    with Session(
        server_url,
        credentials=credentials,
        outbound_policy=outbound_policy,
        timeout_s=timeout_s,
    ) as session:
        return session.list_tools()


def invoke(
    server_url: str,
    tool_name: str,
    parameters: dict[str, Any],
    *,
    credentials: dict[str, str] | None = None,
    outbound_policy: OutboundPolicyRules,
    timeout_s: float = 60,
) -> ToolResult:
    with Session(
        server_url,
        credentials=credentials,
        outbound_policy=outbound_policy,
        timeout_s=timeout_s,
    ) as session:
        return session.call(tool_name, parameters)
