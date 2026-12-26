from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest

from shuzi_assistant import memory_store
from shuzi_assistant.models import MessageRow, SessionRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, run_db, stored

pytestmark = pytest.mark.integration
APPLY = "/api/v1/assistant/memories/apply"
OK = {"Authorization": "Bearer tok-ok"}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def save(body="销售额含税", title="销售口径"):
    async def go(s):
        row, _ = await memory_store.save_work(
            s,
            "default",
            "u1",
            memory_id=None,
            title=title,
            description="讲销售口径",
            body=body,
            bindings=[],
            note="",
            source={"via": "settings"},
            actor_id="u1",
        )
        return row.id

    return run_db(go)


def versions(memory_id):
    async def go(s):
        pair = await memory_store.get(s, "default", "u1", memory_id)
        return await memory_store.versions(s, pair[0]) if pair else []

    return run_db(go)


def propose(client, sid, change, call_id="call_1"):

    step = ("tool", "propose_memory", {"summary": "记下来", "change": change}, call_id)
    client.app.state.model_factory = lambda *_: Script(step, ("text", "")).model()
    assert post(client, submit(sid, "记住")[0]).status_code == 200
    messages, _, _ = stored(sid)
    for message in reversed(messages):
        for part in message.parts:
            if part["type"] == "tool-propose_memory" and part["state"] == "output-available":
                return message.id, part["toolCallId"]
    raise AssertionError("没有提议")


def apply(client, sid, message_id, call_id, headers=OK, **extra):
    body = {"session_id": str(sid), "message_id": str(message_id), "call_id": call_id, **extra}
    return client.post(APPLY, json=body, headers=headers)


APPEND = {"action": "update", "title": "销售口径", "ops": [{"op": "append", "text": "不含运费"}]}


def test_apply_writes_a_version_with_the_chat_as_source(mcp):
    mid = save()
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)
        done = apply(client, sid, message_id, call_id)
    assert done.status_code == 200, done.text
    result = done.json()
    assert result["status"] == "applied" and result["memory"]["body"] == "销售额含税\n不含运费"
    latest = versions(mid)[0]
    assert latest.version == 2 and latest.source == {
        "via": "chat",
        "session_id": str(sid),
        "message_id": str(message_id),
    }


def test_create_binds_to_the_conversations_space_and_delete_removes(mcp):
    sid = new_session(space_id="s1")
    create = {
        "action": "create",
        "title": "图表偏好",
        "description": "画图时用",
        "body": "趋势用折线",
        "bind": [{"kind": "model", "code": "demo_sales"}],
    }
    with build_app(Script(("text", "")), mcp) as client:
        made = apply(client, sid, *propose(client, sid, create)).json()
        assert made["status"] == "applied"
        assert made["memory"]["bindings"] == [
            {"space_id": "s1", "kind": "model", "code": "demo_sales"}
        ]
        gone = apply(client, sid, *propose(client, sid, {"action": "delete", "title": "图表偏好"}))
        assert gone.json()["status"] == "applied" and gone.json()["memory"] is None
        listed = client.get("/api/v1/assistant/memories", headers=OK).json()
    assert listed["work"] == []


def test_approving_twice_writes_one_version(mcp):
    mid = save()
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)
        assert apply(client, sid, message_id, call_id).json()["status"] == "applied"
        again = apply(client, sid, message_id, call_id).json()
    assert again["status"] == "already"
    assert len(versions(mid)) == 2


@pytest.mark.parametrize("ids", ["new", "stored_before"])
def test_same_call_id_in_two_messages_are_separate_proposals(mcp, ids):

    mid = save()
    sid = new_session(space_id="s1")
    second_change = {
        "action": "update",
        "title": "销售口径",
        "ops": [{"op": "append", "text": "按月"}],
    }
    with build_app(Script(("text", "")), mcp) as client:
        first = propose(client, sid, APPEND)
        second = propose(client, sid, second_change)
        assert first[1] == "call_1" != second[1] and first[0] != second[0]
        if ids == "stored_before":
            new_id = second[1]

            async def as_stored_before(s):
                row = await s.get(MessageRow, second[0])
                row.parts = [
                    {**p, "toolCallId": "call_1"} if p.get("toolCallId") == new_id else p
                    for p in row.parts
                ]
                await s.commit()

            run_db(as_stored_before)
            second = (second[0], "call_1")

        done = apply(client, sid, *second).json()
        assert done["status"] == "applied" and done["memory"]["body"] == "销售额含税\n按月"
        done = apply(client, sid, *first).json()
        assert done["status"] == "applied"
        assert done["memory"]["body"] == "销售额含税\n按月\n不含运费"
        assert [apply(client, sid, *card).json()["status"] for card in (first, second)] == [
            "already",
            "already",
        ]
    latest, earlier, _ = versions(mid)
    assert latest.source["message_id"] == str(first[0])
    assert earlier.source["message_id"] == str(second[0])


