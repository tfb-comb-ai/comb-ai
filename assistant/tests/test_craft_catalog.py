from __future__ import annotations

import json
from collections import Counter

import pytest

from shuzi_assistant import craft_catalog as cc


def _ids(fmt: str, search: str) -> list[str]:
    return [line.split(" ")[0] for line in cc.commands(fmt, search).get("commands", [])]


@pytest.mark.parametrize(
    ("fmt", "search", "expected"),
    [
        ("docx", "加粗", "format.bold"),
        ("xlsx", "合并单元格", "home.mergeCells"),
        ("xlsx", "合并 单元格", "home.mergeCells"),
        ("xlsx", "条件格式", "home.conditionalFormat"),
        ("xlsx", "排序", "data.sort"),
        ("xlsx", "透视表", "insert.pivotTable"),
        ("xlsx", "批注", "review.newComment"),
        ("docx", "目录", "references.toc"),
        ("docx", "页眉", "insert.header"),
        ("pptx", "幻灯片 版式", "slide.layout"),
        ("pptx", "动画", "animation.add"),
        ("xlsx", "插入chart", "insert.chart"),
    ],
)
def test_chinese_queries_find_commands(fmt, search, expected):
    found = _ids(fmt, search)
    assert expected in found, (search, found)


def test_tokenizer_splits_on_spaces_and_script_boundaries():
    terms, unknown = cc.search_terms("插入chart 魔法 sort")
    assert terms == [("insert",), ("chart",), ("sort",)]
    assert unknown == ["魔法"]
    assert cc.search_terms("合并单元格")[0] == [("merge",), ("cell", "range")]


def test_no_match_says_what_was_tried_and_suggests_three_groups():
    out = cc.commands("xlsx", "冻结 动画")
    assert out["commands"] == [] and len(out["suggest"]) == 3
    assert (
        "freeze" in out["note"] and "animation" in out["note"] and out["suggest"][0] in out["note"]
    )
    assert "view" in out["suggest"]
    unknown = cc.commands("docx", "魔法")
    assert "魔法" in unknown["note"] and len(unknown["suggest"]) == 3


def test_every_chinese_term_maps_to_real_commands():
    terms = cc.zh_terms()
    assert 80 <= len(terms) <= 160
    every = [c for app in cc.catalog().values() for c in app.usable()]

    dead = {zh: words for zh, words in terms.items() if not any(cc._score(c, words) for c in every)}
    assert not dead


def test_english_search_is_unchanged():
    assert "data.sort" in _ids("xlsx", "sort")
    assert "terms" not in cc.commands("xlsx", "sort")


def test_param_schemas_are_listed_within_the_size_limit():
    for fmt in ("xlsx", "docx", "pptx"):
        for search in ("a", "e", "text", "格式"):
            out = cc.commands(fmt, search, schemas=True)
            assert len(json.dumps(out, ensure_ascii=False)) <= cc.COMMANDS_LIMIT
            assert set(out["params_schema"]) == {line.split(" ")[0] for line in out["commands"]}


def test_schema_reads_types_only_when_unambiguous():
    schema = cc._schema_of
    s = schema('{"text": string, "raw"?: bool, "count"?: number, "items"?: string[]}')
    assert s["properties"] == {
        "text": {"type": "string"},
        "raw": {"type": "boolean"},
        "count": {"type": "number"},
        "items": {"type": "array", "items": {"type": "string"}},
    }
    assert s["additionalProperties"] is False
    assert schema("{order: asc|desc|none}")["properties"]["order"] == {
        "enum": ["asc", "desc", "none"]
    }
    assert schema('{"dir": "horz|vert|vert270"}')["properties"]["dir"] == {
        "enum": ["horz", "vert", "vert270"]
    }

    assert schema('{"language"?: "en-US|pt-BR"}')["properties"]["language"] == {
        "type": "string",
        "examples": ["en-US", "pt-BR"],
    }

    loose = schema('{"value": "top|center|bottom"} (also both|justified)')["properties"]["value"]
    assert "enum" not in loose and loose["type"] == "string"
    assert schema("{ppi?: 330|220|150}")["properties"]["ppi"] == {"enum": [330, 220, 150]}
    assert schema('{"color": "RRGGBB" | null}')["properties"]["color"] == {
        "type": ["string", "null"]
    }

    for text in ("{sheet: index | name}", "{size?: pt}", "{x?: -90..90}", "{effect: fade|fly|…}"):
        assert next(iter(schema(text)["properties"].values())) == {}, text

    assert schema("{}") == {"type": "object", "properties": {}, "additionalProperties": False}
    assert schema("") == {"type": "object", "properties": {}}


