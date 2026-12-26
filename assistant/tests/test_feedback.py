from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import func, select

from shuzi_assistant.auth import Principal
from shuzi_assistant.models import FeedbackRow, SessionRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import ME, build_app, new_session, payload, post, run_db, stored

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def answered(
    client, text: str = "各区域营收", token: str = "tok-ok", who: Principal = ME
) -> tuple[uuid.UUID, object, object]:

    sid = new_session(who)
    assert post(client, payload(sid, text), token=token).status_code == 200
    messages, _, _ = stored(sid)
    user = next(m for m in messages if m.role == "user")
    assistant = next(m for m in messages if m.role == "assistant")
    return sid, user, assistant


def put(client, sid, mid, body, token="tok-ok"):
    return client.put(
        f"{API}/sessions/{sid}/messages/{mid}/feedback", json=body, headers=auth(token)
    )


def delete(client, sid, mid, token="tok-ok"):
    return client.delete(f"{API}/sessions/{sid}/messages/{mid}/feedback", headers=auth(token))


def rows(sid) -> list[FeedbackRow]:
    async def read(s):
        return list(
            (await s.scalars(select(FeedbackRow).where(FeedbackRow.session_id == sid))).all()
        )

    return run_db(read)


def feedback_of(client, sid, mid, token="tok-ok"):
    detail = client.get(f"{API}/sessions/{sid}", headers=auth(token)).json()
    return next(m for m in detail["messages"] if m["id"] == str(mid))["feedback"]


