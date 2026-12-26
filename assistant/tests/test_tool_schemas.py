from __future__ import annotations

import json
import re
import uuid

from pydantic_ai.models import ModelRequestParameters

from shuzi_assistant.agent import make_model
from shuzi_assistant.auth import Principal
from shuzi_assistant.local_tools import SkillAccess, build_local_toolset
from shuzi_assistant.memory_context import MemoryContext
from shuzi_assistant.models import MemoryRow, MemoryVersionRow

NAME = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
MAX_TOOL_CHARS = 12_000
ME = Principal("default", "u1", "viewer", "张三", "tok")


def memory_with_one_note() -> MemoryContext:
    row = MemoryRow(id=uuid.uuid4(), title="口径", description="", enabled=True, bindings=[])
    note = (row, MemoryVersionRow(memory_id=row.id, version=1, body="正文"))
    return MemoryContext(None, [note], space_id=None, budget=6400, seen=set())


async def _nothing(_query_id):
    return None


def local_tool_definitions() -> list:
    toolset = build_local_toolset(
        lookup=_nothing,
        chart_versions={},
        db=None,  # type: ignore[arg-type]
        session_id=uuid.uuid4(),
        skills=SkillAccess({"demo": "正文"}),
        memory=memory_with_one_note(),
        principal=ME,
    )
    return [tool.tool_def for tool in toolset.tools.values()]


def test_every_local_tool_definition_is_provider_safe():
    model = make_model("http://platform", ME)
    definitions = local_tool_definitions()
    assert definitions

    prepared = model.customize_request_parameters(
        ModelRequestParameters(function_tools=definitions)
    )
    for definition in prepared.function_tools:
        sent = model._map_tool_definition(definition, {})  # type: ignore[attr-defined]
        function = sent["function"]
        assert NAME.match(function["name"]), function["name"]
        assert function.get("description", "").strip(), function["name"]
        assert function["parameters"]["type"] == "object", function["name"]
        assert "strict" not in function, function["name"]
        assert len(json.dumps(sent, ensure_ascii=False)) <= MAX_TOOL_CHARS, function["name"]


def _empty_only_objects(node, path="") -> list[str]:

    found: list[str] = []
    if isinstance(node, dict):
        if (
            node.get("type") == "object"
            and not node.get("properties")
            and not node.get("patternProperties")
            and node.get("additionalProperties") is False
        ):
            found.append(path or "/")
        for key, value in node.items():
            found += _empty_only_objects(value, f"{path}/{key}")
    elif isinstance(node, list):
        for i, value in enumerate(node):
            found += _empty_only_objects(value, f"{path}/{i}")
    return found


def every_local_tool_definition() -> list:

    from shuzi_assistant.component_store import Library
    from shuzi_assistant.config import Settings
    from shuzi_assistant.deck_tools import DeckAccess, DeckRunner
    from shuzi_assistant.page_status import StatusBoard
    from shuzi_assistant.tool_groups import GROUPS, ToolLoader

    toolset = build_local_toolset(
        lookup=_nothing,
        chart_versions={},
        db=None,  # type: ignore[arg-type]
        session_id=uuid.uuid4(),
        skills=SkillAccess({"demo": "正文"}),
        memory=memory_with_one_note(),
        principal=ME,
        components=Library(),
        page_board=StatusBoard(),
        deck=DeckAccess(ME, DeckRunner(Settings())),
    )
    loader = ToolLoader(GROUPS, [], lambda _group: "").get_toolset()
    assert loader is not None
    tools = [*toolset.tools.values(), *loader.tools.values()]
    return [tool.tool_def for tool in tools]


def test_no_local_tool_parameter_becomes_an_empty_only_object():

    model = make_model("http://platform", ME)
    definitions = every_local_tool_definition()
    assert {"load_tools", "page_status", "deck_create", "propose_component"} <= {
        d.name for d in definitions
    }
    prepared = model.customize_request_parameters(
        ModelRequestParameters(function_tools=definitions)
    )
    bad = {
        d.name: hits
        for d in prepared.function_tools
        if (hits := _empty_only_objects(d.parameters_json_schema))
    }
    assert not bad, f"这些参数会被改写成“只能是空对象”，要写 additionalProperties: true：{bad}"


def test_empty_only_object_detector_catches_a_bare_object():
    assert _empty_only_objects({"type": "object", "properties": {}, "additionalProperties": False})
    assert not _empty_only_objects({"type": "object", "additionalProperties": True})