def test_changed_since_proposal_is_conflict_for_replace_but_append_applies(mcp):
    mid = save()
    sid = new_session(space_id="s1")
    replace = {
        "action": "update",
        "title": "销售口径",
        "ops": [{"op": "replace_text", "old": "含税", "new": "不含税"}],
    }
    with build_app(Script(("text", "")), mcp) as client:
        replacing = propose(client, sid, replace)
        appending = propose(client, sid, APPEND)

        changed = client.put(
            f"/api/v1/assistant/memories/{mid}",
            json={"title": "销售口径", "description": "讲销售口径", "body": "销售额按发票金额"},
            headers=OK,
        )
        assert changed.status_code == 200
        assert apply(client, sid, *replacing).json()["status"] == "conflict"
        assert apply(client, sid, *appending).json()["status"] == "applied"
    assert versions(mid)[0].body == "销售额按发票金额\n不含运费"


def test_unchanged_but_unappliable_is_invalid(mcp):

    save(body="销售额含税")
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)

        async def tamper(s):

            live = await s.get(MessageRow, message_id)
            parts = [dict(p) for p in live.parts]
            for part in parts:
                if part.get("toolCallId") == call_id:
                    part["input"] = {
                        "summary": "x",
                        "change": {
                            "action": "update",
                            "title": "销售口径",
                            "ops": [{"op": "replace_text", "old": "没有这段", "new": "y"}],
                        },
                    }
            live.parts = parts

        run_db(tamper)
        assert apply(client, sid, message_id, call_id).json()["status"] == "invalid"


def test_user_edited_body_is_what_gets_written_and_still_scanned(mcp):
    mid = save()
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)
        secret = apply(client, sid, message_id, call_id, body="key sk-" + "a1" * 12)
        assert secret.status_code == 422 and "API 密钥" in secret.text
        edited = apply(client, sid, message_id, call_id, body="销售额含税，不含运费和税").json()
    assert edited["status"] == "applied" and edited["memory"]["body"] == "销售额含税，不含运费和税"
    assert versions(mid)[0].body == "销售额含税，不含运费和税"


def test_hidden_session_proposals_cannot_be_applied(mcp):
    save()
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)

        async def hide(s):
            (await s.get(SessionRow, sid)).hidden_at = datetime.now(timezone.utc)

        run_db(hide)
        assert apply(client, sid, message_id, call_id).status_code == 404


def test_someone_elses_session_or_a_missing_part_is_not_found(mcp):
    save()
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)
        other = apply(
            client, sid, message_id, call_id, headers={"Authorization": "Bearer tok-other"}
        )
        assert other.status_code == 404
        assert apply(client, sid, message_id, "call_9").status_code == 404
        assert apply(client, sid, uuid.uuid4(), call_id).status_code == 404


def test_turned_off_memory_refuses_to_apply(mcp):
    save()
    sid = new_session(space_id="s1")
    with build_app(Script(("text", "")), mcp) as client:
        message_id, call_id = propose(client, sid, APPEND)
        client.put(
            "/api/v1/assistant/config/settings",
            json={"memory_enabled": False},
            headers={"Authorization": "Bearer tok-admin"},
        )
        assert apply(client, sid, message_id, call_id).status_code == 422


def test_the_first_row_of_a_turn_finds_a_proposal_stored_in_a_later_row(mcp):

    from shuzi_assistant import store
    from shuzi_assistant.types import NewMessage

    mid = save()
    sid = new_session(space_id="s1")
    part = {
        "type": "tool-propose_memory",
        "toolCallId": "call_1",
        "state": "output-available",
        "input": {"summary": "记下", "change": APPEND},
        "output": {"proposed": True, "base_version": 1},
    }

    async def build(s):
        user, first, second = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
        await store.append_messages(
            s,
            sid,
            None,
            [
                NewMessage(id=user, role="user", parts=[{"type": "text", "text": "记住"}]),
                NewMessage(id=first, role="assistant", parts=[{"type": "text", "text": "好"}]),
                NewMessage(id=second, role="assistant", parts=[part]),
            ],
        )
        return user, first

    user, first = run_db(build)
    with build_app(Script(("text", "")), mcp) as client:
        assert apply(client, sid, user, "call_1").status_code == 404, "用户消息不是助手的一轮"
        done = apply(client, sid, first, "call_1")
    assert done.status_code == 200 and done.json()["status"] == "applied", done.text
    assert versions(mid)[0].body == "销售额含税\n不含运费"