def test_validate_checks_types_with_the_same_schema():
    with pytest.raises(cc.CraftProposalError) as caught:
        cc.validate("docx", [{"command": "text.insert", "params": {"text": 5}}])
    error = caught.value
    assert error.code == "INVALID_PARAMS" and error.path == "params.text" and error.index == 1
    assert "params.text" in str(error) and "string" in str(error)
    with pytest.raises(cc.CraftProposalError, match="params.raw"):
        cc.validate("docx", [{"command": "text.insert", "params": {"text": "x", "raw": "yes"}}])

    ok, notes = cc.validate("xlsx", [{"command": "data.group", "params": {"by": "diagonal"}}])
    assert ok and any("params.by" in n and "不在清单写的取值里" in n for n in notes)
    ok, _ = cc.validate("docx", [{"command": "text.insert", "params": {"text": "x", "raw": True}}])
    assert ok


def test_validate_never_refuses_keys_the_old_reader_accepted():

    for fmt, app in cc.catalog().items():
        for command in app.usable():
            schema = command.schema()
            for key in command.keys():  # noqa: SIM118  Command
                assert cc._known_key(schema, key), (fmt, command.id, key)


def test_schema_coverage_does_not_regress():

    got = {fmt: Counter(cc.coverage(c) for c in app.usable()) for fmt, app in cc.catalog().items()}
    assert got["xlsx"]["full"] + got["xlsx"]["partial"] >= 130
    assert got["docx"]["full"] + got["docx"]["partial"] >= 270
    assert got["pptx"]["full"] + got["pptx"]["partial"] >= 110


def test_values_the_catalogue_documents_are_never_refused():

    ok, notes = cc.validate(
        "docx", [{"command": "layout.verticalAlign", "params": {"value": "both"}}]
    )
    assert ok and not notes
    ok, notes = cc.validate(
        "docx", [{"command": "insert.dateTime", "params": {"language": "zh-CN"}}]
    )
    assert ok and not notes
    with pytest.raises(cc.CraftProposalError) as caught:
        cc.validate("docx", [{"command": "text.newParagraph", "params": {"text": "x"}}])
    said = str(caught.value)
    assert "不带参数" in said and "text.insert" in said and caught.value.path == "params.text"


def _old_refuses(fmt: str, command: str, params: dict) -> bool:

    app = cc.catalog()[fmt]
    if not app.allowed(command) or any(isinstance(params.get(k), str) for k in cc._FILE_KEYS):
        return True
    known = app.commands[command].keys()
    return bool(known) and any(k not in known for k in params)


def test_old_and_new_validators_agree_on_every_documented_example():

    import re
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent
    pattern = re.compile(r'\{\s*"command"\s*:\s*"([\w.]+)"\s*,\s*"params"\s*:\s*')
    decoder = json.JSONDecoder()
    sources = [(f, [{"gridcraft": "xlsx", "wordcraft": "docx", "deckcraft": "pptx"}[f.parent.name]])
               for f in (root / "craft" / "skills").glob("*/SKILL.md")
               if f.parent.name in ("gridcraft", "wordcraft", "deckcraft")]  # fmt: skip
    sources.append((root / "evals" / "tool_failures.yaml", ["xlsx", "docx", "pptx"]))
    checked, stricter = 0, []
    for f, formats in sources:
        text = f.read_text()
        for m in pattern.finditer(text):
            try:
                params, _ = decoder.raw_decode(text, m.end())
            except ValueError:
                continue
            for fmt in formats:
                if not isinstance(params, dict) or m.group(1) not in cc.catalog()[fmt].commands:
                    continue
                checked += 1
                try:
                    cc.validate(fmt, [{"command": m.group(1), "params": params}])
                except cc.CraftProposalError as error:
                    if not _old_refuses(fmt, m.group(1), params) and "不带参数" not in str(error):
                        stricter.append((fmt, m.group(1), params, str(error)))
    assert checked >= 30 and not stricter, stricter


