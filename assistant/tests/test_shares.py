from __future__ import annotations

import json
import uuid
from datetime import timezone

import httpx
import pytest
from sqlalchemy import select, update

from shuzi_assistant import store
from shuzi_assistant.models import ConfigAuditRow, ShareRow
from shuzi_assistant.types import CapturedQuery, NewMessage
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import ME, build_app, run_db

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
SPACE = "space-1"
AUTHOR, OPENER, OTHER_TENANT = "tok-ok", "tok-other", "tok-viewer2"

OUTSIDER, SIGNUP, ADMIN = "tok-outsider", "tok-signup", "tok-admin"
LLM_TEXT = "SECRET-LLM-TEXT-12345"
TITLE = "SECRET-TITLE 区域退款概览 77.7"
THINKING = "SECRET-THINKING-67890"
BODY_NUMBER = "华北 99.5"
REPORT = (
    "# 区域报告\n\n华北退款额 99.5，同比上涨。\n\n"
    '```chart\n{"query_id": "q1", "chart": {"type": "column"}}\n```\n\n'
    "结论：华北最高。\n\n"
    '```table\n{"query_id": "q1", "columns": ["refunds.region"], "limit": 20}\n```\n'
)
REQUEST_A = {"model_id": "model_a", "view": "refunds", "query": {"measures": ["refunds.amount"]}}
REQUEST_B = {"model_id": "model_b", "view": "orders", "query": {"measures": ["orders.n"]}}


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


