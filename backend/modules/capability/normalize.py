from __future__ import annotations

from typing import Any

from contracts.capability import ParamType, ToolOption, ToolParam

_JSON_TYPES: dict[str, ParamType] = {
    "string": "string",
    "number": "number",
    "integer": "integer",
    "boolean": "boolean",
    "object": "json",
    "array": "json",
}


_SECRET_HINTS = ("password", "secret", "token", "api_key", "apikey", "access_key")


def _looks_secret(name: str) -> bool:
    low = name.lower()
    return any(hint in low for hint in _SECRET_HINTS)


def param_type_of(schema: dict[str, Any], name: str = "") -> ParamType:

    if schema.get("enum"):
        return "select"
    if name and _looks_secret(name):
        return "secret"
    raw = schema.get("type")
    if isinstance(raw, list):
        raw = next((item for item in raw if item != "null"), None)
    if isinstance(raw, str):
        return _JSON_TYPES.get(raw, "string")

    if schema.get("properties"):
        return "json"
    return "string"


def from_json_schema(
    schema: dict[str, Any],
    *,
    required: set[str] | None = None,
    extra: dict[str, Any] | None = None,
) -> list[ToolParam]:

    props = schema.get("properties")
    if not isinstance(props, dict):
        return []
    req = set(required or schema.get("required") or [])
    out: list[ToolParam] = []
    for name, raw in props.items():
        if not isinstance(raw, dict):
            raw = {}
        out.append(
            ToolParam(
                name=name,
                label=str(raw.get("title") or name),
                description=str(raw.get("description") or ""),
                type=param_type_of(raw, name),
                required=name in req,
                default=raw.get("default"),
                options=[
                    ToolOption(value=str(item), label=str(item)) for item in (raw.get("enum") or [])
                ],
                raw={**(extra or {}), "schema": raw},
            )
        )
    return out


MAX_SHAPE_DEPTH = 5


def shape_of(schema: dict[str, Any], depth: int = 0) -> dict[str, Any]:

    if not isinstance(schema, dict) or depth > MAX_SHAPE_DEPTH:
        return {}
    out: dict[str, Any] = {}
    kind = schema.get("type")
    if kind:
        out["type"] = kind
    if isinstance(schema.get("properties"), dict):
        out["properties"] = {
            key: shape_of(value, depth + 1) if isinstance(value, dict) else {}
            for key, value in schema["properties"].items()
        }
    if isinstance(schema.get("items"), dict):
        out["items"] = shape_of(schema["items"], depth + 1)
    if schema.get("description"):
        out["description"] = schema["description"]
    return out
