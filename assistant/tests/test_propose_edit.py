from __future__ import annotations

import copy
import json

import pytest

from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, payload, post, stored
from tests.test_chat import new_session as _new_session
from tests.test_make_chart import retries


def new_session(*args, **kwargs):

    return _new_session(*args, space_id="space-1", **kwargs)


pytestmark = pytest.mark.integration

BASE = {"orders.yaml": "a" * 40, "tables/orders.yaml": "b" * 64}
SQL_EDIT = {
    "op": "replace_text",
    "path": "/tables/0/source/sql",
    "old": "select 1",
    "new": "select 2",
}
MASK = "[已隐藏：疑似密钥]"


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def edit(**args) -> dict:
    return {"kind": "dataset", "code": "sales", "base": dict(BASE), "ops": [SQL_EDIT]} | args


def propose(*edits: dict, summary: str = "把订单表改成取 2") -> tuple:
    return ("tool", "propose_edit", {"summary": summary, "edits": list(edits) or [edit()]})


def parts(session_id) -> list[dict]:
    messages, _, _ = stored(session_id)
    return [p for m in messages for p in m.parts if p["type"] == "tool-propose_edit"]


def test_a_valid_proposal_is_stored_as_a_tool_part_and_returns_proposed(mcp):
    sid = new_session()
    script = Script(propose(edit(), edit(kind="model", code="finance")), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "把订单表改成取 2，改一下数据集"))
    [part] = parts(sid)
    assert part["state"] == "output-available" and part["output"] == {"proposed": True}
    assert [(e["kind"], e["code"]) for e in part["input"]["edits"]] == [
        ("dataset", "sales"),
        ("model", "finance"),
    ]
    assert part["input"]["edits"][0]["ops"] == [SQL_EDIT]
    assert "propose_edit" in script.tool_names[0]


def test_the_turn_ends_right_after_a_proposal_even_if_the_model_keeps_going(mcp):

    sid = new_session()
    script = Script(propose(), propose(summary="又来一次"), ("text", "已经帮你改好了。"))
    with build_app(script, mcp) as client:
        response = post(client, payload(sid, "改一下"))
    assert response.status_code == 200
    assert script.calls == 1, "propose_edit 之后不该再调用大模型"
    [part] = parts(sid)
    assert part["input"]["summary"] == "把订单表改成取 2"
    messages, session, _ = stored(sid)
    assert [m.status for m in messages if m.role == "assistant"] == ["complete"]
    assert "已经帮你改好了" not in "".join(p.get("text", "") for m in messages for p in m.parts)
    assert session.busy_until is None