@pytest.mark.parametrize(
    ("fmt", "command", "params", "absent"),
    [
        ("docx", "para.tabs", {"tabs", "set", "clear", "clearAll", "default"}, {"pos", "leader"}),
        ("docx", "para.borders", {"kind", "width", "color", "style", "sides"}, {"top", "between"}),
        ("docx", "select.column", {"anchor", "focus", "from", "to", "story", "on"}, {"page"}),
        ("docx", "table.newStyle", {"name", "basedOn", "apply"}, {"fill", "edges"}),
        ("docx", "table.modifyStyle", {"style", "name", "basedOn"}, {"fill", "edges"}),
        ("docx", "table.moveDrag", {"page", "x", "y", "toX", "toY", "reach"}, set()),
        ("docx", "arrange.moveWithText", {"value"}, set()),
        ("pptx", "shape.fill", {"color", "gradient", "pattern", "ids"}, {"stops", "preset"}),
        ("pptx", "animation.set", {"effect", "class", "path", "ids"}, set()),
    ],
)
def test_nested_type_definitions_are_not_flattened(fmt, command, params, absent):

    props = cc.catalog()[fmt].commands[command].schema()["properties"]
    assert params <= set(props), (command, sorted(props))
    assert not absent & set(props), (command, sorted(props))


def test_named_types_become_nested_schemas():
    tabs = cc.catalog()["docx"].commands["para.tabs"].schema()["properties"]["tabs"]
    assert tabs["type"] == "array"
    assert set(tabs["items"]["properties"]) == {"pos", "align", "leader"}
    sides = cc.catalog()["docx"].commands["para.borders"].schema()["properties"]["sides"]
    assert sides["type"] == "object" and "between" in sides["properties"]


GOLDEN = [
    ("xlsx", "加粗", "home.bold"),
    ("xlsx", "合并单元格", "home.mergeCells"),
    ("xlsx", "条件格式", "home.conditionalFormat"),
    ("xlsx", "排序", "data.sort"),
    ("xlsx", "筛选", "data.filter"),
    ("xlsx", "透视表", "insert.pivotTable"),
    ("xlsx", "冻结", "view.freezePanes"),
    ("xlsx", "插入图表", "insert.chart"),
    ("xlsx", "折线图", "insert.chart"),
    ("xlsx", "列宽", "home.columnWidth"),
    ("xlsx", "行高", "home.rowHeight"),
    ("xlsx", "批注", "review.newComment"),
    ("xlsx", "字体颜色", "home.fontColor"),
    ("xlsx", "边框", "home.borders"),
    ("xlsx", "数据验证", "data.validation"),
    ("xlsx", "求和", "formulas.autoSum"),
    ("xlsx", "插入列", "home.insertColumns"),
    ("xlsx", "删除行", "home.deleteRows"),
    ("docx", "加粗", "format.bold"),
    ("docx", "目录", "references.toc"),
    ("docx", "页脚", "insert.footer"),
    ("docx", "行距", "para.lineSpacing"),
    ("docx", "项目符号", "para.bullets"),
    ("docx", "修订", "review.trackChanges"),
    ("docx", "脚注", "references.footnote"),
    ("docx", "分页", "text.pageBreak"),
    ("docx", "水印", "design.watermark"),
    ("pptx", "新建幻灯片", "slide.new"),
    ("pptx", "版式", "slide.layout"),
    ("pptx", "切换", "transition.set"),
    ("pptx", "备注", "slide.notes"),
    ("pptx", "文本框", "insert.textBox"),
    ("pptx", "置于底层", "arrange.sendToBack"),
]


def test_chinese_search_golden_top3():
    misses = [(f, q, want, _ids(f, q)[:3]) for f, q, want in GOLDEN if want not in _ids(f, q)[:3]]
    assert not misses, misses


def test_word_boundaries_beat_substrings():
    assert "home.fontColor" not in _ids("xlsx", "列")[:5]
    assert _ids("docx", "下划线")[0] == "format.underline"
    assert "picture.removeBackground" not in _ids("pptx", "置于底层")[:1]


def test_nothing_recognised_suggests_the_most_used_groups():
    assert cc.commands("xlsx", "魔法")["suggest"] == list(cc.POPULAR["xlsx"][:3])
    assert cc.commands("pptx", "魔法")["suggest"] == list(cc.POPULAR["pptx"][:3])