def test_feedback_is_saved_with_the_answers_prompt_version_and_model(mcp):
    with build_app(Script(("text", "华东最高")), mcp) as client:
        sid, user, assistant = answered(client)
        response = put(
            client,
            sid,
            assistant.id,
            {"rating": "down", "reason": "wrong_number", "comment": "差了一位"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["rating"] == "down" and response.json()["reason"] == "wrong_number"
        [row] = rows(sid)

        assert assistant.prompt_version and assistant.prompt_version.startswith("builtin-")
        assert (row.prompt_version, row.llm_model) == (
            assistant.prompt_version,
            assistant.llm_model,
        )
        assert (row.tenant_id, row.user_id, row.comment) == ("default", "u1", "差了一位")

        assert feedback_of(client, sid, assistant.id)["comment"] == "差了一位"
        assert feedback_of(client, sid, user.id) is None


def test_down_then_up_overwrites_and_clears_reason(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        assert (
            put(
                client, sid, assistant.id, {"rating": "down", "reason": "slow", "comment": "慢"}
            ).status_code
            == 200
        )
        created = rows(sid)[0].created_at
        up = put(client, sid, assistant.id, {"rating": "up"})
        assert up.status_code == 200 and up.json()["reason"] is None and up.json()["comment"] == ""
        [row] = rows(sid)
        assert (row.rating, row.reason, row.comment) == ("up", None, "")
        assert row.created_at == created and row.updated_at >= created


def test_a_reason_on_a_thumbs_up_is_refused(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        assert put(client, sid, assistant.id, {"rating": "up", "reason": "slow"}).status_code == 422
        assert rows(sid) == []


def test_cannot_rate_someone_elses_message(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        assert (
            put(client, sid, assistant.id, {"rating": "up"}, token="tok-other").status_code == 404
        )
        assert delete(client, sid, assistant.id, token="tok-other").status_code == 404

        assert (
            put(client, sid, assistant.id, {"rating": "up"}, token="tok-same-id").status_code == 404
        )
        assert rows(sid) == []


def test_cannot_rate_a_user_message(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, user, _ = answered(client)
        assert put(client, sid, user.id, {"rating": "up"}).status_code == 400
        assert rows(sid) == []


def test_a_message_of_another_session_or_nowhere_is_not_found(mcp):
    with build_app(Script(("text", "好"), ("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        other = new_session()

        assert put(client, other, assistant.id, {"rating": "up"}).status_code == 404
        assert put(client, sid, uuid.uuid4(), {"rating": "up"}).status_code == 404


def test_a_session_hidden_by_compliance_hold_cannot_be_rated(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)

        async def hide(s):
            (await s.get(SessionRow, sid)).hidden_at = datetime.now(timezone.utc)

        run_db(hide)
        assert put(client, sid, assistant.id, {"rating": "up"}).status_code == 404


def test_delete_withdraws_feedback(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        put(client, sid, assistant.id, {"rating": "down", "reason": "other"})
        assert feedback_of(client, sid, assistant.id)["rating"] == "down"
        assert delete(client, sid, assistant.id).status_code == 204
        assert rows(sid) == [] and feedback_of(client, sid, assistant.id) is None
        assert delete(client, sid, assistant.id).status_code == 204


def test_deleting_the_session_removes_its_feedback(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        put(client, sid, assistant.id, {"rating": "up"})
        assert client.delete(f"{API}/sessions/{sid}", headers=auth()).status_code == 204

        async def count(s):
            return await s.scalar(select(func.count()).select_from(FeedbackRow))

        assert run_db(count) == 0


def test_feedback_follows_the_branch_it_was_given_on(mcp):

    with build_app(Script(("text", "第一版"), ("text", "第二版")), mcp) as client:
        sid, user, first = answered(client)
        put(client, sid, first.id, {"rating": "down", "reason": "other"})
        regenerate = {"id": str(sid), "trigger": "regenerate-message", "message_id": str(user.id)}
        assert post(client, regenerate).status_code == 200
        messages, _, _ = stored(sid)
        second = next(m for m in messages if m.role == "assistant" and m.id != first.id)
        assert feedback_of(client, sid, second.id) is None
        assert [r.message_id for r in rows(sid)] == [first.id]


def test_withdrawing_through_another_session_leaves_the_feedback_alone(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        put(client, sid, assistant.id, {"rating": "up"})
        other = new_session()
        assert delete(client, other, assistant.id).status_code == 204
        assert [r.message_id for r in rows(sid)] == [assistant.id]


OTHER_TENANT = Principal("other", "u3", "viewer", "他租户用户", "tok-viewer2")


def admin_list(client, token="tok-admin", **params):
    return client.get(f"{API}/admin/feedback", params=params, headers=auth(token))


def test_admin_lists_feedback_of_own_tenant_only(mcp):
    with build_app(Script(("text", "好"), ("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        put(
            client,
            sid,
            assistant.id,
            {"rating": "down", "reason": "wrong_number", "comment": "差一位"},
        )
        foreign_sid, _, foreign = answered(client, token="tok-viewer2", who=OTHER_TENANT)
        put(client, foreign_sid, foreign.id, {"rating": "up"}, token="tok-viewer2")

        mine = admin_list(client)
        assert mine.status_code == 200, mine.text
        [row] = mine.json()
        assert row["session_id"] == str(sid) and row["message_id"] == str(assistant.id)
        assert (row["user_id"], row["rating"], row["reason"]) == ("u1", "down", "wrong_number")
        assert row["question"] == "各区域营收" and row["comment"] == "差一位"
        assert row["prompt_version"] == assistant.prompt_version

        [theirs] = admin_list(client, token="tok-admin2").json()
        assert theirs["session_id"] == str(foreign_sid) and theirs["user_id"] == "u3"


def test_admin_feedback_filters_by_reason_and_version(mcp):
    with build_app(Script(("text", "好"), ("text", "好"), ("text", "好")), mcp) as client:
        a_sid, _, a = answered(client, "问一")
        b_sid, _, b = answered(client, "问二")
        c_sid, _, c = answered(client, "问三")
        put(client, a_sid, a.id, {"rating": "down", "reason": "slow"})
        put(client, b_sid, b.id, {"rating": "down", "reason": "wrong_number"})
        put(client, c_sid, c.id, {"rating": "up"})

        async def retag(s):
            row = await s.get(FeedbackRow, c.id)
            row.prompt_version, row.llm_model = "builtin-9.t0.u0", "旧模型"

        run_db(retag)
        questions = lambda rows: sorted(r["question"] for r in rows)  # noqa: E731
        assert questions(admin_list(client).json()) == ["问一", "问三", "问二"]
        assert questions(admin_list(client, rating="down").json()) == ["问一", "问二"]
        assert questions(admin_list(client, reason="slow").json()) == ["问一"]
        assert questions(admin_list(client, prompt_version="builtin-9.t0.u0").json()) == ["问三"]
        assert questions(admin_list(client, llm_model="旧模型").json()) == ["问三"]
        assert admin_list(client, rating="down", reason="other").json() == []
        assert admin_list(client, rating="meh").status_code == 422


def test_non_admin_cannot_list_feedback(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client)
        put(client, sid, assistant.id, {"rating": "up"})
        assert admin_list(client, token="tok-ok").status_code == 403
        assert admin_list(client, token="tok-other").status_code == 403


def test_admin_feedback_list_truncates_question_and_comment(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        sid, _, assistant = answered(client, "问" * 300)
        put(client, sid, assistant.id, {"rating": "down", "reason": "other", "comment": "评" * 500})
        [row] = admin_list(client).json()
        assert row["question"] == "问" * 80 and row["comment"] == "评" * 80
        assert client.get(f"{API}/admin/access-log", headers=auth("tok-admin")).json() == []


def test_admin_feedback_is_newest_first_and_pages(mcp):
    with build_app(Script(("text", "好"), ("text", "好"), ("text", "好")), mcp) as client:
        for name in ("先", "中", "后"):
            sid, _, message = answered(client, name)
            put(client, sid, message.id, {"rating": "up"})
        assert [r["question"] for r in admin_list(client).json()] == ["后", "中", "先"]
        assert [r["question"] for r in admin_list(client, limit=1, offset=1).json()] == ["中"]
        assert admin_list(client, limit=201).status_code == 422
