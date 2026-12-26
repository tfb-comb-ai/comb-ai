from __future__ import annotations

from apps.api.routers.mcp import TOOL_SCOPES, all_tools
from contracts.mcp_oauth import (
    READ_GROUPS,
    SCOPE_GROUPS,
    SCOPE_READ,
    SCOPE_SOURCE,
    SCOPE_WRITE,
    SCOPES,
)
from modules.codebase import mcp_write
from modules.governance.mcp_oauth import clamp_scopes, compact_scopes, covers, expand_scopes


def test_every_tool_belongs_to_exactly_one_group() -> None:
    names = [spec["name"] for spec in all_tools()]
    assert len(names) == len(set(names))
    missing = sorted(set(names) - set(TOOL_SCOPES))
    assert not missing, f"这些工具没登记作用域分组（routers/mcp.py 的 TOOL_SCOPES）：{missing}"
    stale = sorted(set(TOOL_SCOPES) - set(names))
    assert not stale, f"TOOL_SCOPES 里登记了不存在的工具：{stale}"

    assert set(TOOL_SCOPES.values()) == {*READ_GROUPS, SCOPE_SOURCE, SCOPE_WRITE}
    for name in mcp_write.NAMES:
        assert TOOL_SCOPES[name] == SCOPE_WRITE, name


def test_umbrella_and_groups_round_trip() -> None:
    assert SCOPES[0] == SCOPE_READ and set(SCOPES) == {SCOPE_READ, *SCOPE_GROUPS}
    assert expand_scopes(["mcp:read"]) == set(READ_GROUPS)
    assert compact_scopes(READ_GROUPS) == ["mcp:read"]
    assert compact_scopes(["mcp:write", "mcp:sql", "mcp:query"]) == [
        "mcp:query",
        "mcp:sql",
        "mcp:write",
    ]
    assert compact_scopes(["mcp:read", "mcp:propose"]) == ["mcp:read", "mcp:propose"]
    assert expand_scopes(["bogus"]) == set()
    assert covers(["mcp:read"], "mcp:factory") and not covers(["mcp:read"], "mcp:write")
    assert clamp_scopes(["mcp:read", "mcp:write"], None) == ["mcp:read", "mcp:write"]
    assert clamp_scopes(["mcp:read", "mcp:write"], ["mcp:query", "mcp:write"]) == [
        "mcp:query",
        "mcp:write",
    ]
    assert clamp_scopes(["mcp:sql"], ["mcp:query"]) == []
