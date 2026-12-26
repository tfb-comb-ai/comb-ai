from __future__ import annotations

import json
import re

from apps.api import mcp_source
from apps.api.routers.mcp import ASSISTANT_HIDDEN, GOVERNANCE_TOOLS
from modules.codebase import profiling
from modules.cube_gateway.mcp import TOOLS as CUBE_TOOLS
from modules.cube_gateway.mcp import slim

NAME = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
MAX_TOOL_CHARS = 12_000


NOT_FOR_ASSISTANT = {
    "code_save",
    "code_apply",
    "code_apply_check",
    "code_apply_status",
    *ASSISTANT_HIDDEN,
}


def platform_tools() -> list[dict]:
    return [*CUBE_TOOLS, *(tool.spec for tool in GOVERNANCE_TOOLS.values())]


def test_every_platform_tool_definition_is_provider_safe():
    tools = platform_tools()
    assert len({t["name"] for t in tools}) == len(tools), "工具重名"
    for tool in tools:
        name = tool["name"]
        assert NAME.match(name), name
        assert tool.get("description", "").strip(), name
        assert tool["inputSchema"]["type"] == "object", name
        assert "strict" not in json.dumps(tool), name

        assert len(json.dumps(slim(tool), ensure_ascii=False)) <= MAX_TOOL_CHARS, name


def test_every_platform_tool_has_a_ui_kind_in_the_assistant():

    from pathlib import Path

    kinds_file = Path(__file__).resolve().parents[2] / "frontend/lib/assistant/tool-kinds.json"
    kinds = json.loads(kinds_file.read_text(encoding="utf-8"))
    skipped = set(NOT_FOR_ASSISTANT)

    assistant = kinds_file.parents[3] / "assistant/shuzi_assistant/platform.py"
    if mcp_source.ASSISTANT_TOOLS_HEADER not in assistant.read_text("utf-8").lower():
        skipped.add(mcp_source.NAME)
    missing = sorted(
        t["name"] for t in platform_tools() if t["name"] not in kinds and t["name"] not in skipped
    )
    assert not missing, f"平台工具没在助手 capabilities.BUILTIN_TOOLS 里登记：{missing}"


def test_external_skills_only_name_real_platform_tools():

    from pathlib import Path

    names = {t["name"] for t in platform_tools()}
    root = Path(__file__).resolve().parents[1] / "agent_skills"
    skills = sorted(root.glob("*/SKILL.md"))
    assert skills

    edits = (root.parents[1] / "assistant/shuzi_assistant/mcp_edits.py").read_text("utf-8")
    proposals = set(re.findall(r'"(propose_[a-z_]+_edit)"', edits))
    assert proposals == {"propose_model_edit", "propose_report_edit"}
    for skill in skills:
        text = skill.read_text("utf-8")
        named = set(re.findall(r"`((?:cube|metric|report|code)_[a-z_]+)", text))
        assert named, skill
        assert named <= names, f"{skill.parent.name} 点了平台没有的工具：{sorted(named - names)}"
        asked = set(re.findall(r"`(propose_[a-z_]+)`", text))
        assert asked <= proposals, (
            f"{skill.parent.name} 点了助手 MCP 没有的工具：{asked - proposals}"
        )

    for name, needed in {
        "shuzi-edit-model": {"code_save", "code_apply_check", "code_apply", "code_apply_status"},
        "shuzi-edit-report": {"code_save", "code_apply"},
    }.items():
        text = (root / name / "SKILL.md").read_text("utf-8")
        assert needed <= set(re.findall(r"`((?:code)_[a-z_]+)", text)), name
        assert "propose_" in text and "approve_url" in text, name


def test_tool_text_only_names_real_platform_tools():

    import ast
    from pathlib import Path

    names = {t["name"] for t in platform_tools()}
    prefixes = {name.split("_")[0] for name in names}
    fields = {"report_id", "space_id", "table_id", "data_as_of"}
    word = re.compile(r"(?<![\w.$/-])([a-z]+_[a-z_]+)(?![\w(/-])")
    backend = Path(__file__).resolve().parents[1]
    files = [backend / "apps/api/routers/mcp.py"] + [
        p for p in (backend / "modules").rglob("*.py") if '"inputSchema"' in p.read_text("utf-8")
    ]
    assert backend / "modules/governance/metric_search.py" in files
    for file in files:
        tree = ast.parse(file.read_text("utf-8"))
        docstrings = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Expr)}
        for node in ast.walk(tree):
            if id(node) in docstrings or not isinstance(node, ast.Constant):
                continue
            if not isinstance(node.value, str) or re.fullmatch(r"[a-z_]+", node.value):
                continue
            named = {w for w in word.findall(node.value) if w.split("_")[0] in prefixes}
            unknown = named - names - fields
            assert not unknown, f"{file.name} 第 {node.lineno} 行点了平台没有的工具：{unknown}"


