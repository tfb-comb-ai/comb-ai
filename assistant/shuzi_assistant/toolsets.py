from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import replace
from typing import Any

from pydantic_ai import ModelRetry, RunContext
from pydantic_ai.exceptions import ToolFailed
from pydantic_ai.mcp import CallToolFunc, MCPToolset
from pydantic_ai.tools import ToolDefinition
from pydantic_ai.toolsets import AbstractToolset

from shuzi_assistant.auth import Principal
from shuzi_assistant.history import columns_of, compact_result, truncate_for_llm
from shuzi_assistant.platform import PLATFORM_WRITE_TOOLS, VIA_ASSISTANT
from shuzi_assistant.types import CapturedQuery

QUERY_TOOL = "cube_query"
COMPARE_TOOL = "cube_compare"
QUERY_TOOLS = frozenset({QUERY_TOOL, COMPARE_TOOL})

VALIDATE_TOOL = "cube_validate_query"

SQL_TOOL = "cube_sql"


class QueryCapture:
    def __init__(self, taken: Iterable[str] = ()) -> None:
        self.runs: dict[str, CapturedQuery] = {}
        self.by_call: dict[str, list[CapturedQuery]] = {}
        self._taken = set(taken)

    def claim(self, call_id: str) -> str:
        query_id, n = call_id, 1
        while query_id in self._taken:
            n += 1
            query_id = f"{call_id}~{n}"
        self._taken.add(query_id)
        return query_id


