from __future__ import annotations

import json
import re
import uuid

from shuzi_assistant.capabilities import BUILTIN_TOOLS
from shuzi_assistant.component_store import Library
from shuzi_assistant.local_tools import SkillAccess, build_local_toolset
from shuzi_assistant.routes import office_mcp
from tests.test_tool_schemas import ME, _nothing, memory_with_one_note

KNOWN = set(BUILTIN_TOOLS) | {tool["name"] for tool in office_mcp.TOOLS}
PREFIXES = {name.split("_")[0] for name in KNOWN}
WORD = re.compile(r"(?<![\w.$-])([a-z]+_[a-z_]+)(?![\w-])")


def unknown_tool_names(text: str) -> set[str]:
    return {w for w in WORD.findall(text) if w.split("_")[0] in PREFIXES} - KNOWN


def test_guard_catches_a_made_up_tool_name():
    assert unknown_tool_names("照旧用 cube_meta 找成员，再 cube_query") == {"cube_meta"}


def test_local_tool_definitions_only_name_real_tools():
    toolset = build_local_toolset(
        lookup=_nothing,
        chart_versions={},
        db=None,  # type: ignore[arg-type]
        session_id=uuid.uuid4(),
        skills=SkillAccess({"demo": "正文"}),
        memory=memory_with_one_note(),
        principal=ME,
        components=Library(),
    )
    for name, tool in toolset.tools.items():
        definition = tool.tool_def
        text = (definition.description or "") + json.dumps(
            definition.parameters_json_schema, ensure_ascii=False
        )
        assert unknown_tool_names(text) == set(), name


def test_office_mcp_text_only_names_real_tools():
    texts = [office_mcp.INSTRUCTIONS, office_mcp._EDIT_INSTRUCTIONS, office_mcp.UNVERIFIED]
    texts += [json.dumps(tool, ensure_ascii=False) for tool in office_mcp.TOOLS]
    for text in texts:
        assert unknown_tool_names(text) == set(), text[:80]
