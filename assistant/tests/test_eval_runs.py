from __future__ import annotations

import time
import uuid

import httpx
import pytest

from evals.live import transcript_from_detail, whole_failed
from shuzi_assistant.models import EvalRunRow
from tests.support.compare import COMPARE_ARGS, COMPARE_RESULT, COMPILED
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app, run_db
from tests.test_eval_cases import AMOUNT, QUESTION, REQUEST, Platform, auth, stub_result

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
RESULT = {"data": [{"refunds.amount": AMOUNT}], "annotation": {}}


@pytest.fixture
def platform(clean_database):
    return Platform()


def case(question: str = QUESTION, **over) -> dict:
    return {"question": question, "expects": "answer", "query": REQUEST, "enabled": True, **over}


def make_case(client, body: dict | None = None, token: str = "tok-admin") -> dict:
    response = client.post(f"{API}/admin/eval-cases", json=body or case(), headers=auth(token))
    assert response.status_code == 201, response.text
    return response.json()


def start(client, token: str = "tok-admin") -> httpx.Response:
    return client.post(f"{API}/admin/eval-runs", headers=auth(token))


def finished(client, run_id: str, token: str = "tok-admin", seconds: float = 30) -> dict:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        run = client.get(f"{API}/admin/eval-runs/{run_id}", headers=auth(token)).json()
        if run["status"] != "running":
            return run
        time.sleep(0.1)
    raise AssertionError("评测运行没有在期限内结束")


def run_to_end(client, token: str = "tok-admin") -> dict:
    started = start(client, token)
    assert started.status_code == 202, started.text
    return finished(client, started.json()["id"], token)


def amount_script(*amounts: str) -> Script:

    steps: list[tuple] = []
    for amount in amounts:
        steps += [("tool", "cube_query", REQUEST), ("text", f"合计 {amount}")]
    return Script(*steps)


def test_run_recomputes_expected_values_with_the_runners_token_and_scores_enabled_cases(platform):
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(amount_script(AMOUNT), mcp, query_response=platform) as client,
    ):
        make_case(client)
        make_case(client, case("另一道没启用的题", enabled=False))
        started = start(client)
        assert started.status_code == 202, started.text
        assert started.json()["status"] == "running"
        run = finished(client, started.json()["id"])
        sessions = client.get(f"{API}/sessions", headers=auth("tok-admin")).json()
    assert run["status"] == "done", run
    assert (run["total"], run["passed"], run["not_scored"]) == (1, 1, 0)
    [result] = run["results"]
    assert result["outcome"] == "passed" and result["expected"] == [AMOUNT]

    assert platform.calls and {token for token, _ in platform.calls} == {"Bearer tok-admin"}
    assert run["prompt_version"].startswith("builtin-")
    assert run["started_by"] == "admin1"
    assert sessions == []


def test_a_wrong_answer_is_scored_failed_with_the_scorer_names(platform):
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(amount_script("1.00"), mcp, query_response=platform) as client,
    ):
        make_case(client)
        run = run_to_end(client)
    assert run["status"] == "done" and (run["total"], run["passed"]) == (1, 0)
    [result] = run["results"]
    assert result["outcome"] == "failed"
    assert any("exact_answers" in line and AMOUNT in line for line in result["failures"])


def test_expected_values_follow_the_data_not_a_frozen_number(platform):
    first, second = "100.50", "200.75"
    platform.respond = lambda body: httpx.Response(
        200, json={"data": [{"refunds.amount": first}], "annotation": {}}
    )
    script = amount_script(first)
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        made = make_case(client)
        one = run_to_end(client)

        platform.respond = lambda body: httpx.Response(
            200, json={"data": [{"refunds.amount": second}], "annotation": {}}
        )
        script.steps, script.calls = amount_script(second).steps, 0
        two = run_to_end(client)
        preview = client.get(f"{API}/admin/eval-cases", headers=auth()).json()[0]
    assert one["results"][0]["outcome"] == "passed" and one["results"][0]["expected"] == [first]
    assert two["results"][0]["outcome"] == "passed" and two["results"][0]["expected"] == [second]
    assert preview["id"] == made["id"] and preview["expected_preview"] == [second]