def _time_dimensions_in_dimensions(query: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    dimensions = query.get("dimensions")
    if not isinstance(dimensions, list):
        return query, []
    objects = [
        d for d in dimensions if isinstance(d, dict) and d.get("dimension") and d.get("granularity")
    ]
    if not objects:
        return query, []
    existing = query.get("timeDimensions") or []
    taken = {t.get("dimension") for t in existing if isinstance(t, dict)}
    if any(o["dimension"] in taken for o in objects):
        return query, []

    moved = [dict(o) for o in objects]
    fixed = {
        **query,
        "dimensions": [d for d in dimensions if d not in objects],
        "timeDimensions": [*existing, *moved],
    }
    return fixed, [
        f"dimensions 里的「{o['dimension']}」已按 timeDimensions 理解"
        "（带粒度的时间维度写在 timeDimensions 里）"
        for o in moved
    ]


_GRAINS = ("second", "minute", "hour", "day", "week", "month", "quarter", "year")
_GRAINED = re.compile(
    r"^([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*)\.(" + "|".join(_GRAINS) + r")$"
)


def _grained_names_in_dimensions(query: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    dimensions = query.get("dimensions")
    if not isinstance(dimensions, list):
        return query, []
    hits = [(d, m) for d in dimensions if isinstance(d, str) and (m := _GRAINED.match(d))]
    if not hits:
        return query, []
    times = [dict(t) if isinstance(t, dict) else t for t in query.get("timeDimensions") or []]
    notes: list[str] = []
    dropped: list[str] = []
    for name, match in hits:
        member, grain = match.group(1), match.group(2)
        same = [t for t in times if isinstance(t, dict) and t.get("dimension") == member]
        if not same:
            times.append({"dimension": member, "granularity": grain})
        elif len(same) == 1 and same[0].get("granularity") in (None, grain):
            same[0]["granularity"] = grain
        else:
            continue
        dropped.append(name)
        notes.append(f"dimensions 里的「{name}」已按 timeDimensions 的 {member}（按 {grain}）理解")
    if not dropped:
        return query, []
    fixed = {
        **query,
        "dimensions": [d for d in dimensions if d not in dropped],
        "timeDimensions": times,
    }
    return fixed, notes


def _overlay_measures_as_output(args: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    query, view, overlay = args["query"], args.get("view"), args.get("overlay")
    if any(query.get(key) for key in ("measures", "dimensions", "timeDimensions")):
        return args, []
    if not isinstance(view, str) or not view or not isinstance(overlay, dict):
        return args, []
    items = overlay.get("measures")
    names = [
        m["name"] for m in items or [] if isinstance(m, dict) and isinstance(m.get("name"), str)
    ]
    if not names or not isinstance(items, list) or len(names) != len(items):
        return args, []
    measures = [f"{view}.{name}" for name in names]
    return {**args, "query": {**query, "measures": measures}}, [
        f"query 里没有输出成员，已把 overlay 的度量列进 query.measures：{'、'.join(measures)}"
        "（叠加度量要列进 query.measures 才会输出）"
    ]


_OVERLAY_MEMBER_FIELDS = {
    "measures": ("base", "source"),
    "bins": ("base",),
    "calculations": ("measure", "time_dimension"),
}


def _short_overlay_members(args: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    view, overlay = args.get("view"), args.get("overlay")
    if not isinstance(view, str) or not view or not isinstance(overlay, dict):
        return args, []
    prefix = f"{view}."
    changed: list[str] = []

    def short(value: Any) -> Any:
        if isinstance(value, str) and value.startswith(prefix) and "." not in value[len(prefix) :]:
            changed.append(value)
            return value[len(prefix) :]
        return value

    def fix(item: Any, fields: tuple[str, ...]) -> Any:
        if not isinstance(item, dict):
            return item
        out = {k: short(v) if k in fields else v for k, v in item.items()}
        if isinstance(out.get("partition"), list):
            out["partition"] = [short(v) for v in out["partition"]]
        if isinstance(out.get("filters"), list):
            out["filters"] = [fix(f, ("member",)) for f in out["filters"]]
        return out

    fixed = {
        key: [fix(item, _OVERLAY_MEMBER_FIELDS[key]) for item in value]
        if key in _OVERLAY_MEMBER_FIELDS and isinstance(value, list)
        else value
        for key, value in overlay.items()
    }
    if not changed:
        return args, []
    return {**args, "overlay": fixed}, [
        f"overlay 里的成员写短名（不带视图前缀），已改：{'、'.join(dict.fromkeys(changed))}"
    ]


def _calculations_as_output(args: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    query, view, overlay = args["query"], args.get("view"), args.get("overlay")
    if not isinstance(view, str) or not view or not isinstance(overlay, dict):
        return args, []
    items = overlay.get("calculations")
    if not isinstance(items, list):
        return args, []
    measures = query.get("measures") or []
    if not isinstance(measures, list):
        return args, []
    missing = [
        f"{view}.{c['name']}"
        for c in items
        if isinstance(c, dict)
        and isinstance(c.get("name"), str)
        and f"{view}.{c['name']}" not in measures
    ]
    if not missing:
        return args, []
    return {**args, "query": {**query, "measures": [*measures, *missing]}}, [
        f"overlay 的计算列要列进 query.measures 才会输出，已补上：{'、'.join(missing)}"
    ]


def _is_param(value: Any) -> bool:
    return isinstance(value, dict) and "$param" in value


def _without_page_params(query: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    filters = query.get("filters")
    times = query.get("timeDimensions")
    dropped: list[str] = []
    fixed = dict(query)
    if isinstance(filters, list):
        kept = []
        for f in filters:
            values = f.get("values") if isinstance(f, dict) else None
            if isinstance(values, list) and any(_is_param(v) for v in values) or _is_param(values):
                dropped.append(str(f.get("member", "?")))
            else:
                kept.append(f)
        fixed["filters"] = kept
    if isinstance(times, list):
        fixed["timeDimensions"] = [
            {k: v for k, v in t.items() if k != "dateRange"}
            if isinstance(t, dict) and _is_param(t.get("dateRange"))
            else t
            for t in times
        ]
        dropped += [
            str(t.get("dimension", "?"))
            for t in times
            if isinstance(t, dict) and _is_param(t.get("dateRange"))
        ]
    if not dropped:
        return query, []
    return fixed, [
        f"校验时去掉了用 $param 的筛选（{'、'.join(dropped)}：页面运行时才有值），其余照常核对"
    ]


_QUERY_KEYS = (
    "measures",
    "dimensions",
    "timeDimensions",
    "filters",
    "segments",
    "order",
    "limit",
    "offset",
    "total",
    "timezone",
    "ungrouped",
)


def repair_query_args(name: str, args: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:

    query = args.get("query")
    if name not in (QUERY_TOOL, VALIDATE_TOOL, SQL_TOOL) or not isinstance(query, dict):
        return args, []
    notes: list[str] = []
    moved = [key for key in ("overlay", "post") if key in query and key not in args]
    fixed = args
    if moved:
        fixed = {**args, "query": {k: v for k, v in query.items() if k not in moved}}
        fixed |= {key: query[key] for key in moved}
        notes += [f"{key} 已按顶层参数理解（你把它写在了 query 里面）" for key in moved]

    inward = [k for k in _QUERY_KEYS if k in fixed and k not in fixed["query"]]
    if inward:
        fixed = {k: v for k, v in fixed.items() if k not in inward} | {
            "query": {**fixed["query"], **{k: fixed[k] for k in inward}}
        }
        notes += [f"{key} 已挪进 query（它是查询本身的参数）" for key in inward]
    repaired_query, time_notes = _time_dimensions_in_dimensions(fixed["query"])
    if time_notes:
        fixed = {**fixed, "query": repaired_query}
        notes += time_notes
    repaired_query, grain_notes = _grained_names_in_dimensions(fixed["query"])
    if grain_notes:
        fixed = {**fixed, "query": repaired_query}
        notes += grain_notes
    fixed, short_notes = _short_overlay_members(fixed)
    notes += short_notes
    fixed, output_notes = _overlay_measures_as_output(fixed)
    fixed, calc_notes = _calculations_as_output(fixed)
    output_notes += calc_notes
    if name == VALIDATE_TOOL:
        params_free, param_notes = _without_page_params(fixed["query"])
        if param_notes:
            fixed = {**fixed, "query": params_free}
            output_notes += param_notes
    return fixed, notes + output_notes


OVERSIZED_MARKER = (
    "\n…（结果太长，已截断：原长 {size} 个字符，后面的没有给你。"
    "这个工具支持 part / offset 的话用它分块读，否则把范围收窄再调用）"
)


def platform_toolset(
    principal: Principal,
    *,
    platform_url: str,
    limit: int,
    capture: QueryCapture,
    query_limit: int | None = None,
    revalidate: Callable[[], Awaitable[None]] | None = None,
    space_id: str | None = None,
) -> AbstractToolset[Any]:

    query_limit = query_limit or limit

    async def process(
        ctx: RunContext[Any], call_tool: CallToolFunc, name: str, args: dict[str, Any]
    ) -> Any:
        args, notes = repair_query_args(name, args)
        try:
            result = await call_tool(name, args)
        except ModelRetry:
            if revalidate is not None:
                await revalidate()
            raise
        if name in METADATA_TOOLS:
            result = drop_empty(result)
        if notes and name not in QUERY_TOOLS and isinstance(result, dict):
            result = {**result, "notes": notes}
        if name not in QUERY_TOOLS:
            text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False)
            if len(text) > limit * 2:
                return text[: limit * 2] + OVERSIZED_MARKER.format(size=len(text))
            return result
        request = args
        if name == COMPARE_TOOL:
            if not isinstance(result, dict) or not isinstance(result.get("request"), dict):
                raise ToolFailed("平台没有返回这次对比编译出的查询，结果无法保存和重跑")
            request = result["request"]
            result = {k: v for k, v in result.items() if k != "request"}
        call_id = ctx.tool_call_id or f"query_{len(capture.runs) + 1}"
        query_id = capture.claim(call_id)

        head = {"query_id": query_id, **({"notes": notes} if notes else {})}
        rows = result.get("data") if isinstance(result, dict) else None
        total = len(rows) if isinstance(rows, list) else None
        compact = compact_result(result, head, query_limit) if isinstance(result, dict) else None
        if compact is not None:
            view, truncated = compact
            sent: Any = view
            text = json.dumps(view, ensure_ascii=False)
        else:
            shown = {**head, **result} if isinstance(result, dict) else result
            text = shown if isinstance(shown, str) else json.dumps(shown, ensure_ascii=False)
            if isinstance(shown, str):
                note_line = f"notes: {'；'.join(notes)}\n" if notes else ""
                text = f"query_id: {query_id}\n{note_line}{text}"
            text, truncated = truncate_for_llm(text, limit, total)
            sent = text if truncated or isinstance(shown, str) else shown
        run = CapturedQuery(
            query_id=query_id,
            request={**request, "_environment_id": principal.environment_id},
            columns=columns_of(result) if isinstance(result, dict) else [],
            row_count=total or 0,
            truncated=truncated,
            llm_text=text,
            repaired=bool(notes),
        )
        capture.runs[query_id] = run
        capture.by_call.setdefault(call_id, []).append(run)
        return sent

    headers = {**principal.platform_headers, **VIA_ASSISTANT}
    if space_id is not None:
        headers = {**headers, "X-Shuzi-Space": space_id}
    toolset = MCPToolset(
        f"{platform_url.rstrip('/')}/api/v1/mcp",
        headers=headers,
        process_tool_call=process,
        tool_error_behavior="failed",
    )

    return toolset.prepared(_compact_definitions).filtered(
        lambda _ctx, tool_def: tool_def.name not in PLATFORM_WRITE_TOOLS
    )


METADATA_TOOLS = frozenset({"cube_list_models", "cube_get_metadata"})


def drop_empty(value: Any) -> Any:

    if isinstance(value, dict):
        out = {k: drop_empty(v) for k, v in value.items()}
        return {k: v for k, v in out.items() if v not in (None, "", {}, [])}
    if isinstance(value, list):
        return [drop_empty(v) for v in value]
    return value


_IDENTIFIER_PATTERN = re.compile(r"^\^\[A-Za-z_\]\[A-Za-z0-9_\]\*")


def _noise(key: str, value: Any) -> bool:
    return (
        (key == "title" and isinstance(value, str))
        or (key == "default" and value in (None, ""))
        or key == "discriminator"
        or (key == "pattern" and isinstance(value, str) and bool(_IDENTIFIER_PATTERN.match(value)))
        or (key == "maxLength" and isinstance(value, int) and value >= 128)
    )


def compact_schema(schema: Any) -> Any:

    if isinstance(schema, list):
        return [compact_schema(item) for item in schema]
    if not isinstance(schema, dict):
        return schema
    out = {
        key: (
            {name: compact_schema(field) for name, field in value.items()}
            if key == "properties" and isinstance(value, dict)
            else compact_schema(value)
        )
        for key, value in schema.items()
        if key == "properties" or not _noise(key, value)
    }
    options = out.get("anyOf")
    if isinstance(options, list) and len(options) == 2 and {"type": "null"} in options:
        other = next(o for o in options if o != {"type": "null"})
        if isinstance(other, dict):
            rest = {k: v for k, v in out.items() if k != "anyOf"}
            out = {**other, **rest}
    return out


async def _compact_definitions(
    ctx: RunContext[Any], definitions: list[ToolDefinition]
) -> list[ToolDefinition]:
    return [replace(d, parameters_json_schema=_compact_root(d)) for d in definitions]


def _compact_root(definition: ToolDefinition) -> dict[str, Any]:
    schema: dict[str, Any] = compact_schema(definition.parameters_json_schema)
    if definition.description:
        schema.pop("description", None)
    return schema


def compact_tools(toolset: AbstractToolset[Any]) -> AbstractToolset[Any]:

    return toolset.prepared(_compact_definitions)
