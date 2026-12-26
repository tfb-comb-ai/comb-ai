from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select

from shuzi_assistant import store
from shuzi_assistant.models import MessageRow, SessionRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import AMOUNT, ME, QUERY, RESULT, build_app, new_session, post, run_db

pytestmark = pytest.mark.integration


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def submit(
    session_id, text: str, message_id: uuid.UUID | None = None, **extra
) -> tuple[dict, uuid.UUID]:
    mid = message_id or uuid.uuid4()
    body = {
        "id": str(session_id),
        "trigger": "submit-message",
        "messages": [{"id": str(mid), "role": "user", "parts": [{"type": "text", "text": text}]}],
        **{k: str(v) if isinstance(v, uuid.UUID) else v for k, v in extra.items()},
    }
    return body, mid


def regenerate(session_id, message_id: uuid.UUID) -> dict:
    return {"id": str(session_id), "trigger": "regenerate-message", "message_id": str(message_id)}


def rows(session_id) -> dict[uuid.UUID, MessageRow]:
    async def read(s):
        found = await s.scalars(select(MessageRow).where(MessageRow.session_id == session_id))
        return {m.id: m for m in found}

    return run_db(read)


def detail(client, session_id, token: str = "tok-ok") -> dict:
    return client.get(
        f"/api/v1/assistant/sessions/{session_id}", headers={"Authorization": f"Bearer {token}"}
    ).json()


def texts(branch: dict) -> list[str]:
    return [
        "".join(p.get("text", "") for p in m["parts"] if p["type"] == "text")
        for m in branch["messages"]
    ]


def switch(client, session_id, message_id, token: str = "tok-ok"):
    return client.put(
        f"/api/v1/assistant/sessions/{session_id}/head",
        json={"message_id": str(message_id)},
        headers={"Authorization": f"Bearer {token}"},
    )


def test_editing_a_user_message_makes_a_sibling_and_keeps_the_old_branch(mcp):
    sid = new_session()
    script = Script(("text", "答一"), ("text", "答二"))
    with build_app(script, mcp) as client:
        first, u1 = submit(sid, "问题甲")
        post(client, first)
        edited, u2 = submit(sid, "问题乙", edit_message_id=u1)
        assert post(client, edited).status_code == 200
        data = detail(client, sid)
        assert texts(data) == ["问题乙", "答二"]
        by_id = {m["id"]: m for m in data["messages"]}
        assert by_id[str(u2)]["parent_id"] is None
        assert by_id[str(u2)]["siblings"] == [str(u1), str(u2)]

        assert u1 in rows(sid)
        back = switch(client, sid, u1).json()
        assert texts(back) == ["问题甲", "答一"]


def test_regenerate_adds_a_second_reply_without_a_new_user_message(mcp):
    sid = new_session()
    script = Script(("text", "答一"), ("text", "答一·重新"))
    with build_app(script, mcp) as client:
        first, u1 = submit(sid, "问题甲")
        post(client, first)
        assert post(client, regenerate(sid, u1)).status_code == 200
        data = detail(client, sid)
        assert texts(data) == ["问题甲", "答一·重新"]
        reply = data["messages"][1]
        assert len(reply["siblings"]) == 2 and reply["id"] in reply["siblings"]
    all_rows = rows(sid)
    assert [m.role for m in all_rows.values()].count("user") == 1


def test_three_way_fork_lists_three_siblings_and_switching_follows_the_latest_leaf(mcp):
    sid = new_session()
    script = Script(("text", "一"), ("text", "二"), ("text", "三"))
    with build_app(script, mcp) as client:
        first, u1 = submit(sid, "问")
        post(client, first)
        post(client, regenerate(sid, u1))
        post(client, regenerate(sid, u1))
        data = detail(client, sid)
        assert texts(data) == ["问", "三"] and len(data["messages"][1]["siblings"]) == 3
        oldest = data["messages"][1]["siblings"][0]
        assert texts(switch(client, sid, oldest).json()) == ["问", "一"]