SUBMAPS = ("properties", "$defs", "definitions", "patternProperties", "dependentSchemas")
SUBONE = ("items", "additionalProperties", "not", "contains", "propertyNames", "if", "then", "else")
SUBLIST = ("anyOf", "oneOf", "allOf", "prefixItems")


def _children(node: dict):
    for key, value in node.items():
        if key in SUBMAPS and isinstance(value, dict):
            yield from value.values()
        elif key in SUBONE and isinstance(value, dict):
            yield value
        elif key in SUBLIST and isinstance(value, list):
            yield from value


def _rebuild(node, leaf):

    if not isinstance(node, dict):
        return node
    node = leaf(node)
    out = {}
    for key, value in node.items():
        if key in SUBMAPS and isinstance(value, dict):
            out[key] = {k: _rebuild(v, leaf) for k, v in value.items()}
        elif key in SUBONE and isinstance(value, dict):
            out[key] = _rebuild(value, leaf)
        elif key in SUBLIST and isinstance(value, list):
            out[key] = [_rebuild(v, leaf) for v in value]
        else:
            out[key] = value
    return out


def _no_annotations(schema: dict) -> dict:
    def leaf(node):
        return {
            k: v
            for k, v in node.items()
            if not (k == "title" and isinstance(v, str)) and not (k == "default" and v is None)
        }

    return _rebuild(schema, leaf)


def _walk(node):
    if isinstance(node, dict):
        yield node
        for child in _children(node):
            yield from _walk(child)


def test_slimmed_mcp_schemas_validate_exactly_like_the_contracts():
    from apps.api.routers.mcp import all_tools
    from modules.cube_gateway.mcp import for_assistant

    slimmed = {t["name"]: t for t in all_tools()}
    for raw in platform_tools():
        name, before = raw["name"], raw["inputSchema"]
        after = slimmed[name]["inputSchema"]
        defs = after.get("$defs", {})

        for node in _walk(after):
            if "$ref" in node:
                assert node["$ref"].startswith("#/$defs/"), (name, node)
                assert node["$ref"].removeprefix("#/$defs/") in defs, (name, node)

            assert not isinstance(node.get("title"), str), (name, node)
            assert not ("default" in node and node["default"] is None), (name, node)

        added = set(defs) - set(before.get("$defs", {}))
        assert set(before.get("$defs", {})) <= set(defs), name
        for key in added:
            assert defs[key]["type"] == "string" and "$ref" not in json.dumps(defs[key]), name

        def expand(node, added=added, defs=defs):
            ref = node.get("$ref", "").removeprefix("#/$defs/")
            return defs[ref] if ref in added and len(node) == 1 else node

        restored = _rebuild({k: v for k, v in after.items()}, expand)
        if added:
            restored["$defs"] = {k: v for k, v in restored["$defs"].items() if k not in added}
            if not restored["$defs"] and "$defs" not in before:
                del restored["$defs"]
        assert restored == _no_annotations(before), name

    own = for_assistant(slimmed["cube_query"])["inputSchema"]["$defs"]["CubeLoadQuery"]
    assert "responseFormat" not in own["properties"] and "compareShape" not in own["properties"]
    assert (
        "responseFormat"
        in slimmed["cube_query"]["inputSchema"]["$defs"]["CubeLoadQuery"]["properties"]
    )


def test_slimmed_mcp_tool_list_stays_small():

    from apps.api.routers.mcp import all_tools

    sizes = {t["name"]: len(json.dumps(t, ensure_ascii=False)) for t in all_tools()}
    raw = sum(len(json.dumps(t, ensure_ascii=False)) for t in platform_tools())
    for name in ("cube_query", "cube_sql", "cube_validate_query"):
        assert sizes[name] <= 11000, (name, sizes[name])
    assert sum(sizes.values()) <= raw * 0.85, (sum(sizes.values()), raw)


def test_overlay_and_post_fields_explain_themselves():

    from contracts.query import NativeQueryRequest

    defs = NativeQueryRequest.model_json_schema()["$defs"]
    assert "width" in defs["OverlayBin"]["properties"]["kind"]["description"]
    assert (
        "percent_change_from_previous"
        in defs["OverlayCalculation"]["properties"]["kind"]["description"]
    )
    assert "base" in defs["OverlayMeasure"]["properties"]["source"]["description"]
    root = NativeQueryRequest.model_json_schema()["properties"]
    assert "x_" in root["overlay"]["description"] and root["post"]["description"]