def test_a_case_the_runner_cannot_query_is_not_scored_and_costs_no_quota(platform):
    platform.respond = lambda body: httpx.Response(
        403, json={"error": {"code": "FORBIDDEN", "message": "没有这个模型的使用权限"}}
    )
    script = amount_script(AMOUNT)
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        make_case(client)
        run = run_to_end(client)
    assert run["status"] == "done" and (run["total"], run["passed"], run["not_scored"]) == (0, 0, 1)
    [result] = run["results"]
    assert result["outcome"] == "not_scored" and result["stale"] is None
    assert (
        "无法重算期望值" in result["failures"][0]
        and "没有这个模型的使用权限" in result["failures"][0]
    )
    assert script.calls == 0


def test_a_case_whose_model_is_gone_is_marked_stale_not_wrong(platform):

    platform.respond = lambda body: httpx.Response(
        404, json={"error": {"code": "INVALID_CONFIG", "message": "语义模型不存在或不可访问"}}
    )
    script = amount_script(AMOUNT)
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        make_case(client)
        run = run_to_end(client)
    assert (run["total"], run["passed"], run["not_scored"]) == (0, 0, 1)
    [result] = run["results"]
    assert result["outcome"] == "not_scored" and result["stale"] == "model_unavailable"
    assert "已下线" in result["failures"][0] and REQUEST["model_id"] in result["failures"][0]
    assert script.calls == 0


def test_run_aborts_and_fails_when_the_model_call_fails(platform):
    script = Script(
        ("tool", "cube_query", REQUEST),
        ("text", f"合计 {AMOUNT}"),
        ("boom", "额度用尽"),
    )
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        make_case(client, case("第一题"))
        make_case(client, case("第二题"))
        make_case(client, case("第三题"))
        run = run_to_end(client)
    assert run["status"] == "failed", run
    assert "第 2 题" in run["error"] and "已评 1 题" in run["error"]
    assert [r["outcome"] for r in run["results"]] == ["passed"]
    assert run["finished_at"]
    assert script.calls == 3


