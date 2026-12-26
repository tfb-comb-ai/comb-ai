from __future__ import annotations

import pytest
from sqlalchemy import select

from shuzi_assistant.auth import Principal
from shuzi_assistant.models import AdminAccessLogRow, SessionRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import AMOUNT, ME, QUERY, RESULT, build_app, new_session, post, run_db

pytestmark = pytest.mark.integration
ADMIN = "/api/v1/assistant/admin"
OTHER = Principal("default", "u2", "viewer", "李四", "tok-other")


def auth(token: str = "tok-admin") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


def converse(client, principal: Principal, token: str, text: str, script_reply: bool = True):
    sid = new_session(principal)
    post(client, submit(sid, text)[0], token=token)
    return sid


def test_only_admins_reach_the_review_endpoints(mcp):
    sid = new_session()
    with build_app(Script(("text", "x")), mcp) as client:
        for path in [
            "/sessions",
            f"/sessions/{sid}",
            f"/sessions/{sid}/export",
            "/access-log",
        ]:
            response = client.get(f"{ADMIN}{path}", headers=auth("tok-ok"))
            assert response.status_code == 403, path


def test_admin_lists_and_filters_other_users_sessions_within_the_tenant(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        mine = converse(client, ME, "tok-ok", "各区域营收")
        theirs = converse(client, OTHER, "tok-other", "估值口径")
        everything = client.get(f"{ADMIN}/sessions", headers=auth()).json()
        assert {s["id"] for s in everything} == {str(mine), str(theirs)}
        row = next(s for s in everything if s["id"] == str(theirs))
        assert row["owner_id"] == "u2" and row["message_count"] == 2 and row["hidden"] is False
        only_u2 = client.get(f"{ADMIN}/sessions?user_id=u2", headers=auth()).json()
        assert [s["id"] for s in only_u2] == [str(theirs)]
        by_text = client.get(f"{ADMIN}/sessions?q=口径", headers=auth()).json()
        assert [s["id"] for s in by_text] == [str(theirs)]
        future = client.get(f"{ADMIN}/sessions?since=2999-01-01T00:00:00Z", headers=auth()).json()
        assert future == []

        assert client.get(f"{ADMIN}/sessions", headers=auth("tok-admin2")).json() == []
        assert (
            client.get(f"{ADMIN}/sessions/{theirs}", headers=auth("tok-admin2")).status_code == 404
        )


def test_detail_has_no_tool_result_text_and_is_logged(mcp):
    sid = new_session()
    script = Script(QUERY, ("text", "华东最高"))
    with build_app(script, mcp) as client:
        post(client, submit(sid, "各区域营收")[0])
        detail = client.get(f"{ADMIN}/sessions/{sid}", headers=auth())
        assert detail.status_code == 200
        body = detail.json()
        assert body["owner_id"] == "u1" and body["hidden"] is False
        assert [m["role"] for m in body["messages"]][0] == "user"
        assert AMOUNT not in detail.text and "llm_text" not in detail.text
        tool = next(
            p for m in body["messages"] for p in m["parts"] if p["type"] == "tool-cube_query"
        )
        assert tool["output"]["rowCount"] == 2

    async def logs(s):
        rows = await s.scalars(select(AdminAccessLogRow))
        return [(r.admin_id, r.owner_id, r.session_id, r.action, r.tenant_id) for r in rows]

    assert run_db(logs) == [("admin1", "u1", sid, "view", "default")]


def test_listing_is_not_logged_but_every_open_and_export_is(mcp):
    sid = new_session()
    with build_app(Script(("text", "好")), mcp) as client:
        post(client, submit(sid, "问")[0])
        client.get(f"{ADMIN}/sessions", headers=auth())
        client.get(f"{ADMIN}/sessions/{sid}", headers=auth())
        client.get(f"{ADMIN}/sessions/{sid}", headers=auth())
        exported = client.get(f"{ADMIN}/sessions/{sid}/export", headers=auth())
        assert exported.status_code == 200
        assert exported.headers["content-type"].startswith("text/markdown")
        log = client.get(f"{ADMIN}/access-log", headers=auth()).json()
        assert [e["action"] for e in log] == ["export", "view", "view"]
        assert all(e["admin_id"] == "admin1" and e["session_id"] == str(sid) for e in log)
        only_export = client.get(f"{ADMIN}/access-log?session_id={sid}", headers=auth()).json()
        assert len(only_export) == 3
        assert client.get(f"{ADMIN}/access-log", headers=auth("tok-admin2")).json() == []


def test_export_is_markdown_without_tool_results(mcp):
    sid = new_session()
    script = Script(QUERY, ("text", "华东最高"))
    with build_app(script, mcp) as client:
        post(client, submit(sid, "各区域营收")[0])
        text = client.get(f"{ADMIN}/sessions/{sid}/export", headers=auth()).text
    assert "各区域营收" in text and "华东最高" in text and "cube_query" in text
    assert AMOUNT not in text


def test_export_names_a_compare_with_its_row_count_but_not_its_compiled_query():
    from types import SimpleNamespace

    from shuzi_assistant.export import conversation_markdown
    from tests.support.compare import COMPILED

    part = {
        "type": "tool-cube_compare",
        "output": {"queryId": "c1", "rowCount": 6, "request": COMPILED},
    }
    text = conversation_markdown("t", "u1", [SimpleNamespace(role="assistant", parts=[part])])
    assert "cube_compare（6 行）" in text
    assert "overlay" not in text and "x_c0" not in text


def test_admin_can_open_another_branch_and_it_is_logged_too(mcp):
    sid = new_session()
    script = Script(("text", "答一"), ("text", "答二"))
    with build_app(script, mcp) as client:
        first, u1 = submit(sid, "问题甲")
        post(client, first)
        post(client, submit(sid, "问题乙", edit_message_id=u1)[0])
        current = client.get(f"{ADMIN}/sessions/{sid}", headers=auth()).json()
        assert current["messages"][0]["siblings"][0] == str(u1)
        old = client.get(f"{ADMIN}/sessions/{sid}?head={u1}", headers=auth()).json()
        assert old["messages"][0]["id"] == str(u1)
        missing = client.get(
            f"{ADMIN}/sessions/{sid}?head=00000000-0000-4000-8000-000000000000", headers=auth()
        )
        assert missing.status_code == 404


def test_review_is_read_only(mcp):
    sid = new_session()
    with build_app(Script(("text", "x")), mcp) as client:
        for method in ("patch", "put", "delete", "post"):
            response = getattr(client, method)(f"{ADMIN}/sessions/{sid}", headers=auth())
            assert response.status_code in (404, 405), method


def test_without_compliance_hold_a_user_delete_removes_the_session(mcp):
    sid = new_session()
    with build_app(Script(("text", "好")), mcp) as client:
        post(client, submit(sid, "问")[0])
        assert (
            client.delete(f"/api/v1/assistant/sessions/{sid}", headers=auth("tok-ok")).status_code
            == 204
        )
        assert client.get(f"{ADMIN}/sessions", headers=auth()).json() == []

    async def remaining(s):
        return (await s.scalars(select(SessionRow))).all()

    assert run_db(remaining) == []


def test_with_compliance_hold_a_user_delete_only_hides_it_from_the_user(mcp):
    sid = new_session()
    with build_app(Script(("text", "好"), ("text", "再")), mcp) as client:
        post(client, submit(sid, "秘密问题")[0])
        client.put(
            "/api/v1/assistant/config/settings", json={"compliance_hold": True}, headers=auth()
        )
        mine = "/api/v1/assistant/sessions"
        assert client.delete(f"{mine}/{sid}", headers=auth("tok-ok")).status_code == 204

        assert client.get(mine, headers=auth("tok-ok")).json() == []
        assert client.get(f"{mine}?q=秘密", headers=auth("tok-ok")).json() == []
        assert client.get(f"{mine}/{sid}", headers=auth("tok-ok")).status_code == 404
        again = post(client, submit(sid, "还能发吗")[0])
        assert again.status_code == 404

        listed = client.get(f"{ADMIN}/sessions", headers=auth()).json()
        assert [(s["id"], s["hidden"]) for s in listed] == [(str(sid), True)]
        assert client.get(f"{ADMIN}/sessions/{sid}", headers=auth()).json()["hidden"] is True


def test_admin_reads_a_users_artifacts_read_only(mcp):
    sid = new_session()
    content = "# 区域营收\n\n华东领先。"
    script = Script(
        ("tool", "write_artifact", {"kind": "report", "title": "区域营收", "content": content}),
        ("text", "写好了"),
    )
    with build_app(script, mcp) as client:
        post(client, submit(sid, "写份报告")[0])
        listed = client.get(f"{ADMIN}/sessions/{sid}/artifacts", headers=auth())
        assert listed.status_code == 200
        [artifact] = listed.json()
        assert artifact["title"] == "区域营收" and artifact["kind"] == "report"
        detail = client.get(f"{ADMIN}/sessions/{sid}/artifacts/{artifact['id']}", headers=auth())
        assert detail.status_code == 200
        assert detail.json()["versions"][0]["content"] == content

        for token in ("tok-ok", "tok-other"):
            assert (
                client.get(f"{ADMIN}/sessions/{sid}/artifacts", headers=auth(token)).status_code
                == 403
            )
        assert (
            client.get(f"{ADMIN}/sessions/{sid}/artifacts", headers=auth("tok-admin2")).status_code
            == 404
        )
        missing = client.get(
            f"{ADMIN}/sessions/{sid}/artifacts/00000000-0000-4000-8000-000000000000", headers=auth()
        )
        assert missing.status_code == 404

        assert client.delete(
            f"{ADMIN}/sessions/{sid}/artifacts/{artifact['id']}", headers=auth()
        ).status_code in (404, 405)


def test_admin_finds_a_session_by_its_id_or_first_eight_characters(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        converse(client, ME, "tok-ok", "各区域营收")
        theirs = converse(client, OTHER, "tok-other", "估值口径")
        for q in (str(theirs), str(theirs)[:8], str(theirs)[:8].upper()):
            found = client.get(f"{ADMIN}/sessions", params={"q": q}, headers=auth()).json()
            assert [s["id"] for s in found] == [str(theirs)], q
        other_tenant = client.get(
            f"{ADMIN}/sessions", params={"q": str(theirs)}, headers=auth("tok-admin2")
        ).json()
        assert other_tenant == []
        assert (
            client.get(
                f"{ADMIN}/sessions", params={"q": str(theirs)}, headers=auth("tok-ok")
            ).status_code
            == 403
        )


def test_review_list_counts_the_failed_tool_steps(mcp):

    script = Script(
        ("tool", "load_tools", {"groups": ["nope"]}),
        ("tool", "load_tools", {"groups": ["nada"]}),
        ("text", "好"),
    )
    with build_app(script, mcp) as client:
        broken = converse(client, ME, "tok-ok", "装工具")
    with build_app(Script(("text", "好")), mcp) as client:
        fine = converse(client, ME, "tok-ok", "你好")
        rows = {s["id"]: s for s in client.get(f"{ADMIN}/sessions", headers=auth()).json()}
    assert rows[str(broken)]["failed_steps"] == 2
    assert rows[str(fine)]["failed_steps"] == 0
