from __future__ import annotations

import json
import uuid

import httpx
import pytest
from sqlalchemy import func, select

from shuzi_assistant import evals_store
from shuzi_assistant.models import EvalCaseRow
from tests.support.compare import COMPARE_ARGS, COMPARE_RESULT, COMPILED
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app, new_session, payload, post, run_db, stored
from tests.test_skills import md

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
AMOUNT = "123456789012345678.129"
REQUEST = {
    "model_id": "after_sales",
    "view": "refunds",
    "query": {"measures": ["refunds.amount"], "dimensions": []},
}
QUESTION = "2026 年 9 月的退款额合计是多少"


def auth(token: str = "tok-admin") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


class Platform:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []
        self.respond = lambda body: httpx.Response(
            200,
            json={
                "data": [{"refunds.amount": AMOUNT}],
                "annotation": {},
                "release_id": "r1",
                "snapshot_set_id": "s" * 64,
            },
        )

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append((request.headers["authorization"], body))
        return self.respond(body)


@pytest.fixture
def platform(clean_database):

    return Platform()


def stub_result(result: dict):
    return make_app([], call_result={"content": [], "structuredContent": result})


def answered(client, *, question: str = QUESTION, rate: bool = True):

    sid = new_session()
    assert post(client, payload(sid, question)).status_code == 200
    messages, _, _ = stored(sid)
    assistant = next(m for m in messages if m.role == "assistant")
    if rate:
        rated = client.put(
            f"{API}/sessions/{sid}/messages/{assistant.id}/feedback",
            json={"rating": "down", "reason": "wrong_number"},
            headers=auth("tok-ok"),
        )
        assert rated.status_code == 200
    return sid, assistant


def draft(client, message_id, token="tok-admin"):
    return client.post(f"{API}/admin/feedback/{message_id}/eval-case", headers=auth(token))


def case_count() -> int:
    async def count(s):
        return await s.scalar(select(func.count()).select_from(EvalCaseRow))

    return run_db(count)


def test_expected_values_are_the_returned_strings_in_row_order_without_nulls_or_duplicates():
    result = {
        "data": [
            {"v.a": "1.50", "v.b": None, "v.c": "x"},
            {"v.a": "1.50", "v.b": "7", "v.c": "y"},
        ]
    }
    query = {"query": {"measures": ["v.a", "v.b"]}}
    assert evals_store.expected_values(result, query) == ["1.50", "7"]


def test_expected_values_include_overlay_and_post_columns_of_a_compare_request():
    result = {
        "data": [
            {
                "v.region": "华东",
                "v.x_cur": "13.5",
                "v.x_prev": "10.5",
                "x_c0": "3.0",
                "x_c3": "3.0",
            },
            {
                "v.region": "华北",
                "v.x_cur": "5.5",
                "v.x_prev": "6.5",
                "x_c0": "-1.0",
                "x_c3": "1.0",
            },
        ]
    }
    assert evals_store.expected_values(result, COMPILED) == [
        "13.5",
        "10.5",
        "3.0",
        "5.5",
        "6.5",
        "-1.0",
        "1.0",
    ]


def test_the_contribution_share_of_a_total_is_not_expected_because_it_is_always_100_percent():

    total = {
        "data": [{"v.x_cur": "13.5", "v.x_prev": "10.5", "x_c0": "3.0", "x_c2": "1.000000000000"}]
    }
    by_region = {
        "data": [
            {"v.region": "华东", "v.x_cur": "13.5", "x_c2": "0.75"},
            {"v.region": "华北", "v.x_cur": "5.5", "x_c2": "0.25"},
        ]
    }

    def request(dimensions):
        return {
            "view": "v",
            "query": {"measures": ["v.x_cur", "v.x_prev"], "dimensions": dimensions},
            "overlay": {"measures": []},
            "post": {"calculations": [{"name": "x_c0"}, {"name": "x_c2"}]},
        }

    assert evals_store.expected_values(total, request([])) == ["13.5", "10.5", "3.0"]
    assert evals_store.expected_values(by_region, request(["v.region"])) == [
        "13.5",
        "0.75",
        "5.5",
        "0.25",
    ]


def test_factor_weight_is_not_expected_but_only_in_compare_requests():

    result = {"data": [{"v.x_cur": "13.5", "x_c0": "3.0", "x_c4": "11.9", "x_c5": "1.2"}]}
    post = {"calculations": [{"name": n} for n in ("x_c0", "x_c4", "x_c5")]}
    compare = {
        "view": "v",
        "query": {"measures": ["v.x_cur"], "dimensions": ["v.region"]},
        "overlay": {"measures": [{"name": "x_cur"}]},
        "post": post,
    }
    assert evals_store.expected_values(result, compare) == ["13.5", "3.0", "1.2"]
    mine = {"view": "v", "query": {"measures": [], "dimensions": ["v.region"]}, "post": post}
    assert evals_store.expected_values(result, mine) == ["3.0", "11.9", "1.2"]