def test_continuing_after_switching_back_uses_only_that_branch(mcp):
    sid = new_session()
    script = Script(("text", "答一"), ("text", "答一·重新"), ("text", "好的"))
    with build_app(script, mcp) as client:
        first, u1 = submit(sid, "问题甲")
        post(client, first)
        post(client, regenerate(sid, u1))
        old = detail(client, sid)["messages"][1]["siblings"][0]
        switch(client, sid, old)
        follow, _ = submit(sid, "追问")
        post(client, follow)
    seen = " ".join(str(getattr(p, "content", "")) for m in script.received[-1] for p in m.parts)
    assert "答一" in seen and "追问" in seen and "重新" not in seen


def test_message_ids_from_other_sessions_or_users_are_404_and_write_nothing(mcp):
    mine = new_session()
    theirs = new_session(ME.__class__("default", "u2", "viewer", "李四", "t"))
    script = Script(("text", "答"))
    with build_app(script, mcp) as client:
        body, secret = submit(theirs, "对方的话")
        post(client, body, token="tok-other")
        before = len(rows(mine))
        for extra in ({"parent_message_id": secret}, {"edit_message_id": secret}):
            attempt, _ = submit(mine, "想往别人的分支里写", **extra)
            assert post(client, attempt).status_code == 404
        assert post(client, regenerate(mine, secret)).status_code == 404
        assert switch(client, mine, secret).status_code == 404
        assert switch(client, theirs, secret).status_code == 404
    assert len(rows(mine)) == before


def test_regenerating_from_a_non_user_message_is_rejected(mcp):
    sid = new_session()
    with build_app(Script(("text", "答")), mcp) as client:
        first, _ = submit(sid, "问")
        post(client, first)
        reply = next(m for m in rows(sid).values() if m.role == "assistant")
        assert post(client, regenerate(sid, reply.id)).status_code == 422


def test_a_reused_client_message_id_is_a_conflict_not_a_crash(mcp):
    sid = new_session()
    with build_app(Script(("text", "答")), mcp) as client:
        first, u1 = submit(sid, "问")
        assert post(client, first).status_code == 200
        again, _ = submit(sid, "再问", message_id=u1)
        assert post(client, again).status_code == 409

        ok, _ = submit(sid, "正常的")
        assert post(client, ok).status_code == 200


def test_switching_branch_while_generating_is_rejected_and_keeps_the_run_lock(mcp):
    sid = new_session()
    with build_app(Script(("text", "原答"), ("text", "新答")), mcp) as client:
        body, user_id = submit(sid, "问")
        post(client, body)
        post(client, regenerate(sid, user_id))
        branch = detail(client, sid)
        old = branch["messages"][1]["siblings"][0]

        async def acquire(s):
            assert await store.try_acquire_busy(s, sid)

        run_db(acquire)
        response = switch(client, sid, old)
        assert response.status_code == 409 and response.json()["error"]["code"] == "SESSION_BUSY"
        assert texts(detail(client, sid)) == ["问", "新答"]

        async def unlock(s):
            row = await s.get(SessionRow, sid)
            assert row.busy_until is not None
            await store.release_busy(s, sid)

        run_db(unlock)
        assert texts(switch(client, sid, old).json()) == ["问", "原答"]


def test_failed_branch_switch_releases_its_own_lock(mcp):
    sid = new_session()
    with build_app(Script(("text", "答")), mcp) as client:
        assert switch(client, sid, uuid.uuid4()).status_code == 404
        body, _ = submit(sid, "失败切分支后仍可继续")
        assert post(client, body).status_code == 200


@pytest.fixture
def mcp_with_data(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


def test_old_branch_query_results_survive_an_edit_and_are_replayed_after_switching_back(
    mcp_with_data,
):

    sid = new_session()
    script = Script(QUERY, ("text", "共两行"), ("text", "改后直接答"), ("text", "好"))
    with build_app(script, mcp_with_data) as client:
        first, u1 = submit(sid, "问题甲")
        post(client, first)
        edited, _ = submit(sid, "问题乙", edit_message_id=u1)
        post(client, edited)
        switch(client, sid, u1)
        follow, _ = submit(sid, "追问")
        assert post(client, follow).status_code == 200
    seen = " ".join(str(getattr(p, "content", "")) for m in script.received[-1] for p in m.parts)
    assert AMOUNT in seen and "追问" in seen
    assert "改后直接答" not in seen and "问题乙" not in seen
