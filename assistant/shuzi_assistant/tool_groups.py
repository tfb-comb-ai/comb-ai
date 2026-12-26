from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import replace
from typing import Any

from pydantic_ai import ModelRetry
from pydantic_ai.capabilities import AbstractCapability, ValidatedToolArgs
from pydantic_ai.messages import ToolCallPart
from pydantic_ai.models import ModelRequestContext
from pydantic_ai.tools import RunContext, ToolDefinition
from pydantic_ai.toolsets import FunctionToolset

LOAD_TOOL = "load_tools"


GROUPS: dict[str, frozenset[str]] = {
    "page": frozenset({"page_kit", "page_status", "cube_validate_query"}),
    "compare": frozenset({"cube_compare"}),
    "sql": frozenset({"cube_sql", "cube_sql_query"}),
    "factory": frozenset(
        {
            "code_list",
            "code_get",
            "change_get",
            "factory_status",
            "cube_pre_aggregations",
            "data_profile",
            "data_key_check",
            "source_query",
        }
    ),
    "edit": frozenset({"propose_edit", "code_example", "code_validate"}),
    "memory": frozenset({"propose_memory"}),
    "component": frozenset({"propose_component"}),
    "deck": frozenset({"deck_create"}),
}

REQUIRES: dict[str, tuple[str, ...]] = {"edit": ("factory",), "component": ("page",)}
GROUP_OF: dict[str, str] = {tool: group for group, tools in GROUPS.items() for tool in tools}
DESCRIPTIONS: dict[str, str] = {
    "page": "write HTML pages / dashboards (page kit, component parameter tables, compile-only "
    "query validation, page run self-check)",
    "compare": "compare two periods, explain why something rose / fell (the platform computes "
    "difference, change rate, contribution; also splits a ratio into mix / rate effects and a "
    "product into its factors)",
    "sql": "see the SQL a query compiles to, query views with SQL (when the user gives or wants "
    "to check SQL)",
    "factory": "read the data factory: definitions and build / run status of datasets, "
    "workflows, semantic models; pre-aggregation status; profile a table / check a key / "
    "run a read-only SELECT on a data source for modeling",
    "edit": "propose changes to or creation of semantic models, datasets, AGENTS.md; save "
    "charts and pages as platform reports",
    "memory": "propose saving something to the user's memory when they ask you to remember it",
    "component": "turn a chart into a reusable custom page component",
    "deck": "create a new PPT presentation; numbers in tables / charts / KPI cards come from "
    "queries",
}


_KEYWORDS: dict[str, re.Pattern[str]] = {
    "page": re.compile(r"页面|看板|仪表盘|仪表板|大屏|驾驶舱|网页|html|dashboard", re.I),
    "compare": re.compile(r"为什么|涨|跌|同比|环比|比上|较上|变化|增长|下降|归因"),
    "sql": re.compile(r"sql|怎么查出来|生成的语句", re.I),
    "factory": re.compile(r"数据集|数据工厂|工作流|构建|没更新|预聚合|dataset|AGENTS\.md", re.I),
    "edit": re.compile(
        r"存成|存进|保存到平台|加到看板|新建(数据集|模型|语义模型)|改(一下)?(模型|数据集)"
    ),
    "memory": re.compile(r"记住|以后都|别忘了"),
    "component": re.compile(r"组件"),
    "deck": re.compile(r"ppt|幻灯|演示文稿|汇报材料|做个?汇报|胶片|slides?\b|deck", re.I),
}
_CONTEXT_KINDS = {
    "element": "page",
    "model": "factory",
    "semantic_model": "factory",
    "view": "factory",
    "dataset": "factory",
    "flow": "factory",
}


def normalize_groups(groups: list[str] | str) -> list[str]:

    if isinstance(groups, str):
        try:
            parsed = json.loads(groups)
        except ValueError:
            parsed = None
        if isinstance(parsed, list) and all(isinstance(g, str) for g in parsed):
            groups = parsed
        else:
            groups = groups.split(",")
    return [name for g in groups if (name := g.strip().strip("[]").strip().strip("\"'"))]


