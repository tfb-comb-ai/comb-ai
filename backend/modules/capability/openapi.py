from __future__ import annotations

import json
from decimal import Decimal
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx
import yaml

from contracts.capability import ToolOption, ToolParam, ToolResult, ToolSpec
from contracts.errors import ErrorCode, InvalidRequestError
from contracts.outbound_policy import OutboundPolicyRules
from modules.capability.normalize import param_type_of, shape_of
from modules.data_platform.guard import check_outbound_url, pinned

_METHODS = ("get", "post", "put", "patch", "delete", "head")


_SAFE_METHODS = frozenset({"get", "head"})

_MAX_REF_HOPS = 16


def parse_document(text: str) -> dict[str, Any]:

    text = text.strip()
    if not text:
        raise InvalidRequestError("OpenAPI 内容是空的", code=ErrorCode.INVALID_CONFIG)
    try:
        doc = yaml.safe_load(text)
    except yaml.YAMLError as exc:
        raise InvalidRequestError(
            f"这份 OpenAPI 既不是合法 JSON 也不是合法 YAML：{exc}",
            code=ErrorCode.INVALID_CONFIG,
        ) from exc
    if not isinstance(doc, dict):
        raise InvalidRequestError("OpenAPI 的顶层必须是一个对象", code=ErrorCode.INVALID_CONFIG)
    if not isinstance(doc.get("paths"), dict) or not doc["paths"]:
        raise InvalidRequestError(
            "这份 OpenAPI 里没有 paths——没有接口可以变成工具",
            code=ErrorCode.INVALID_CONFIG,
        )
    return doc


def base_url_of(doc: dict[str, Any], fallback: str = "") -> str:

    servers = doc.get("servers")
    if isinstance(servers, list) and servers:
        first = servers[0]
        if isinstance(first, dict) and first.get("url"):
            url = str(first["url"])

            if urlsplit(url).scheme:
                return url.rstrip("/")
            if fallback:
                return urljoin(fallback.rstrip("/") + "/", url.lstrip("/")).rstrip("/")
    host = doc.get("host")
    if host:
        scheme = "https"
        schemes = doc.get("schemes")
        if isinstance(schemes, list) and schemes:
            scheme = str(schemes[0])
        return f"{scheme}://{host}{doc.get('basePath', '')}".rstrip("/")
    if fallback:
        return fallback.rstrip("/")
    raise InvalidRequestError(
        "这份 OpenAPI 没写服务器地址（servers / host），请在下面补一个基础 URL",
        code=ErrorCode.INVALID_CONFIG,
    )


def _deref(node: Any, doc: dict[str, Any], seen: frozenset[str] = frozenset()) -> Any:

    if len(seen) > _MAX_REF_HOPS:
        return {}
    if isinstance(node, dict):
        ref = node.get("$ref")
        if isinstance(ref, str):
            if not ref.startswith("#/") or ref in seen:
                return {}
            target: Any = doc
            for part in ref[2:].split("/"):
                part = part.replace("~1", "/").replace("~0", "~")
                if not isinstance(target, dict) or part not in target:
                    return {}
                target = target[part]
            return _deref(target, doc, seen | {ref})
        return {key: _deref(value, doc, seen) for key, value in node.items()}
    if isinstance(node, list):
        return [_deref(item, doc, seen) for item in node]
    return node


def _operation_name(method: str, path: str, operation: dict[str, Any]) -> str:
    raw = operation.get("operationId")
    if isinstance(raw, str) and raw.strip():
        return raw.strip()

    slug = "".join(ch if ch.isalnum() else "_" for ch in path).strip("_")
    return f"{method}_{slug}" if slug else method


def _body_params(operation: dict[str, Any], doc: dict[str, Any]) -> list[ToolParam]:

    schema: dict[str, Any] = {}
    body = operation.get("requestBody")
    if isinstance(body, dict):
        content = _deref(body, doc).get("content")
        if isinstance(content, dict):
            picked = content.get("application/json") or next(
                (
                    item
                    for item in content.values()
                    if isinstance(item, dict) and item.get("schema")
                ),
                None,
            )
            if isinstance(picked, dict) and isinstance(picked.get("schema"), dict):
                schema = picked["schema"]
    if not schema:
        for raw in operation.get("parameters") or []:
            item = _deref(raw, doc)
            if isinstance(item, dict) and item.get("in") == "body":
                schema = item.get("schema") or {}
                break
    props = schema.get("properties")
    if not isinstance(props, dict):
        return []
    required = set(schema.get("required") or [])
    out: list[ToolParam] = []
    for name, raw in props.items():
        sub = raw if isinstance(raw, dict) else {}
        out.append(
            ToolParam(
                name=name,
                label=str(sub.get("title") or name),
                description=str(sub.get("description") or ""),
                type=param_type_of(sub, name),
                required=name in required,
                default=sub.get("default"),
                options=[ToolOption(value=str(i), label=str(i)) for i in (sub.get("enum") or [])],
                raw={"in": "body", "schema": sub},
            )
        )
    return out