class Platform:
    def __init__(self) -> None:
        self.scopes: dict[str, dict[str, str | None]] = {
            AUTHOR: {"model_a": "scope-1", "model_b": "scope-1"},
            OPENER: {"model_a": "scope-1", "model_b": "scope-1"},
            OTHER_TENANT: {"model_a": "scope-1", "model_b": "scope-1"},
        }

        self.tables: dict[str, dict[str, str | None]] = {AUTHOR: {}, OPENER: {}}
        self.no_space: set[str] = {OUTSIDER, SIGNUP}
        self.space_calls: list[str] = []

        self.spaces_down: int | str | None = None
        self.calls: list[tuple[str, str, list[str]]] = []
        self.table_calls: list[tuple[str, list[str]]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response | None:
        token = request.headers.get("authorization", "").removeprefix("Bearer ")
        if request.url.path == "/api/v1/auth/me" and token in (OUTSIDER, SIGNUP):
            who = {"tenant_id": "default", "actor_id": token, "role": "viewer"}
            return httpx.Response(200, json={**who, "display_name": token})
        if request.url.path == "/api/v1/spaces":
            self.space_calls.append(token)
            if self.spaces_down == "connect":
                raise httpx.ConnectError("平台连不上", request=request)
            if isinstance(self.spaces_down, int):
                return httpx.Response(self.spaces_down, json={"error": {}})
            mine = [] if token in self.no_space else [{"id": SPACE}]
            return httpx.Response(200, json=[*mine, {"id": "space-elsewhere"}])
        if not request.url.path.endswith("/data-scope"):
            return None
        body = json.loads(request.content)
        asked = body["model_ids"]
        asked_tables = body.get("table_ids", [])
        assert asked or asked_tables
        if asked:
            self.calls.append((token, request.url.path, asked))
        if "table_ids" in body:
            assert asked_tables
            self.table_calls.append((token, asked_tables))
        if token in self.no_space:
            return httpx.Response(
                404, json={"error": {"code": "NOT_FOUND", "message": "空间不存在"}}
            )
        mine = self.scopes.get(token, {})
        out: dict = {"scopes": {m: mine.get(m) for m in asked}}
        if asked_tables:
            usable = self.tables.get(token, {})
            out["tables"] = {t: usable.get(t) for t in asked_tables}
        return httpx.Response(200, json=out)


@pytest.fixture
def platform(clean_database):
    return Platform()


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def msg(role: str, parts: list[dict]) -> NewMessage:
    return NewMessage(id=uuid.uuid4(), role=role, parts=parts)


def text(value: str) -> dict:
    return {"type": "text", "text": value}


def query_part(call_id: str, request: dict) -> dict:
    return {
        "type": "tool-cube_query",
        "toolCallId": call_id,
        "state": "output-available",
        "input": request,
        "output": {"queryId": call_id, "columns": ["refunds.region"], "rowCount": 2},
    }


STANDARD_CHART = {
    "version": 1,
    "type": "column",
    "x": "refunds.region",
    "y": [{"member": "refunds.amount"}],
    "title": "SECRET-CHART-TITLE 华北下滑最多",
    "subtitle": "SECRET-SUBTITLE",
    "style": {"x_title": "SECRET-XTITLE", "y_title": "SECRET-YTITLE", "number_format": "currency"},
}
CUSTOM_CHART = {
    "version": 1,
    "type": "custom",
    "title": "SECRET-CUSTOM-TITLE",
    "spec": {
        "title": "SECRET-VEGA-TITLE",
        "layer": [
            {"mark": "bar", "encoding": {"x": {"field": "region", "title": "SECRET-AXIS"}}},
            {"mark": {"type": "text", "text": "SECRET-LITERAL"}},
            {"mark": "text", "encoding": {"text": {"value": "SECRET-VALUE-LITERAL"}}},
        ],
        "config": {"range": {"category": ["#1f77b4"]}},
    },
}


def chart_part(call_id: str, query_id: str, chart: dict) -> dict:
    return {
        "type": "tool-make_chart",
        "toolCallId": call_id,
        "state": "output-available",
        "input": {"query_id": query_id, "chart": chart},
        "output": {"chart_id": call_id, "version": 1, "query_id": query_id},
    }


def seed(space_id: str | None = SPACE) -> dict:

    async def go(s):
        session = await store.create_session(s, ME, space_id)
        session.title = TITLE
        report = await store.create_artifact(s, session.id, "report", "区域报告", REPORT)
        page = await store.create_artifact(s, session.id, "html", "页面", "<p>华北 99.5</p>")
        m1 = msg("user", [text("9 月各区域退款额")])
        m2 = msg(
            "assistant",
            [
                {"type": "reasoning", "text": THINKING},
                query_part("q1", REQUEST_A),
                chart_part("c1", "q1", STANDARD_CHART),
                {
                    "type": "tool-write_artifact",
                    "toolCallId": "w1",
                    "state": "output-available",
                    "input": {"kind": "report", "title": "区域报告", "content": REPORT},
                    "output": {
                        "artifact_id": str(report.id),
                        "version": 1,
                        "kind": "report",
                        "title": "区域报告",
                    },
                },
                text(BODY_NUMBER),
            ],
        )
        m3 = msg("user", [text("再看看订单")])
        m4 = msg(
            "assistant",
            [
                query_part("q2", REQUEST_B),
                chart_part("c2", "q2", CUSTOM_CHART),
                {
                    "type": "tool-write_artifact",
                    "toolCallId": "w2",
                    "state": "output-available",
                    "input": {"kind": "html", "title": "页面", "content": "<p>华北 99.5</p>"},
                    "output": {
                        "artifact_id": str(page.id),
                        "version": 1,
                        "kind": "html",
                        "title": "页面",
                    },
                },
                text("订单 7 笔"),
            ],
        )
        await store.append_messages(s, session.id, None, [m1, m2])
        await store.save_query_runs(
            s,
            session.id,
            m2.id,
            [CapturedQuery("q1", REQUEST_A, ["refunds.region"], 2, False, LLM_TEXT)],
        )
        await store.append_messages(s, session.id, m2.id, [m3, m4])
        await store.save_query_runs(
            s, session.id, m4.id, [CapturedQuery("q2", REQUEST_B, ["orders.n"], 1, False, LLM_TEXT)]
        )
        return {
            "session": session.id,
            "m": [m1.id, m2.id, m3.id, m4.id],
            "report": report.id,
            "page": page.id,
        }

    return run_db(go)


def create(client, world, token=AUTHOR, **body):
    body = {"kind": "conversation", **body}
    return client.post(f"{API}/sessions/{world['session']}/shares", json=body, headers=auth(token))


def open_share(client, token: str, opener: str = OPENER):
    return client.post(f"{API}/shares/open", json={"token": token}, headers=auth(opener))


def artifact_of(client, token: str, artifact_id, opener: str = OPENER, version=None):
    body = {"token": token, "artifact_id": str(artifact_id)}
    if version is not None:
        body["version"] = version
    return client.post(f"{API}/shares/artifact", json=body, headers=auth(opener))


def app(mcp, platform):
    return build_app(Script(("text", "好")), mcp, platform_override=platform)


def texts(view: dict) -> list[str]:
    return [p["text"] for m in view["messages"] for p in m["parts"] if p["type"] == "text"]


def test_session_without_space_cannot_be_shared(mcp, platform):
    world = seed(space_id=None)
    with app(mcp, platform) as client:
        response = create(client, world, message_id=str(world["m"][1]))
    assert response.status_code == 400 and "较早的对话没有绑定空间，不能分享" in response.text


def test_cannot_share_someone_elses_session(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        assert create(client, world, token=OPENER).status_code == 404
        assert create(client, world, token=OTHER_TENANT).status_code == 404
        assert (
            client.get(
                f"{API}/sessions/{world['session']}/shares", headers=auth(OPENER)
            ).status_code
            == 404
        )


def test_a_share_needs_a_real_message_or_artifact_of_this_session(mcp, platform):
    world = seed()
    other = seed()
    with app(mcp, platform) as client:
        assert create(client, world, message_id=str(other["m"][1])).status_code == 404
        gone = create(
            client, world, kind="artifact", artifact_id=str(other["report"]), artifact_version=1
        )
        assert gone.status_code == 404
        bad_version = create(
            client, world, kind="artifact", artifact_id=str(world["report"]), artifact_version=9
        )
        assert bad_version.status_code in (400, 404)
        incomplete = create(client, world, kind="artifact")
        assert incomplete.status_code == 422


def test_author_can_choose_not_to_show_their_name(mcp, platform):

    world = seed()
    with app(mcp, platform) as client:
        hidden = create(client, world, hide_author=True)
        assert hidden.status_code == 201, hidden.text
        shown = create(client, world)
        view = open_share(client, hidden.json()["token"]).json()
        assert view["author_name"] == "" and view["show_text"] is True
        assert open_share(client, shown.json()["token"]).json()["author_name"] == "张三"
        listed = client.get(f"{API}/sessions/{world['session']}/shares", headers=auth(AUTHOR))
        flags = {r["id"]: r["hide_author"] for r in listed.json()}
        assert flags == {hidden.json()["id"]: True, shown.json()["id"]: False}
    row = run_db(lambda s: s.get(ShareRow, uuid.UUID(hidden.json()["id"])))
    assert row.author_name == "" and row.author_id


def test_same_scope_opener_sees_text_and_the_snapshot_only(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        made = create(client, world, message_id=str(world["m"][1]))
        assert made.status_code == 201, made.text
        opened = open_share(client, made.json()["token"])
    assert opened.status_code == 200, opened.text
    view = opened.json()
    assert view["show_text"] is True and view["kind"] == "conversation"
    assert view["title"] and view["author_name"] == "张三"

    assert texts(view) == ["9 月各区域退款额", BODY_NUMBER]
    assert [m["id"] for m in view["messages"]] == [str(i) for i in world["m"][:2]]
    assert view["text_written_at"]

    [(token, path, asked)] = [c for c in platform.calls if c[0] == OPENER]
    assert token == OPENER and path == f"/api/v1/spaces/{SPACE}/data-scope" and asked == ["model_a"]


def test_conversation_without_a_message_id_shares_up_to_the_current_end(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        made = create(client, world)
        view = open_share(client, made.json()["token"]).json()
    assert [m["id"] for m in view["messages"]] == [str(i) for i in world["m"]]
    assert sorted(platform.calls[0][2]) == ["model_a", "model_b"]


def test_narrower_scope_opener_gets_no_text_and_report_blocks_only(mcp, platform):
    world = seed()
    platform.scopes[OPENER] = {"model_a": "scope-narrow", "model_b": "scope-1"}
    with app(mcp, platform) as client:
        made = create(client, world)
        token = made.json()["token"]
        view = open_share(client, token).json()
        assert view["show_text"] is False
        assert texts(view) == []
        assert all(m["parts"] for m in view["messages"])
        assert BODY_NUMBER not in json.dumps(view, ensure_ascii=False)

        report = artifact_of(client, token, world["report"])
        assert report.status_code == 200, report.text
        content = report.json()["content"]
        assert "```chart" in content and "```table" in content
        assert "99.5" not in content and "结论" not in content and "区域报告" not in content

        page = artifact_of(client, token, world["page"])
        assert page.status_code == 403 and "你的数据范围不同" in page.text
        assert "99.5" not in page.text


def test_tool_inputs_that_hold_the_text_are_not_shared_either(mcp, platform):

    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        same = open_share(client, token).json()
        platform.scopes[OPENER] = {"model_a": None, "model_b": "scope-1"}
        narrow = open_share(client, token).json()
    assert same["show_text"] and not narrow["show_text"]
    for view in (same, narrow):
        dumped = json.dumps(view, ensure_ascii=False)
        assert "华北退款额 99.5" not in dumped and '"content"' not in dumped

    assert json.dumps(same, ensure_ascii=False).count("99.5") == 1
    assert "99.5" not in json.dumps(narrow, ensure_ascii=False)

    for view in (same, narrow):
        parts = [
            p for m in view["messages"] for p in m["parts"] if p["type"] == "tool-write_artifact"
        ]
        assert parts and all("artifact_id" in p["output"] and "input" not in p for p in parts)


def test_a_model_the_opener_may_not_use_means_no_text(mcp, platform):
    world = seed()
    platform.scopes[OPENER] = {"model_a": None, "model_b": None}
    platform.scopes[AUTHOR] = {"model_a": None, "model_b": None}
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        view = open_share(client, token).json()
    assert view["show_text"] is False


def test_artifact_share_covers_one_version_up_to_the_message_that_wrote_it(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        made = create(
            client, world, kind="artifact", artifact_id=str(world["report"]), artifact_version=1
        )
        assert made.status_code == 201, made.text
        token = made.json()["token"]
        view = open_share(client, token).json()
        assert view["kind"] == "artifact" and view["artifact"]["id"] == str(world["report"])
        assert view["artifact"]["version"] == 1

        assert texts(view) == [] and all(m["role"] == "assistant" for m in view["messages"])
        assert [p["type"] for m in view["messages"] for p in m["parts"]] == [
            "tool-cube_query",
            "tool-make_chart",
        ]

        assert platform.calls[0][2] == ["model_a"]
        body = artifact_of(client, token, world["report"])
        assert body.status_code == 200 and body.json()["content"] == REPORT

        assert artifact_of(client, token, world["page"]).status_code == 404
        assert artifact_of(client, token, world["report"], version=2).status_code == 404


def test_conversation_share_only_exposes_artifacts_that_appear_in_its_snapshot(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world, message_id=str(world["m"][1])).json()["token"]
        assert artifact_of(client, token, world["report"]).status_code == 200
        assert artifact_of(client, token, world["page"]).status_code == 404


def test_opener_who_cannot_read_the_space_gets_404(mcp, platform):
    world = seed()
    platform.no_space.add(OPENER)
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        assert open_share(client, token).status_code == 404
        assert artifact_of(client, token, world["report"]).status_code == 404


def plain_world() -> dict:

    async def go(s):
        session = await store.create_session(s, ME, SPACE)
        session.title = TITLE
        report = await store.create_artifact(
            s, session.id, "report", TITLE, "# 结论\n\n" + BODY_NUMBER
        )
        write = {
            "type": "tool-write_artifact",
            "toolCallId": "w1",
            "state": "output-available",
            "input": {"kind": "report", "title": TITLE, "content": BODY_NUMBER},
            "output": {
                "artifact_id": str(report.id),
                "version": 1,
                "kind": "report",
                "title": TITLE,
            },
        }
        messages = [
            msg("user", [text("帮我写个结论")]),
            msg("assistant", [write, text(BODY_NUMBER)]),
        ]
        await store.append_messages(s, session.id, None, messages)
        return {"session": session.id, "report": report.id}

    return run_db(go)


@pytest.mark.parametrize("queried", [True, False], ids=["with-query", "no-query"])
@pytest.mark.parametrize(
    "opener, allowed",
    [(AUTHOR, True), (OPENER, True), (ADMIN, True), (OUTSIDER, False), (SIGNUP, False)],
    ids=["author", "member", "admin", "outsider", "signup"],
)
def test_only_people_who_can_read_the_space_open_a_share(mcp, platform, opener, allowed, queried):

    world = seed() if queried else plain_world()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        opened = open_share(client, token, opener=opener)
        artifact = artifact_of(client, token, world["report"], opener=opener)
        unknown = open_share(client, "no-such-token", opener=opener)
    if not allowed:
        assert opened.status_code == artifact.status_code == 404
        same = ("code", "message")
        assert [opened.json()["error"][k] for k in same] == [
            unknown.json()["error"][k] for k in same
        ]
        assert TITLE not in opened.text + artifact.text and BODY_NUMBER not in opened.text
        return
    assert opened.status_code == 200 and artifact.status_code == 200, opened.text
    if not queried:
        assert opened.json()["show_text"] is True and BODY_NUMBER in texts(opened.json())


def test_other_tenant_gets_404(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        assert open_share(client, token, opener=OTHER_TENANT).status_code == 404
        assert artifact_of(client, token, world["report"], opener=OTHER_TENANT).status_code == 404
    assert not [c for c in platform.calls if c[0] == OTHER_TENANT]


def test_unknown_token_is_404_and_needs_a_login(mcp, platform):
    with app(mcp, platform) as client:
        assert open_share(client, "nope").status_code == 404
        anonymous = client.post(f"{API}/shares/open", json={"token": "nope"})
        assert anonymous.status_code == 401


def test_revoked_share_is_404(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        made = create(client, world).json()
        assert open_share(client, made["token"]).status_code == 200
        assert client.delete(f"{API}/shares/{made['id']}", headers=auth(OPENER)).status_code == 404
        assert client.delete(f"{API}/shares/{made['id']}", headers=auth(AUTHOR)).status_code == 204
        assert open_share(client, made["token"]).status_code == 404
        assert artifact_of(client, made["token"], world["report"]).status_code == 404


def test_deleting_the_conversation_ends_its_shares(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        assert (
            client.delete(f"{API}/sessions/{world['session']}", headers=auth(AUTHOR)).status_code
            == 204
        )
        assert open_share(client, token).status_code == 404


def test_a_hidden_conversation_under_compliance_hold_ends_its_shares_too(mcp, platform):

    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]

        async def hide(s):
            from datetime import datetime

            from shuzi_assistant.models import SessionRow

            await s.execute(
                update(SessionRow)
                .where(SessionRow.id == world["session"])
                .values(hidden_at=datetime.now(timezone.utc))
            )

        run_db(hide)
        assert open_share(client, token).status_code == 404


def test_author_scope_is_frozen_at_share_time(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        assert open_share(client, token).json()["show_text"] is True

        platform.scopes[AUTHOR] = {"model_a": "scope-narrow", "model_b": "scope-narrow"}
        assert open_share(client, token).json()["show_text"] is True
        platform.scopes[OPENER] = {"model_a": "scope-narrow", "model_b": "scope-narrow"}
        assert open_share(client, token).json()["show_text"] is False
        platform.scopes[OPENER] = {"model_a": "scope-1", "model_b": "scope-1"}
        assert open_share(client, token).json()["show_text"] is True


def test_shared_view_never_contains_llm_text(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        view = open_share(client, token)
        listed = client.get(f"{API}/sessions/{world['session']}/shares", headers=auth(AUTHOR))
        artifact = artifact_of(client, token, world["report"])
    for response in (view, listed, artifact):
        assert LLM_TEXT not in response.text


def test_reasoning_parts_are_never_shared(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        same = open_share(client, token).json()
        platform.scopes[OPENER] = {"model_a": "scope-narrow", "model_b": "scope-narrow"}
        narrow = open_share(client, token).json()
    for view in (same, narrow):
        assert THINKING not in json.dumps(view, ensure_ascii=False)
        assert not [p for m in view["messages"] for p in m["parts"] if p["type"] == "reasoning"]


def test_the_authors_feedback_and_internals_are_not_in_the_shared_view(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        rated = client.put(
            f"{API}/sessions/{world['session']}/messages/{world['m'][1]}/feedback",
            json={"rating": "down", "reason": "wrong_number", "comment": "SECRET-COMMENT"},
            headers=auth(AUTHOR),
        )
        assert rated.status_code == 200
        token = create(client, world).json()["token"]
        view = open_share(client, token)
    assert "SECRET-COMMENT" not in view.text and "wrong_number" not in view.text
    assert all(m.get("feedback") is None for m in view.json()["messages"])


def test_opening_counts_and_creating_revoking_are_audited(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        made = create(client, world).json()
        token, share_id = made["token"], made["id"]
        assert open_share(client, token).status_code == 200
        platform.scopes[OPENER] = {"model_a": "scope-narrow", "model_b": "scope-1"}
        assert open_share(client, token).status_code == 200
        assert open_share(client, "bad-token").status_code == 404
        assert artifact_of(client, token, world["report"]).status_code == 200
        listed = client.get(
            f"{API}/sessions/{world['session']}/shares", headers=auth(AUTHOR)
        ).json()
        assert client.delete(f"{API}/shares/{share_id}", headers=auth(AUTHOR)).status_code == 204
        after = client.get(f"{API}/sessions/{world['session']}/shares", headers=auth(AUTHOR)).json()
    [row] = listed
    assert row["id"] == share_id and row["open_count"] == 2 and row["last_opened_at"]
    assert row["kind"] == "conversation" and row["revoked_at"] is None
    assert after[0]["revoked_at"]

    async def audit(s):
        rows = await s.scalars(select(ConfigAuditRow).where(ConfigAuditRow.target == share_id))
        return [(r.action, r.actor_id, r.detail) for r in rows]

    actions = run_db(audit)
    assert sorted(a for a, _, _ in actions) == ["share.create", "share.revoke"]
    assert all(
        actor == "u1" and detail["session_id"] == str(world["session"])
        for _, actor, detail in actions
    )
    assert {d["kind"] for _, _, d in actions} == {"conversation"}


def test_the_token_is_not_accepted_in_the_url(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        for method in ("GET", "POST"):
            for path in (
                f"/shares/{token}",
                f"/shares/open/{token}",
                f"/shares/open?token={token}",
            ):
                response = client.request(method, f"{API}{path}", headers=auth(OPENER))
                assert response.status_code in (404, 405, 422), (method, path)

    async def stored(s):
        rows = await s.scalars(select(ShareRow))
        return [r.token_hash for r in rows]

    [digest] = run_db(stored)
    assert digest != token and token not in digest and len(digest) == 64


def test_shares_of_a_session_are_listed_for_its_owner_only(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        create(client, world, message_id=str(world["m"][1]))
        create(client, world, kind="artifact", artifact_id=str(world["report"]), artifact_version=1)
        mine = client.get(f"{API}/sessions/{world['session']}/shares", headers=auth(AUTHOR)).json()
    assert [r["kind"] for r in mine] == ["artifact", "conversation"]
    assert mine[0]["artifact_id"] == str(world["report"]) and mine[0]["artifact_version"] == 1
    assert "token" not in json.dumps(mine)


def test_an_author_who_lost_the_space_cannot_share(mcp, platform):
    world = seed()
    platform.no_space.add(AUTHOR)
    with app(mcp, platform) as client:
        response = create(client, world)
    assert response.status_code == 403


def test_a_conversation_without_queries_shares_text_freely(mcp, platform):

    async def go(s):
        session = await store.create_session(s, ME, SPACE)
        await store.append_messages(
            s, session.id, None, [msg("user", [text("你好")]), msg("assistant", [text("您好")])]
        )
        return session.id

    sid = run_db(go)
    with app(mcp, platform) as client:
        made = client.post(
            f"{API}/sessions/{sid}/shares", json={"kind": "conversation"}, headers=auth(AUTHOR)
        )
        view = open_share(client, made.json()["token"]).json()
    assert view["show_text"] is True and texts(view) == ["你好", "您好"]
    assert platform.calls == [] and platform.space_calls == [OPENER]


@pytest.mark.parametrize("down", [500, "connect"], ids=["platform-500", "unreachable"])
def test_a_share_without_queries_fails_closed_when_the_platform_is_down(mcp, platform, down):

    world = plain_world()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        platform.spaces_down = down
        opened = open_share(client, token)
        artifact = artifact_of(client, token, world["report"])
    for response in (opened, artifact):
        assert response.status_code == 502, response.text
        assert TITLE not in response.text and BODY_NUMBER not in response.text
    assert platform.space_calls == [OPENER, OPENER]


def test_a_version_written_after_the_snapshot_is_not_shared(mcp, platform):

    world = seed()

    async def newer(s):
        return await store.add_artifact_version(s, world["report"], "NEWER-VERSION-BODY 777")

    with app(mcp, platform) as client:
        made = create(client, world, message_id=str(world["m"][1]))
        token = made.json()["token"]
        assert run_db(newer) == 2
        default = artifact_of(client, token, world["report"])
        asked = artifact_of(client, token, world["report"], version=2)
    assert default.status_code == 200 and default.json()["version"] == 1
    assert "NEWER-VERSION-BODY" not in default.text
    assert asked.status_code == 404 and "NEWER-VERSION-BODY" not in asked.text


def test_titles_are_text_too_and_go_with_the_text(mcp, platform):

    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        same = open_share(client, token).json()
        same_artifact = artifact_of(client, token, world["report"]).json()
        platform.scopes[OPENER] = {"model_a": "scope-narrow", "model_b": "scope-1"}
        narrow = open_share(client, token).json()
        narrow_artifact = artifact_of(client, token, world["report"]).json()
        art_token = create(
            client, world, kind="artifact", artifact_id=str(world["report"]), artifact_version=1
        ).json()["token"]
        narrow_card = open_share(client, art_token).json()
    assert same["title"] == TITLE and same_artifact["title"] == "区域报告"
    for response in (narrow, narrow_artifact, narrow_card):
        dumped = json.dumps(response, ensure_ascii=False)
        assert "SECRET-TITLE" not in dumped and "区域报告" not in dumped, dumped
    assert narrow["title"] == "" and narrow_artifact["title"] == ""
    cards = [
        p["output"]
        for m in narrow["messages"]
        for p in m["parts"]
        if p["type"] == "tool-write_artifact"
    ]
    assert cards and all(c["title"] == "" and "artifact_id" in c for c in cards)
    assert narrow_card["artifact"]["title"] == ""


def test_text_written_into_charts_goes_with_the_text(mcp, platform):

    world = seed()
    with app(mcp, platform) as client:
        token = create(client, world).json()["token"]
        same = open_share(client, token).json()
        platform.scopes[OPENER] = {"model_a": "scope-narrow", "model_b": "scope-1"}
        narrow = open_share(client, token).json()

    def charts(view):
        return [
            p["input"]["chart"]
            for m in view["messages"]
            for p in m["parts"]
            if p["type"] == "tool-make_chart"
        ]

    same_dump = json.dumps(same, ensure_ascii=False)
    for secret in ("SECRET-CHART-TITLE", "SECRET-SUBTITLE", "SECRET-XTITLE", "SECRET-LITERAL"):
        assert secret in same_dump
    narrow_dump = json.dumps(narrow, ensure_ascii=False)
    assert "SECRET-" not in narrow_dump.replace("SECRET-LLM", "").replace("SECRET-TITLE", "")
    standard, custom = charts(narrow)
    assert standard["type"] == "column" and standard["x"] == "refunds.region"
    assert standard["y"] == [{"member": "refunds.amount"}]
    assert standard["style"] == {"number_format": "currency"}
    assert custom["type"] == "custom" and custom["spec"]["config"] == {
        "range": {"category": ["#1f77b4"]}
    }
    assert custom["spec"]["layer"][0]["mark"] == "bar"
    parts = [p for m in narrow["messages"] for p in m["parts"] if p["type"] == "tool-make_chart"]
    assert [p["input"]["query_id"] for p in parts] == ["q1", "q2"]


def test_a_query_part_without_its_input_still_counts_its_model(mcp, platform):

    platform.scopes[AUTHOR]["model_c"] = "scope-1"
    platform.scopes[OPENER]["model_c"] = "scope-narrow"

    async def go(s):
        session = await store.create_session(s, ME, SPACE)
        m1 = msg("user", [text("问")])
        bare = {k: v for k, v in query_part("q9", REQUEST_A).items() if k != "input"}
        m2 = msg("assistant", [bare, text("答 12.3")])
        await store.append_messages(s, session.id, None, [m1, m2])
        await store.save_query_runs(
            s,
            session.id,
            m2.id,
            [CapturedQuery("q9", {**REQUEST_A, "model_id": "model_c"}, ["x"], 1, False, "")],
        )
        return session.id

    sid = run_db(go)
    with app(mcp, platform) as client:
        made = client.post(
            f"{API}/sessions/{sid}/shares", json={"kind": "conversation"}, headers=auth(AUTHOR)
        )
        view = open_share(client, made.json()["token"]).json()
    assert [c[2] for c in platform.calls if c[0] == AUTHOR] == [["model_c"]]
    assert view["show_text"] is False and texts(view) == []


JOINED_A = {
    **REQUEST_A,
    "join": {
        "table": "tbl_targets",
        "on": [{"member": "refunds.region", "column": "region"}],
        "columns": ["target"],
    },
}


def seed_joined(part_request: dict | None, run_request: dict) -> uuid.UUID:

    async def go(s):
        session = await store.create_session(s, ME, SPACE)
        part = query_part("q1", part_request or {})
        if part_request is None:
            del part["input"]
        m1, m2 = (
            msg("user", [text("各区域退款和目标")]),
            msg("assistant", [part, text("华北 99.5")]),
        )
        await store.append_messages(s, session.id, None, [m1, m2])
        await store.save_query_runs(
            s, session.id, m2.id, [CapturedQuery("q1", run_request, ["x"], 1, False, "")]
        )
        return session.id

    return run_db(go)


def share_session(client, sid) -> str:
    made = client.post(
        f"{API}/sessions/{sid}/shares", json={"kind": "conversation"}, headers=auth(AUTHOR)
    )
    assert made.status_code == 201, made.text
    return made.json()["token"]


def test_a_joined_table_the_opener_cannot_use_means_no_text(mcp, platform):

    platform.tables[AUTHOR] = {"tbl_targets": "table:ok"}
    sid = seed_joined(JOINED_A, JOINED_A)
    with app(mcp, platform) as client:
        token = share_session(client, sid)
        denied = open_share(client, token).json()
        platform.tables[OPENER] = {"tbl_targets": "table:ok"}
        allowed = open_share(client, token).json()
    assert [t for t, tables in platform.table_calls if t == AUTHOR] == [AUTHOR]
    assert all(tables == ["tbl_targets"] for _, tables in platform.table_calls)
    assert denied["show_text"] is False and texts(denied) == []
    assert allowed["show_text"] is True and "华北 99.5" in texts(allowed)
    row = run_db(lambda s: s.scalar(select(ShareRow).where(ShareRow.session_id == sid)))
    assert row.table_ids == ["tbl_targets"] and row.author_table_scopes == {
        "tbl_targets": "table:ok"
    }


def test_a_joined_table_counts_even_when_only_the_stored_request_has_it(mcp, platform):

    platform.tables[AUTHOR] = {"tbl_targets": "table:ok"}
    sid = seed_joined(None, JOINED_A)
    with app(mcp, platform) as client:
        view = open_share(client, share_session(client, sid)).json()
    assert view["show_text"] is False and texts(view) == []


def test_the_author_who_cannot_use_the_table_shares_no_text_to_anyone(mcp, platform):

    sid = seed_joined(JOINED_A, JOINED_A)
    with app(mcp, platform) as client:
        token = share_session(client, sid)
        platform.tables[OPENER] = {"tbl_targets": "table:ok"}
        view = open_share(client, token).json()
    assert view["show_text"] is False


def test_shares_without_joins_do_not_ask_about_tables(mcp, platform):
    world = seed()
    with app(mcp, platform) as client:
        view = open_share(client, create(client, world).json()["token"]).json()
    assert view["show_text"] is True and platform.table_calls == []


TABLE_DESCRIBE_OUTPUT = {"columns": [{"name": "region", "examples": ["华北", "华东"]}], "rows": 9}
DATA_TOOL_CASES = {
    "table_describe": ({"table": "tbl_targets"}, TABLE_DESCRIBE_OUTPUT),
    "cube_values": (
        {"model_id": "model_c", "view": "refunds", "member": "refunds.region"},
        {"values": ["华北", "华东"], "truncated": False},
    ),
    "cube_profile": (
        {"model_id": "model_c", "view": "refunds"},
        {"time_dimensions": [{"member": "refunds.day", "min": "2026-01-01"}], "count": "9"},
    ),
    "cube_sql": (
        {**REQUEST_A, "model_id": "model_c"},
        {"sql": "SELECT ... WHERE region IN ($1)", "params": ["华北"]},
    ),
    "cube_sql_query": (
        {"model_id": "model_c", "sql": "SELECT region, MEASURE(amount) FROM refunds GROUP BY 1"},
        {"rows": [{"region": "华北", "amount": 99.5}], "row_count": 1},
    ),
}


def seed_tool(tool: str, args: dict | str, output: dict) -> uuid.UUID:

    async def go(s):
        session = await store.create_session(s, ME, SPACE)
        part = {
            "type": f"tool-{tool}",
            "toolCallId": "t1",
            "state": "output-available",
            "input": args,
            "output": output,
        }
        m1, m2 = msg("user", [text("这里面有什么")]), msg("assistant", [part, text("华北 99.5")])
        await store.append_messages(s, session.id, None, [m1, m2])
        return session.id

    return run_db(go)


def grant(platform: Platform, token: str, tool: str, scope: str | None) -> None:

    if tool == "table_describe":
        platform.tables[token] = {"tbl_targets": "table:ok"} if scope else {}
    else:
        platform.scopes[token]["model_c"] = scope


@pytest.mark.parametrize("as_json_string", [False, True], ids=["object", "json-string"])
@pytest.mark.parametrize("tool", sorted(DATA_TOOL_CASES))
def test_data_tools_other_than_queries_count_their_model_or_table(
    mcp, platform, tool, as_json_string
):

    args, output = DATA_TOOL_CASES[tool]
    grant(platform, AUTHOR, tool, "scope-1")
    sid = seed_tool(tool, json.dumps(args) if as_json_string else args, output)
    with app(mcp, platform) as client:
        token = share_session(client, sid)
        grant(platform, OPENER, tool, None if tool == "table_describe" else "scope-narrow")
        denied = open_share(client, token).json()
        grant(platform, OPENER, tool, "scope-1")
        allowed = open_share(client, token).json()
    dumped = json.dumps(denied, ensure_ascii=False)
    assert denied["show_text"] is False and texts(denied) == []
    assert "华北" not in dumped and f"tool-{tool}" not in dumped
    assert allowed["show_text"] is True and "华北 99.5" in texts(allowed)
    row = run_db(lambda s: s.scalar(select(ShareRow).where(ShareRow.session_id == sid)))
    if tool == "table_describe":
        assert row.table_ids == ["tbl_targets"] and row.model_ids == []
    else:
        assert row.model_ids == ["model_c"] and row.author_scopes == {"model_c": "scope-1"}


def test_tools_that_only_read_definitions_do_not_count_their_model(mcp, platform):

    sid = seed_tool("cube_get_metadata", {"model_id": "model_c"}, {"views": []})
    platform.scopes[OPENER]["model_c"] = None
    with app(mcp, platform) as client:
        view = open_share(client, share_session(client, sid)).json()
    assert view["show_text"] is True and platform.calls == []


def test_a_query_whose_input_was_stored_as_a_json_string_still_counts(mcp, platform):

    platform.tables[AUTHOR] = {"tbl_targets": "table:ok"}
    sid = seed_joined(None, {**REQUEST_A, "model_id": "model_c"})

    async def as_string(s):
        rows = await store.messages_by_id(s, sid)
        for row in rows.values():
            if row.role == "assistant":
                part = query_part("q1", JOINED_A)
                part["input"] = json.dumps(JOINED_A)
                row.parts = [part, text("华北 99.5")]

    run_db(as_string)
    with app(mcp, platform) as client:
        token = share_session(client, sid)
        view = open_share(client, token).json()
    row = run_db(lambda s: s.scalar(select(ShareRow).where(ShareRow.session_id == sid)))
    assert row.model_ids == ["model_a", "model_c"] and row.table_ids == ["tbl_targets"]
    assert view["show_text"] is False


@pytest.mark.parametrize("tool", sorted(DATA_TOOL_CASES))
def test_old_shares_are_tightened_too(mcp, platform, tool):

    args, output = DATA_TOOL_CASES[tool]
    for token in (AUTHOR, OPENER):
        grant(platform, token, tool, "scope-1")
    sid = seed_tool(tool, args, output)
    with app(mcp, platform) as client:
        token = share_session(client, sid)
        assert open_share(client, token).json()["show_text"] is True

        async def as_before_the_fix(s):
            await s.execute(
                update(ShareRow)
                .where(ShareRow.session_id == sid)
                .values(model_ids=[], author_scopes={}, table_ids=[], author_table_scopes={})
            )

        run_db(as_before_the_fix)
        view = open_share(client, token).json()
    assert view["show_text"] is False and texts(view) == []
    assert "华北" not in json.dumps(view, ensure_ascii=False)


def test_old_shares_of_plain_queries_are_not_affected(mcp, platform):

    world = seed()
    with app(mcp, platform) as client:
        view = open_share(client, create(client, world).json()["token"]).json()
    assert view["show_text"] is True and BODY_NUMBER in texts(view)


PRIVATE_CASES = {
    "load_memory": ({"title": "SECRET-MEMORY-TITLE"}, "SECRET-MEMORY-BODY 华北只算直营店"),
    "office_read": (
        {"file_id": "f-1", "range": "A1:B2"},
        {"text": "SECRET-OFFICE-CELL 华北 99.5"},
    ),
    "report_get": ({"kind": "chart", "code": "refunds"}, {"definition": "SECRET-REPORT-FILTER"}),
}


def seed_private(state: str) -> uuid.UUID:

    async def go(s):
        session = await store.create_session(s, ME, SPACE)
        parts = []
        for i, (tool, (args, output)) in enumerate(sorted(PRIVATE_CASES.items())):
            part = {"type": f"tool-{tool}", "toolCallId": f"p{i}", "state": state, "input": args}
            if state == "output-available":
                part["output"] = output
            else:
                part["errorText"] = f"读不到：{args} SECRET-ERROR"
            parts.append(part)
        m1, m2 = msg("user", [text("按我的口径看看")]), msg("assistant", [*parts, text("好的")])
        await store.append_messages(s, session.id, None, [m1, m2])
        return session.id

    return run_db(go)


@pytest.mark.parametrize("state", ["output-available", "output-error"])
def test_memory_office_and_report_outputs_are_never_shared(mcp, platform, state):

    sid = seed_private(state)
    with app(mcp, platform) as client:
        view = open_share(client, share_session(client, sid)).json()
        own = client.get(f"{API}/sessions/{sid}", headers=auth(AUTHOR)).json()
    assert view["show_text"] is True and "好的" in texts(view)
    dumped = json.dumps(view, ensure_ascii=False)
    assert "SECRET" not in dumped
    shared = {p["type"]: p for m in view["messages"] for p in m["parts"]}
    for tool, (args, _) in PRIVATE_CASES.items():
        part = shared[f"tool-{tool}"]
        assert part["state"] == state and "output" not in part and "errorText" not in part
        assert ("input" not in part) if tool == "load_memory" else part["input"] == args
    mine = json.dumps(own, ensure_ascii=False)
    assert ("SECRET-MEMORY-BODY" if state == "output-available" else "SECRET-ERROR") in mine


def test_source_query_rows_and_sql_are_never_shared() -> None:

    from shuzi_assistant.share_store import public_parts

    part = {
        "type": "tool-source_query",
        "toolCallId": "c1",
        "state": "output-available",
        "input": {"sql": "SELECT * FROM t WHERE phone = '13800000000'"},
        "output": {"rows": [["13800000000"]]},
        "errorText": "13800000000",
    }
    assert "13800000000" not in str(public_parts([part], show_text=True))
    assert public_parts([part], show_text=False) == []