def test_ratio_decomposition_expects_the_overall_ratio_and_the_biggest_group_only():

    overall = {"x_c18": "0.963004985388", "x_c19": "0.968884304624", "x_c20": "-0.005879319236"}

    def row(region: str, total: str) -> dict:
        return {
            "v.region": region,
            "v.x_n1": "746500",
            "v.x_d1": "803500",
            "x_c13": "0.276259",
            "x_c15": "0",
            "x_c16": total,
            "x_c17": total,
            "x_c21": total.lstrip("-"),
            **overall,
        }

    result = {"data": [row("华南", "0.007119"), row("华东", "-0.008952"), row("华中", "0")]}
    request = {
        "view": "v",
        "query": {"measures": ["v.x_n1", "v.x_d1"], "dimensions": ["v.region"]},
        "overlay": {"measures": [{"name": n} for n in ("x_n1", "x_n0", "x_d1", "x_d0")]},
        "post": {"calculations": [{"name": f"x_c{i}"} for i in range(10, 22)]},
    }
    assert evals_store.expected_values(result, request) == [*overall.values(), "华东"]

    alone = {**request, "query": {"measures": ["v.x_n1"], "dimensions": []}}
    assert evals_store.expected_values({"data": [overall]}, alone) == [*overall.values()]


def test_expected_values_are_capped_and_an_empty_result_is_an_error():
    many = {"data": [{"v.a": str(i)} for i in range(50)]}
    assert len(evals_store.expected_values(many, {"query": {"measures": ["v.a"]}})) == 20
    for empty in ({"data": []}, {"data": [{"v.a": None}]}, {"data": [{"other": "1"}]}):
        with pytest.raises(ValueError, match="没有返回数值"):
            evals_store.expected_values(empty, {"query": {"measures": ["v.a"]}})


@pytest.mark.parametrize(
    "question, word",
    [
        ("上个月各区域退款额", "上个月"),
        ("今年的营收是多少", "今年"),
        ("最近 30 天的订单数", "最近"),
        ("昨天的销量", "昨天"),
        ("本季度净收入", "本季度"),
    ],
)
def test_relative_time_words_are_flagged(question, word):
    [warning] = evals_store.warnings_of(question)
    assert word in warning and "具体月份" in warning


def test_a_question_with_concrete_dates_has_no_warning():
    assert evals_store.warnings_of("2026 年 9 月的退款额合计是多少") == []


def test_draft_stores_the_query_and_previews_the_expected_values_as_decimal_strings(platform):
    result = {"data": [{"refunds.amount": AMOUNT}], "annotation": {}}
    with serve(stub_result(result)) as mcp:
        script = Script(("tool", "cube_query", REQUEST), ("text", f"合计 {AMOUNT}"))
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client)
            response = draft(client, assistant.id)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["query"] == REQUEST
    assert body["expected_preview"] == [AMOUNT]
    assert body["question"] == QUESTION and body["expects"] == "answer"
    assert body["enabled"] is False
    assert body["expected_by"] == "admin1" and body["expected_at"]
    assert body["source_message_id"] == str(assistant.id)

    [(token, sent)] = platform.calls
    assert token == "Bearer tok-admin" and sent == REQUEST


def test_draft_takes_the_last_successful_query_of_the_turn(platform):

    first = {**REQUEST, "query": {"measures": ["refunds.count"], "dimensions": []}}
    result = {"data": [{"refunds.amount": AMOUNT}], "annotation": {}}
    with serve(stub_result(result)) as mcp:
        script = Script(
            ("tool", "cube_query", first), ("tool", "cube_query", REQUEST), ("text", "好")
        )
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client)
            response = draft(client, assistant.id)
    assert response.status_code == 201, response.text
    assert response.json()["query"] == REQUEST
    assert platform.calls[0][1] == REQUEST


def test_draft_drops_the_pinned_release_snapshot_and_cursor_so_a_recompute_reads_now(platform):

    pinned = {**REQUEST, "release_id": "r1", "snapshot_set_id": "a" * 64, "cursor": "page-2"}
    result = {"data": [{"refunds.amount": AMOUNT}], "annotation": {}}
    with serve(stub_result(result)) as mcp:
        script = Script(("tool", "cube_query", pinned), ("text", "好"))
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client)
            response = draft(client, assistant.id)
    assert response.status_code == 201, response.text
    assert response.json()["query"] == REQUEST
    assert platform.calls[0][1] == REQUEST