CJK = re.compile(r"[　-〿㐀-鿿＀-￯]")


def _descriptions(node):
    if isinstance(node, dict):
        for key, value in node.items():
            if key == "description" and isinstance(value, str):
                yield value
            else:
                yield from _descriptions(value)
    elif isinstance(node, list):
        for value in node:
            yield from _descriptions(value)


def _model_facing_texts() -> list[tuple[str, str]]:

    from apps.api.routers.mcp import TOOL_SCOPES, all_tools, client_instructions
    from modules.cube_gateway.mcp import for_assistant, for_clients

    out = [("instructions", client_instructions())]
    for tool in all_tools():
        for spec in (tool, for_clients(tool, set(TOOL_SCOPES)), for_assistant(tool)):
            out.append((tool["name"], str(spec.get("description", ""))))
            out += [(tool["name"], text) for text in _descriptions(spec["inputSchema"])]
    return out


def test_tool_descriptions_are_english():

    from modules.codebase.mcp_tools import MASK

    for name, text in _model_facing_texts():
        found = CJK.findall(text.replace(MASK, ""))
        assert not found, f"{name} 的说明里有中文：{''.join(found)[:40]} —— {text[:80]}"


def test_tool_descriptions_avoid_glossary_banned_words():

    from pathlib import Path

    doc = Path(__file__).resolve().parents[2] / "docs/AI工具说明用词表.md"
    rows = [line for line in doc.read_text("utf-8").splitlines() if line.startswith("| ")]
    header = [c.strip() for c in rows[0].strip("|").split("|")]
    column = header.index("不要用")
    banned = {
        word
        for row in rows[1:]
        for word in re.findall(r"`([^`]+)`", row.strip("|").split("|")[column])
    }
    assert {"workspace", "table asset", "caliber"} <= banned
    for name, text in _model_facing_texts():
        hits = [w for w in banned if re.search(rf"\b{re.escape(w)}\b", text, re.I)]
        assert not hits, f"{name} 的说明用了用词表里不要用的词：{hits}"


def test_external_clients_get_a_lean_tool_list():

    from apps.api.routers.mcp import TOOL_SCOPES, all_tools
    from modules.cube_gateway.mcp import SAME_AS_QUERY, for_assistant, for_clients
    from modules.cube_gateway.query_guide import COMPARE_METHOD, full

    tools = {t["name"]: t for t in all_tools()}
    everything = set(TOOL_SCOPES)
    for name in SAME_AS_QUERY:
        lean = for_clients(tools[name], everything)
        full_schema = tools[name]["inputSchema"]
        assert lean["inputSchema"]["required"] == full_schema["required"]
        assert lean["inputSchema"]["additionalProperties"] is True
        assert len(json.dumps(lean, ensure_ascii=False)) < 1500, name

        assert for_clients(tools[name], everything - {"cube_query"}) == tools[name]
        assert "CubeLoadQuery" in for_assistant(tools[name])["inputSchema"]["$defs"]
    compare = tools["cube_compare"]
    assert COMPARE_METHOD in for_assistant(compare)["description"]
    assert COMPARE_METHOD not in for_clients(compare, everything)["description"]
    assert COMPARE_METHOD in full()
    total = sum(
        len(json.dumps(for_clients(t, everything), ensure_ascii=False))
        for t in tools.values()
        if t["name"] not in profiling.NAMES
    )

    assert total <= 45_500, total


def _empty_only_objects(node, path="") -> list[str]:

    found: list[str] = []
    if isinstance(node, dict):
        if (
            node.get("type") == "object"
            and not node.get("properties")
            and not node.get("patternProperties")
            and node.get("additionalProperties") in (None, False)
        ):
            found.append(path or "/")
        for key, value in node.items():
            found += _empty_only_objects(value, f"{path}/{key}")
    elif isinstance(node, list):
        for i, value in enumerate(node):
            found += _empty_only_objects(value, f"{path}/{i}")
    return found


def test_no_tool_parameter_becomes_an_empty_only_object():
    bad = {
        tool["name"]: hits
        for tool in platform_tools()
        if (hits := _empty_only_objects(slim(tool)["inputSchema"]))
    }
    assert not bad, f"这些对象参数会被改写成“只能是空对象”，要写 additionalProperties: true：{bad}"
