from __future__ import annotations

from typing import Literal

Risk = Literal["read", "write", "egress"]

BUILTIN_TOOLS: dict[str, Risk] = {
    "cube_list_models": "read",
    "cube_get_metadata": "read",
    "cube_query": "read",
    "cube_compare": "read",
    "table_describe": "read",
    "cube_values": "read",
    "cube_profile": "read",
    "cube_validate_query": "read",
    "cube_sql": "read",
    "cube_sql_query": "read",
    "cube_pre_aggregations": "read",
    "report_search": "read",
    "report_get": "read",
    "metric_search": "read",
    "cube_my_access": "read",
    "code_list": "read",
    "code_get": "read",
    "change_get": "read",
    "factory_status": "read",
    "code_example": "read",
    "code_validate": "read",
    "make_chart": "read",
    "write_artifact": "read",
    "edit_artifact": "read",
    "page_kit": "read",
    "ask_user": "read",
    "propose_edit": "write",
    "load_skill": "read",
    "load_memory": "read",
    "propose_memory": "write",
    "propose_component": "write",
    "office_read": "read",
    "office_propose": "write",
    "office_view": "read",
    "office_commands": "read",
    "page_status": "read",
    "load_tools": "read",
    "todo_write": "read",
    "deck_create": "read",
    "data_profile": "read",
    "data_key_check": "read",
    "source_query": "read",
}
TOOL_NAMES: frozenset[str] = frozenset(BUILTIN_TOOLS)


UiKind = Literal["read", "write", "interactive", "visible"]
INTERACTIVE_TOOLS = frozenset({"ask_user"})
VISIBLE_TOOLS = frozenset({"todo_write", "deck_create"})
TOOL_KINDS: dict[str, UiKind] = {
    name: "interactive"
    if name in INTERACTIVE_TOOLS
    else "visible"
    if name in VISIBLE_TOOLS
    else "read"
    if risk == "read"
    else "write"
    for name, risk in BUILTIN_TOOLS.items()
}


SPACE_TOOLS: frozenset[str] = frozenset(
    {
        "code_list",
        "code_get",
        "change_get",
        "factory_status",
        "code_validate",
        "propose_edit",
        "data_profile",
        "data_key_check",
        "source_query",
    }
)