def check_groups(groups: Sequence[str], available: Iterable[str]) -> None:

    can = set(available)
    listing = "、".join(sorted(can)) or "（没有）"
    unknown = [g for g in groups if g not in GROUPS]
    if unknown or not groups:
        said = "、".join(unknown) or "（空）"
        raise ValueError(f"没有这些工具组：{said}。能装的有：{listing}")
    missing = [g for g in groups if g not in can]
    if missing:
        raise ValueError(
            f"这次对话里不能用：{'、'.join(missing)}（管理员关了、在计划模式、或对话没绑定空间）"
            f"。能装的有：{listing}"
        )


def closure(groups: Iterable[str]) -> set[str]:
    out = set(groups)
    for group in list(out):
        out.update(REQUIRES.get(group, ()))
    return out


def groups_in_parts(parts: Iterable[dict[str, Any]]) -> set[str]:

    found: set[str] = set()
    for part in parts:
        kind = str(part.get("type", ""))
        if not kind.startswith("tool-"):
            continue
        name = kind[5:]
        if name in GROUP_OF:
            found.add(GROUP_OF[name])
        elif name == LOAD_TOOL and isinstance(part.get("output"), dict):
            found.update(g for g in part["output"].get("loaded", []) if g in GROUPS)
    return found


def initial_groups(
    *,
    text: str,
    context_kinds: Sequence[str],
    history_parts: Iterable[dict[str, Any]],
    has_html: bool,
    has_copies: bool,
    page_tags: bool,
) -> set[str]:

    groups = groups_in_parts(history_parts)
    groups.update(g for kind in context_kinds if (g := _CONTEXT_KINDS.get(kind)))
    groups.update(g for g, pattern in _KEYWORDS.items() if pattern.search(text))
    if has_html or page_tags:
        groups.add("page")
    if has_copies:
        groups.update({"page", "edit"})
    return closure(groups)


class ToolLoader(AbstractCapability[None]):
    def __init__(
        self,
        available: Iterable[str],
        loaded: Iterable[str],
        notes: Callable[[str], str],
        *,
        offer: bool = True,
    ) -> None:
        self.available = set(available)

        start = closure(loaded) if offer else set(self.available)
        self.loaded = start & self.available
        self.notes = notes
        self.offer = offer and bool(self.available - self.loaded)

    def visible(self, name: str) -> bool:
        if name == LOAD_TOOL:
            return bool(self.available - self.loaded)
        group = GROUP_OF.get(name)
        return group is None or group in self.loaded

    def load(self, groups: Iterable[str]) -> list[str]:
        new = sorted((closure(groups) & self.available) - self.loaded)
        self.loaded.update(new)
        return new

    def get_toolset(self) -> FunctionToolset | None:
        if not self.offer:
            return None
        toolset: FunctionToolset = FunctionToolset()
        listing = "; ".join(f"{g}: {DESCRIPTIONS[g]}" for g in sorted(self.available - self.loaded))

        async def load_tools(groups: list[str] | str) -> dict[str, Any]:
            groups = normalize_groups(groups)
            try:
                check_groups(groups, self.available)
            except ValueError as exc:
                raise ModelRetry(str(exc)) from exc
            new = self.load(groups)
            return {
                "loaded": sorted(set(groups) | set(new)),
                "notes": "\n\n".join(text for g in new if (text := self.notes(g))),
            }

        toolset.add_function(
            load_tools,
            name=LOAD_TOOL,
            description=(
                "Load tool groups: their tools are callable from your next step, and the result "
                "carries each group's usage notes (follow them). `groups`: group names. Loadable "
                f"now: {listing}. Tools you can already call need no loading."
            ),
        )
        return toolset

    async def before_model_request(
        self, ctx: RunContext[None], request_context: ModelRequestContext
    ) -> ModelRequestContext:
        params = request_context.model_request_parameters
        tools = [t for t in params.function_tools if self.visible(t.name)]
        if len(tools) == len(params.function_tools):
            return request_context
        params = replace(params, function_tools=tools)
        return replace(request_context, model_request_parameters=params)

    async def after_tool_execute(
        self,
        ctx: RunContext[None],
        *,
        call: ToolCallPart,
        tool_def: ToolDefinition,
        args: ValidatedToolArgs,
        result: Any,
    ) -> Any:

        if (group := GROUP_OF.get(call.tool_name)) and group not in self.loaded:
            self.load([group])

        if (
            call.tool_name == "write_artifact"
            and isinstance(args, dict)
            and args.get("kind") == "html"
        ):
            self.load(["page"])
        return result
