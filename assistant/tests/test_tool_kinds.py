from __future__ import annotations

import uuid

from shuzi_assistant.agent import CONTINUE_TOOL, END_TURN_TOOLS
from shuzi_assistant.capabilities import TOOL_KINDS
from shuzi_assistant.component_store import Library
from shuzi_assistant.local_tools import SkillAccess, build_local_toolset
from tests.test_tool_schemas import ME, _nothing, memory_with_one_note


def test_every_local_tool_has_a_ui_kind():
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
    names = set(toolset.tools)
    assert {"office_view", "propose_component", "load_skill"} <= names
    assert names - TOOL_KINDS.keys() - {CONTINUE_TOOL} == set()


def test_tools_that_end_the_turn_for_the_user_stay_outside_the_fold():

    assert all(TOOL_KINDS[name] in ("write", "interactive") for name in END_TURN_TOOLS)