def test_a_compare_derived_case_is_scored_on_dimensions_not_on_overlay_measures(platform):

    platform.respond = lambda body: httpx.Response(200, json=COMPARE_RESULT)
    script = Script(
        ("tool", "cube_compare", COMPARE_ARGS),
        ("text", "华东本期 13.5、上期 10.5，差值 3.0；华北本期 5.5、上期 6.5，差值 -1.0"),
    )
    with (
        serve(stub_result(COMPARE_RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        make_case(client, case("9 月比 8 月为什么涨", query=COMPILED))
        run = run_to_end(client)
    assert run["status"] == "done", run
    [result] = run["results"]
    assert result["outcome"] == "passed", result
    assert {"13.5", "10.5", "3.0", "5.5", "6.5", "-1.0", "1.0"} <= set(result["expected"])


def test_a_missing_case_passes_when_the_answer_says_it(platform):
    script = Script(("text", "查不到这个指标"))
    body = {
        "question": "上个月的估值是多少",
        "expects": "missing",
        "phrases": ["查不到"],
        "enabled": True,
    }
    with serve(make_app([])) as mcp, build_app(script, mcp, query_response=platform) as client:
        make_case(client, body)
        run = run_to_end(client)
    assert (run["total"], run["passed"]) == (1, 1) and platform.calls == []


def test_run_is_refused_when_the_tenant_is_not_enabled(platform):
    with (
        serve(make_app([])) as mcp,
        build_app(
            Script(), mcp, query_response=platform, deny_ai="本租户尚未开通 AI 助手"
        ) as client,
    ):
        make_case(client)
        response = start(client)
        runs = client.get(f"{API}/admin/eval-runs", headers=auth()).json()
    assert response.status_code == 403 and response.json()["error"]["code"] == "AI_NOT_ENABLED"
    assert runs == []


def test_a_run_needs_at_least_one_enabled_case(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        make_case(client, case(enabled=False))
        response = start(client)
    assert response.status_code == 400


def test_more_than_50_enabled_cases_are_refused(platform):
    with serve(make_app([])) as mcp, build_app(Script(), mcp, query_response=platform) as client:
        for index in range(51):
            make_case(client, case(f"第 {index} 号评测题"))
        response = start(client)
        runs = client.get(f"{API}/admin/eval-runs", headers=auth()).json()
    assert response.status_code == 409 and "一次最多跑 50 题" in response.text
    assert runs == []


def test_second_run_while_running_is_rejected(platform):
    script = Script(("slow", "合计 ", 1.5))
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        make_case(client)
        first = start(client)
        second = start(client)
        finished(client, first.json()["id"])
        third = start(client)
        finished(client, third.json()["id"])
    assert first.status_code == 202
    assert second.status_code == 409 and "正在运行" in second.text
    assert third.status_code == 202


def test_runs_left_running_are_failed_on_startup(clean_database):
    run_id = uuid.uuid4()

    async def leave_one_running(s):
        s.add(EvalRunRow(id=run_id, tenant_id="other", status="running", started_by="admin2"))

    run_db(leave_one_running)
    with serve(make_app([])) as mcp, build_app(Script(), mcp):
        pass

    async def read(s):
        return await s.get(EvalRunRow, run_id)

    row = run_db(read)
    assert row.status == "failed" and row.error == "服务重启，评测中断" and row.finished_at


def test_eval_run_routes_are_admin_only_and_tenant_scoped(platform):
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(amount_script(AMOUNT), mcp, query_response=platform) as client,
    ):
        make_case(client)
        run = run_to_end(client)
        assert start(client, "tok-ok").status_code == 403
        assert client.get(f"{API}/admin/eval-runs", headers=auth("tok-ok")).status_code == 403
        other = client.get(f"{API}/admin/eval-runs", headers=auth("tok-admin2"))
        detail = client.get(f"{API}/admin/eval-runs/{run['id']}", headers=auth("tok-admin2"))
        mine = client.get(f"{API}/admin/eval-runs", headers=auth())
    assert other.status_code == 200 and other.json() == []
    assert detail.status_code == 404
    assert [r["id"] for r in mine.json()] == [run["id"]]


def detail_of(*messages: tuple[str, str, list[dict]]) -> dict:
    return {
        "messages": [
            {"role": role, "status": status, "parts": parts} for role, status, parts in messages
        ]
    }


@pytest.mark.parametrize(
    ("last_status", "parts", "failed"),
    [
        ("complete", [{"type": "text", "text": "合计 1.5"}], False),
        ("complete", [{"type": "tool-ask_user", "input": {}}], False),
        ("complete", [], True),
        ("error", [{"type": "text", "text": "合计 1.5"}], True),
        ("interrupted", [{"type": "text", "text": "合计"}], True),
    ],
)
def test_whole_failure_means_no_clean_ending_or_nothing_said(last_status, parts, failed):
    detail = detail_of(
        ("user", "complete", [{"type": "text", "text": "问题"}]), ("assistant", last_status, parts)
    )
    assert whole_failed(detail, transcript_from_detail("c", detail)) is failed


def test_a_conversation_without_any_assistant_message_is_a_failure():
    detail = detail_of(("user", "complete", [{"type": "text", "text": "问题"}]))
    assert whole_failed(detail, transcript_from_detail("c", detail)) is True


def test_a_run_can_be_started_without_memory_and_says_so(platform):

    script = amount_script(AMOUNT, AMOUNT)
    with (
        serve(stub_result(RESULT)) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        client.put(
            f"{API}/memories/general", json={"body": "回答要先说结论"}, headers=auth("tok-admin")
        )
        make_case(client)
        with_memory = finished(client, start(client).json()["id"])
        without = client.post(
            f"{API}/admin/eval-runs", json={"memory": False}, headers=auth("tok-admin")
        )
        assert without.status_code == 202, without.text
        without_memory = finished(client, without.json()["id"])
    assert with_memory["memory"] is True and with_memory["prompt_version"].endswith(".u1")
    assert without_memory["memory"] is False and without_memory["prompt_version"].endswith(".u0")
    assert "回答要先说结论" in (script.instructions[0] or "")
    assert "回答要先说结论" not in (script.instructions[-1] or ""), "不带记忆的那次提问看不到它"