def test_a_rejected_proposal_does_not_end_the_turn(mcp):

    sid = new_session()
    script = Script(propose(edit(base={})), propose(), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改一下"))
    assert script.calls == 2
    assert [p["state"] for p in parts(sid) if p["state"] == "output-available"] == [
        "output-available"
    ]


def with_ops(*ops: dict) -> dict:
    return edit(ops=list(ops))


def without(op: dict, key: str) -> dict:
    return {k: v for k, v in op.items() if k != key}


@pytest.mark.parametrize(
    "edits, expect",
    [
        ([edit(base={})], "base"),
        ([edit(base={"orders.yaml": "xyz"})], "base"),
        ([edit(base={"orders.yaml": "A" * 40})], "base"),
        (
            [edit(kind="graphic")],
            "kind",
        ),
        ([edit(code="a/b")], "code"),
        ([edit(code="")], "code"),
        ([edit(ops=[])], "ops"),
        ([edit(ops=[SQL_EDIT] * 41)], "ops"),
        ([with_ops({"op": "move", "path": "/a"})], "op"),
        ([with_ops({"op": "remove", "path": "tables"})], "路径"),
        ([with_ops({"op": "remove", "path": "/"})], "路径"),
        ([with_ops({"op": "remove", "path": "/a//b"})], "路径"),
        ([with_ops({"op": "remove", "path": "/a~2"})], "路径"),
        ([with_ops({"op": "replace", "path": "/name"})], "value"),
        ([with_ops({"op": "add", "path": "/name"})], "value"),
        ([with_ops({"op": "remove", "path": "/name", "value": 1})], "value"),
        ([with_ops(SQL_EDIT | {"value": "x"})], "value"),
        ([with_ops(without(SQL_EDIT, "old"))], "old"),
        ([with_ops(SQL_EDIT | {"old": ""})], "old"),
        ([with_ops(SQL_EDIT | {"old": "same", "new": "same"})], "old"),
        ([with_ops(without(SQL_EDIT, "new"))], "new"),
        ([with_ops({"op": "add", "path": "/a", "value": 1, "old": "x"})], "old"),
        ([edit(), edit()], "重复"),
        ([edit(code="a"), edit(code="b"), edit(code="c")] * 3, "最多"),
        ([], "至少"),
        ([with_ops({"op": "add", "path": "/password", "value": MASK})], "密钥"),
        ([with_ops({"op": "add", "path": "/a", "value": {"x": [f"前缀{MASK}"]}})], "密钥"),
        ([with_ops(SQL_EDIT | {"new": f"select '{MASK}'"})], "密钥"),
        ([with_ops({"op": "add", "path": "/a", "value": "x" * 61_000})], "太大"),
    ],
    ids=lambda v: None,
)
def test_bad_proposals_are_sent_back_to_the_model(mcp, edits, expect):
    sid = new_session()
    script = Script(("tool", "propose_edit", {"summary": "改", "edits": edits}), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert any(expect in text for text in retries(script)), retries(script)
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


@pytest.mark.parametrize("summary", ["", "  ", "改" * 121], ids=["empty", "blank", "long"])
def test_the_summary_must_be_one_short_line(mcp, summary):
    sid = new_session()
    script = Script(propose(summary=summary), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert any("summary" in text or "说明" in text for text in retries(script)), retries(script)
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


def test_null_and_other_json_values_are_legal(mcp):
    ops = [
        {"op": "add", "path": "/description", "value": None},
        {"op": "add", "path": "/tables/-", "value": {"id": "t2", "grain": []}},
        {"op": "replace", "path": "/tables/0/storage_mode", "value": "materialized"},
        {"op": "replace", "path": "/refresh/hours", "value": 6},
        {"op": "replace", "path": "/enabled", "value": False},
        {"op": "remove", "path": "/tables/1/columns/~1x~0y"},
    ]
    sid = new_session()
    script = Script(propose(edit(ops=ops)), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    [part] = parts(sid)
    assert part["state"] == "output-available"
    stored_ops = part["input"]["edits"][0]["ops"]
    assert stored_ops[0] == {"op": "add", "path": "/description", "value": None}
    assert stored_ops[3]["value"] == 6 and stored_ops[4]["value"] is False


def test_the_user_can_ignore_the_proposal_and_ask_something_else(mcp):

    sid = new_session()
    script = Script(propose(), ("text", "好，先说营收"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改一下"))
        other, _ = submit(sid, "先说说营收吧")
        assert post(client, other).status_code == 200
    assert script.calls == 2
    names = [getattr(p, "tool_name", None) for m in script.received[-1] for p in m.parts]
    assert names.count("propose_edit") == 2
    messages, _, _ = stored(sid)
    assert "好，先说营收" in "".join(p.get("text", "") for m in messages for p in m.parts)


def test_ask_user_still_ends_the_turn(mcp):

    sid = new_session()
    ask = ("tool", "ask_user", {"question": "按哪个口径？", "options": ["账面", "公允"]})
    script = Script(ask, ("text", "不该出现"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "估值"))
    assert script.calls == 1


def test_a_proposal_in_the_input_is_not_mutated_by_validation(mcp):

    original = copy.deepcopy(edit())
    sid = new_session()
    script = Script(propose(edit()), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert parts(sid)[0]["input"]["edits"] == [original]


def lenient(**args) -> tuple:

    return ("tool", "propose_edit", {"summary": "改订单表", **args})


@pytest.mark.parametrize(
    "args",
    [
        {"edits": json.dumps([edit()])},
        {"edits": edit()},
        {"edits": json.dumps(edit())},
        {"edits": [edit(ops=json.dumps([SQL_EDIT]))]},
        {"edits": [edit(ops=SQL_EDIT)]},
        {"edits": [edit(base=json.dumps(BASE))]},
    ],
    ids=["edits-json", "edits-object", "edits-object-json", "ops-json", "ops-object", "base-json"],
)
def test_lenient_argument_shapes_are_accepted_and_stored_as_sent(mcp, args):
    sid = new_session()
    script = Script(lenient(**args), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert script.calls == 1, retries(script)
    [part] = parts(sid)
    assert part["state"] == "output-available" and part["output"] == {"proposed": True}
    assert part["input"]["edits"] == args["edits"], (
        "存进历史的是大模型原样的入参（卡片读的时候再解开）"
    )


@pytest.mark.parametrize(
    "edits",
    ["[{bad json", "5", '"just text"', "[]", json.dumps([{"kind": "dataset"}])],
    ids=["broken-json", "number", "string", "empty-list", "incomplete-edit"],
)
def test_lenient_shapes_still_get_real_mistakes_sent_back(mcp, edits):
    sid = new_session()
    script = Script(lenient(edits=edits), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert retries(script), "写错的还是要打回去"
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


RATES = {
    "name": "汇率",
    "tables": [
        {
            "id": "rates",
            "name": "汇率",
            "source": {"type": "sql", "sql": "select 1 as id, 'USD' as cur, 7.1 as rate"},
        }
    ],
}


def creation(**args) -> dict:
    return {"kind": "dataset", "code": "demo_rates", "create": copy.deepcopy(RATES)} | args


def test_a_creation_is_stored_like_any_proposal_and_ends_the_turn(mcp):
    sid = new_session()
    script = Script(propose(creation(), summary="新建汇率数据集"), ("text", "不该出现"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "新建一个汇率数据集"))
    assert script.calls == 1, "propose_edit 之后不该再调用大模型"
    [part] = parts(sid)
    assert part["state"] == "output-available" and part["output"] == {"proposed": True}
    assert part["input"]["edits"] == [creation()], "卡片靠入参原样显示整份定义"


def test_creating_a_dataset_and_a_model_that_uses_it_is_one_proposal(mcp):

    model = creation(kind="model", code="demo_rate_model", create={"name": "汇率模型"})
    sid = new_session()
    script = Script(propose(creation(), model, edit()), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "新建汇率数据集和模型，再改一下订单表"))
    [part] = parts(sid)
    assert part["state"] == "output-available"
    assert [(e["kind"], e["code"]) for e in part["input"]["edits"]] == [
        ("dataset", "demo_rates"),
        ("model", "demo_rate_model"),
        ("dataset", "sales"),
    ]


@pytest.mark.parametrize(
    "bad, expect",
    [
        (creation(ops=[SQL_EDIT]), "create"),
        (creation(base=dict(BASE)), "create"),
        ({"kind": "dataset", "code": "demo_rates"}, "create"),
        (creation(create=["不是对象"]), "create"),
        (creation(create="不是 JSON"), "create"),
        (creation(create=5), "create"),
        (creation(create={}), "create"),
        (creation(create={"password": MASK}), "密钥"),
        (creation(create={"tables": [{"sql": f"select '{MASK}'"}]}), "密钥"),
        (creation(create={"x": "x" * 61_000}), "太大"),
        (creation(kind="graphic"), "kind"),
        (creation(code="a/b"), "code"),
        (edit(create=copy.deepcopy(RATES)), "create"),
    ],
    ids=[
        "with-ops", "with-base", "neither", "list", "text", "number", "empty", "mask",
        "mask-nested", "huge", "kind", "code", "edit-with-create",
    ],
)  # fmt: skip
def test_bad_creations_are_sent_back_to_the_model(mcp, bad, expect):
    sid = new_session()
    script = Script(propose(bad), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "新建"))
    assert any(expect in text for text in retries(script)), retries(script)
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


def test_a_creation_and_an_edit_of_the_same_resource_in_one_proposal_is_a_duplicate(mcp):

    sid = new_session()
    script = Script(propose(creation(code="sales"), edit()), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "新建"))
    assert any("重复" in text for text in retries(script)), retries(script)


@pytest.mark.parametrize(
    "definition",
    [json.dumps(RATES, ensure_ascii=False), RATES],
    ids=["create-json", "create-object"],
)
def test_a_creation_written_as_a_json_string_is_accepted_and_stored_as_sent(mcp, definition):
    sid = new_session()
    script = Script(propose(creation(create=definition)), ("text", ""))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "新建"))
    assert script.calls == 1, retries(script)
    [part] = parts(sid)
    assert part["state"] == "output-available"
    assert part["input"]["edits"][0]["create"] == definition


def test_the_old_rules_for_edits_are_unchanged(mcp):

    sid = new_session()
    no_base = {"kind": "dataset", "code": "sales", "ops": [SQL_EDIT]}
    no_ops = {"kind": "dataset", "code": "sales", "base": dict(BASE)}
    script = Script(propose(no_base), propose(no_ops), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    texts = retries(script)
    assert any("base" in t for t in texts) and any("ops" in t for t in texts), texts


DOC_BASE = {"模型/AGENTS.md": "c" * 40}
DOC_EDIT = {
    "kind": "doc",
    "code": "模型/AGENTS.md",
    "base": DOC_BASE,
    "ops": [{"op": "replace_text", "path": "/text", "old": "含税", "new": "不含税"}],
}


def test_doc_proposals_take_replace_text_on_text_or_a_full_create(mcp):
    for edit_item in (
        DOC_EDIT,
        {"kind": "doc", "code": "AGENTS.md", "create": {"text": "全局口径"}},
    ):
        sid = new_session()
        script = Script(propose(edit_item, summary="改项目说明"), ("text", ""))
        with build_app(script, mcp) as client:
            post(client, payload(sid, "改项目说明"))
        [part] = parts(sid)
        assert part["state"] == "output-available" and part["output"] == {"proposed": True}


@pytest.mark.parametrize(
    ("edit_item", "expect"),
    [
        ({**DOC_EDIT, "code": "README.md"}, "AGENTS.md"),
        ({**DOC_EDIT, "code": "../AGENTS.md"}, "AGENTS.md"),
        ({**DOC_EDIT, "base": {"别的/AGENTS.md": "c" * 40}}, "base"),
        (
            {**DOC_EDIT, "ops": [{"op": "replace", "path": "/text", "value": "整份"}]},
            "replace_text",
        ),
        (
            {**DOC_EDIT, "ops": [{"op": "replace_text", "path": "/x", "old": "a", "new": "b"}]},
            "/text",
        ),
        ({"kind": "doc", "code": "AGENTS.md", "create": {"text": ""}}, "text"),
        ({"kind": "doc", "code": "AGENTS.md", "create": {"text": "x", "title": "y"}}, "text"),
    ],
    ids=["not-agents", "dotdot", "base-key", "not-replace-text", "pointer", "empty", "extra-key"],
)
def test_bad_doc_proposals_are_sent_back(mcp, edit_item, expect):
    sid = new_session()
    script = Script(propose(edit_item, summary="改项目说明"), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, payload(sid, "改"))
    assert any(expect in text for text in retries(script)), retries(script)
    assert not [p for p in parts(sid) if p["state"] == "output-available"]


def test_an_op_written_without_op_but_with_old_and_new_is_a_replace_text():

    from shuzi_assistant.proposals import ProposedEdit

    loose = {k: v for k, v in SQL_EDIT.items() if k != "op"}
    got = ProposedEdit.model_validate(edit(ops=[loose], base_hint=None))
    assert got.ops is not None and got.ops[0].op == "replace_text"
    assert got.ops[0].old == "select 1" and got.ops[0].new == "select 2"

    for bad in (
        edit(ops=[{"path": "/description", "value": "x"}]),
        edit(ops=[loose | {"value": "x"}]),
        edit(base_hint="abc"),
    ):
        with pytest.raises(ValueError):
            ProposedEdit.model_validate(bad)