def _response_shape(operation: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    responses = operation.get("responses")
    if not isinstance(responses, dict):
        return {}
    for code in ("200", "201", "default", 200, 201):
        entry = responses.get(code)
        if not isinstance(entry, dict):
            continue
        entry = _deref(entry, doc)

        if isinstance(entry.get("schema"), dict):
            return shape_of(entry["schema"])
        content = entry.get("content")
        if isinstance(content, dict):
            picked = content.get("application/json") or next(
                (item for item in content.values() if isinstance(item, dict)), None
            )
            if isinstance(picked, dict) and isinstance(picked.get("schema"), dict):
                return shape_of(picked["schema"])
    return {}


def discover(schema_text: str, base_url: str = "") -> list[ToolSpec]:

    doc = parse_document(schema_text)

    resolved = base_url_of(doc, base_url)
    out: list[ToolSpec] = []
    seen: set[str] = set()
    for path, raw_item in (doc.get("paths") or {}).items():
        item = _deref(raw_item, doc)
        if not isinstance(item, dict):
            continue
        shared = item.get("parameters") or []
        for method in _METHODS:
            operation = item.get(method)
            if not isinstance(operation, dict):
                continue
            name = _operation_name(method, str(path), operation)

            base_name = name
            suffix = 2
            while name in seen:
                name = f"{base_name}_{suffix}"
                suffix += 1
            seen.add(name)

            params: list[ToolParam] = []
            for raw_param in [*shared, *(operation.get("parameters") or [])]:
                param = _deref(raw_param, doc)
                if not isinstance(param, dict) or param.get("in") == "body":
                    continue
                where = str(param.get("in") or "query")
                if where == "cookie":
                    continue
                raw_schema = param.get("schema")
                sub: dict[str, Any] = raw_schema if isinstance(raw_schema, dict) else param
                params.append(
                    ToolParam(
                        name=str(param.get("name") or ""),
                        label=str(param.get("name") or ""),
                        description=str(param.get("description") or ""),
                        type=param_type_of(sub, str(param.get("name") or "")),
                        required=bool(param.get("required")) or where == "path",
                        default=sub.get("default"),
                        options=[
                            ToolOption(value=str(i), label=str(i)) for i in (sub.get("enum") or [])
                        ],
                        raw={"in": where},
                    )
                )
            params += _body_params(operation, doc)

            out.append(
                ToolSpec(
                    name=name,
                    label=str(operation.get("summary") or name),
                    description=str(operation.get("description") or operation.get("summary") or ""),
                    params=[item for item in params if item.name],
                    output_shape=_response_shape(operation, doc),
                    safe_to_repeat=method in _SAFE_METHODS,
                    raw={"method": method, "path": str(path), "base": resolved},
                )
            )
    return out


def _route_of(tool: ToolSpec) -> dict[str, Any]:
    if not tool.raw.get("path"):
        raise InvalidRequestError(
            f"工具「{tool.name}」缺少路由信息，请刷新一次这个能力",
            code=ErrorCode.INVALID_CONFIG,
        )
    return tool.raw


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


def invoke(
    tool: ToolSpec,
    parameters: dict[str, Any],
    *,
    credentials: dict[str, str],
    outbound_policy: OutboundPolicyRules,
    timeout_s: float = 60,
) -> ToolResult:

    route = _route_of(tool)
    method = str(route.get("method") or "get").upper()
    path = str(route.get("path") or "/")
    base = str(route.get("base") or "")

    query: dict[str, Any] = {}
    headers: dict[str, str] = {}
    body: dict[str, Any] = {}
    for param in tool.params:
        if param.name not in parameters:
            continue
        value = parameters[param.name]
        where = str(param.raw.get("in") or "query")
        if where == "path":
            path = path.replace("{" + param.name + "}", str(value))
        elif where == "header":
            headers[param.name] = str(value)
        elif where == "body":
            body[param.name] = value
        else:
            query[param.name] = value

    missing = [item.name for item in tool.params if item.required and item.name not in parameters]
    if missing:
        raise InvalidRequestError(
            f"工具「{tool.name}」缺必填参数：{'、'.join(missing)}",
            code=ErrorCode.INVALID_CONFIG,
        )

    for key, value in credentials.items():
        if value:
            headers[key] = value

    url = urljoin(base.rstrip("/") + "/", path.lstrip("/"))

    target, host, extensions = pinned(url, check_outbound_url(url, outbound_policy))
    headers.update(host)

    kwargs: dict[str, Any] = {
        "params": query,
        "headers": headers,
        "timeout": timeout_s,
        "extensions": extensions,
    }
    if body:
        kwargs["content"] = json.dumps(body, ensure_ascii=False, default=str).encode()
        headers.setdefault("Content-Type", "application/json")

    with httpx.Client(follow_redirects=False) as client:
        response = client.request(method, target, **kwargs)
    if response.status_code >= 400:
        return ToolResult(
            ok=False,
            error=f"上游返回 {response.status_code}：{response.text[:300]}",
        )
    text = response.text
    if not text.strip():
        return ToolResult(ok=True, data=None)
    try:
        data = _decimal_safe(text)
    except ValueError:
        return ToolResult(ok=True, data=text)
    return ToolResult(ok=True, data=data)