def test_draft_from_a_compare_answer_uses_its_compiled_request_and_includes_post_columns(platform):
    platform.respond = lambda body: httpx.Response(200, json=COMPARE_RESULT)
    with serve(stub_result(COMPARE_RESULT)) as mcp:
        script = Script(("tool", "cube_compare", COMPARE_ARGS), ("text", "华东涨得最多"))
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client, question="9 月比 8 月为什么涨")
            response = draft(client, assistant.id)
    assert response.status_code == 201, response.text
    body = response.json()

    assert body["query"] == COMPILED
    assert body["expected_preview"] == ["13.5", "10.5", "3.0", "5.5", "6.5", "-1.0", "1.0"]
    assert platform.calls[0][1] == COMPILED


def test_draft_fails_cleanly_when_the_admin_cannot_run_the_query(platform):
    platform.respond = lambda body: httpx.Response(
        403, json={"error": {"code": "FORBIDDEN", "message": "没有这个模型的使用权限"}}
    )
    with serve(stub_result({"data": [{"refunds.amount": AMOUNT}], "annotation": {}})) as mcp:
        script = Script(("tool", "cube_query", REQUEST), ("text", "好"))
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client)
            response = draft(client, assistant.id)
    assert response.status_code == 400 and "没有这个模型的使用权限" in response.text
    assert case_count() == 0


def test_draft_needs_a_query_in_the_answer(platform):
    with serve(make_app([])) as mcp, build_app(Script(("text", "你好")), mcp) as client:
        _, assistant = answered(client)
        response = draft(client, assistant.id)
    assert response.status_code == 400
    assert response.json()["error"]["message"] == "这条回答没有查询，不能自动生成，请手动新建"
    assert case_count() == 0


def test_a_message_nobody_gave_feedback_on_cannot_be_turned_into_a_case(platform):

    with serve(stub_result({"data": [{"refunds.amount": AMOUNT}], "annotation": {}})) as mcp:
        script = Script(("tool", "cube_query", REQUEST), ("text", "好"))
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client, rate=False)
            assert draft(client, assistant.id).status_code == 404
    assert case_count() == 0 and platform.calls == []


def test_draft_is_admin_only_and_tenant_scoped(platform):
    with serve(stub_result({"data": [{"refunds.amount": AMOUNT}], "annotation": {}})) as mcp:
        script = Script(("tool", "cube_query", REQUEST), ("text", "好"))
        with build_app(script, mcp, query_response=platform) as client:
            _, assistant = answered(client)
            assert draft(client, assistant.id, token="tok-ok").status_code == 403

            assert draft(client, assistant.id, token="tok-admin2").status_code == 404
            assert draft(client, uuid.uuid4()).status_code == 404
    assert case_count() == 0 and platform.calls == []


def create(client, body, token="tok-admin"):
    return client.post(f"{API}/admin/eval-cases", json=body, headers=auth(token))


def answer_case(**over):
    return {"question": QUESTION, "expects": "answer", "query": REQUEST, "enabled": True, **over}


def test_cases_can_be_created_listed_edited_and_deleted(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        made = create(client, answer_case())
        assert made.status_code == 201, made.text
        case_id = made.json()["id"]
        ask = create(
            client,
            {
                "question": "上个月的估值",
                "expects": "ask",
                "phrases": ["账面价值"],
                "enabled": True,
            },
        )
        assert ask.status_code == 201 and ask.json()["query"] is None
        listed = client.get(f"{API}/admin/eval-cases", headers=auth()).json()
        assert {c["id"] for c in listed} == {case_id, ask.json()["id"]}
        edited = client.put(
            f"{API}/admin/eval-cases/{case_id}",
            json=answer_case(question="2026 年 9 月的退款笔数", enabled=False),
            headers=auth(),
        )
        assert edited.status_code == 200 and edited.json()["question"] == "2026 年 9 月的退款笔数"
        assert edited.json()["enabled"] is False
        assert client.delete(f"{API}/admin/eval-cases/{case_id}", headers=auth()).status_code == 204
        assert client.delete(f"{API}/admin/eval-cases/{case_id}", headers=auth()).status_code == 404

        assert create(client, answer_case(query=None)).status_code == 422
        assert create(client, {"question": "q", "expects": "ask", "phrases": []}).status_code == 422

        assert client.get(f"{API}/admin/eval-cases", headers=auth("tok-ok")).status_code == 403
        assert create(client, answer_case(), token="tok-ok").status_code == 403


def test_recompute_uses_the_callers_token(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        case_id = create(client, answer_case()).json()["id"]

        async def pretend_someone_else_computed_it(s):
            row = await s.get(EvalCaseRow, uuid.UUID(case_id))
            row.expected_by, row.expected_preview = "someone-else", ["0"]

        run_db(pretend_someone_else_computed_it)
        response = client.post(f"{API}/admin/eval-cases/{case_id}/recompute", headers=auth())
        assert response.status_code == 200, response.text
        assert response.json()["expected_by"] == "admin1"
        assert response.json()["expected_preview"] == [AMOUNT]
        assert platform.calls[-1][0] == "Bearer tok-admin"

        platform.respond = lambda body: httpx.Response(
            403, json={"error": {"code": "FORBIDDEN", "message": "没有权限"}}
        )
        denied = client.post(f"{API}/admin/eval-cases/{case_id}/recompute", headers=auth())
        assert denied.status_code == 400 and "没有权限" in denied.text
        kept = client.get(f"{API}/admin/eval-cases", headers=auth()).json()[0]
        assert kept["expected_preview"] == [AMOUNT]


def test_eval_cases_are_tenant_scoped(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        case_id = create(client, answer_case()).json()["id"]
        assert client.get(f"{API}/admin/eval-cases", headers=auth("tok-admin2")).json() == []
        url = f"{API}/admin/eval-cases/{case_id}"
        assert client.put(url, json=answer_case(), headers=auth("tok-admin2")).status_code == 404
        assert client.delete(url, headers=auth("tok-admin2")).status_code == 404
        assert client.post(f"{url}/recompute", headers=auth("tok-admin2")).status_code == 404
        assert case_count() == 1

        assert create(client, answer_case(), token="tok-admin2").status_code == 201


def test_case_question_cannot_appear_in_tenant_prompt_or_skills_or_mode_examples(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        config = f"{API}/config"
        client.put(
            f"{config}/prompts/tenant",
            json={"body": f"口径说明。例如：{QUESTION}？先查 refunds。", "note": "a"},
            headers=auth(),
        )
        leaked = create(client, answer_case())
        assert leaked.status_code == 409, leaked.text
        assert "租户提示词" in leaked.json()["error"]["message"]
        assert case_count() == 0
        client.put(f"{config}/prompts/tenant", json={"body": "", "note": "b"}, headers=auth())

        skill = client.post(
            f"{config}/skills",
            json={"scope": "tenant", "markdown": md(name="refund-howto", body=f"示例：{QUESTION}")},
            headers=auth(),
        )
        assert skill.status_code == 201, skill.text
        in_skill = create(client, answer_case())
        assert in_skill.status_code == 409 and "refund-howto" in in_skill.json()["error"]["message"]
        assert "验证用的题不能同时用来引导回答" in in_skill.json()["error"]["message"]
        client.delete(f"{config}/skills/{skill.json()['id']}", headers=auth())

        ok = create(client, answer_case())
        assert ok.status_code == 201
        client.put(
            f"{config}/prompts/tenant",
            json={"body": f"提到 {QUESTION}", "note": "c"},
            headers=auth(),
        )
        again = client.put(
            f"{API}/admin/eval-cases/{ok.json()['id']}", json=answer_case(), headers=auth()
        )
        assert again.status_code == 409


def test_the_leak_check_is_per_tenant(platform):

    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        client.put(
            f"{API}/config/prompts/tenant",
            json={"body": QUESTION, "note": "a"},
            headers=auth("tok-admin2"),
        )
        assert create(client, answer_case()).status_code == 201


def test_relative_time_words_give_a_warning_but_save(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        made = create(client, answer_case(question="上个月的退款额合计是多少"))
        assert made.status_code == 201
        assert any("上个月" in w for w in made.json()["warnings"])
        listed = client.get(f"{API}/admin/eval-cases", headers=auth()).json()
        assert any("上个月" in w for w in listed[0]["warnings"])
        clean = create(client, answer_case(question="2026 年 9 月的退款额合计是多少"))
        assert clean.json()["warnings"] == []


def test_an_answer_to_a_question_with_attachments_cannot_become_a_case(platform):

    from shuzi_assistant import attachment_store
    from shuzi_assistant.models import MessageRow
    from tests.test_chat import ME

    result = {"data": [{"refunds.amount": AMOUNT}], "annotation": {}}
    script = Script(("tool", "cube_query", REQUEST), ("text", f"合计 {AMOUNT}"))
    with (
        serve(stub_result(result)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        sid, assistant = answered(client)

        async def add(s):
            row = await attachment_store.create(
                s,
                ME,
                sid,
                name="表.xlsx",
                media_type="text/plain",
                data=b"x",
                text="t",
                thumbnail=None,
                kind="document",
                source="upload",
            )
            question = await s.get(MessageRow, assistant.parent_id)
            question.parts = [
                *question.parts,
                {"type": "data-attachment", "data": {"id": str(row.id), "name": "表.xlsx"}},
            ]

        run_db(add)
        response = draft(client, assistant.id)
    assert response.status_code == 400
    assert "附件" in response.json()["error"]["message"]
    assert case_count() == 0
