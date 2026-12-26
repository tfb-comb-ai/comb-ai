from __future__ import annotations

import json
import uuid

import pytest
from sqlalchemy import func, select

from shuzi_assistant import store
from shuzi_assistant.auth import Principal
from shuzi_assistant.models import MessageRow, SessionRow
from shuzi_assistant.types import NewMessage
from tests.support.scripted_model import Script
from tests.test_chat import ME, build_app, new_session, run_db
from tests.test_skills import mcp  # noqa: F401

API = "/api/v1/assistant/sessions"
AUTH = {"Authorization": "Bearer tok-ok"}
MARK = "[[carried-summary]]"


def text(t: str) -> list[dict]:
    return [{"type": "text", "text": t}]


def seed(sid: uuid.UUID, chain: list[tuple[str, str]], parent: uuid.UUID | None = None):

    async def go(s):
        ids = []
        previous = parent
        for role, words in chain:
            [row] = await store.append_messages(
                s, sid, previous, [NewMessage(id=uuid.uuid4(), role=role, parts=text(words))]
            )
            ids.append(row.id)
            previous = row.id
        return ids

    return run_db(go)


def transcript(script: Script) -> str:
    return "\n".join(str(getattr(p, "content", "")) for m in script.received[-1] for p in m.parts)


def sessions_of(principal: Principal = ME) -> int:
    async def count(s):
        return await s.scalar(select(func.count()).where(SessionRow.user_id == principal.actor_id))

    return run_db(count)


@pytest.mark.integration
def test_fork_starts_a_new_session_with_a_summary_of_the_branch_up_to_the_message(mcp):  # noqa: F811
    sid = new_session(space_id="sp-1")
    _u1, a1, _u2, _a2 = seed(
        sid,
        [
            ("user", "问华东"),
            ("assistant", "华东 100"),
            ("user", "再问华南"),
            ("assistant", "华南 50"),
        ],
    )
    script = Script(("text", "【摘要】用户在看华东，100"))
    with build_app(script, mcp) as client:
        response = client.post(f"{API}/{sid}/fork", json={"message_id": str(a1)}, headers=AUTH)
        assert response.status_code == 201, response.text
        fork = response.json()
        detail = client.get(f"{API}/{fork['id']}", headers=AUTH).json()
        other = client.post(
            f"{API}/{sid}/fork",
            json={"message_id": str(a1)},
            headers={"Authorization": "Bearer tok-other"},
        )
    said = transcript(script)
    assert "问华东" in said and "华东 100" in said and "华南" not in said
    assert fork["space_id"] == "sp-1" and fork["title"].endswith("（另开）")
    [first] = detail["messages"]
    body = first["parts"][0]["text"]
    assert first["role"] == "user" and body.startswith(MARK)
    meta = json.loads(body.split("\n", 1)[0][len(MARK) :])
    assert meta["session_id"] == str(sid) and meta["message_id"] == str(a1)
    assert body.split("\n", 1)[1] == "【摘要】用户在看华东，100"
    assert other.status_code == 404


@pytest.mark.integration
def test_carry_summarizes_only_the_abandoned_part(mcp):  # noqa: F811
    sid = new_session()
    u1, a1 = seed(sid, [("user", "问华东"), ("assistant", "华东 100")])
    old_q, _old_a = seed(sid, [("user", "按月拆开"), ("assistant", "1 月 30")], parent=a1)
    _new_q, new_a = seed(sid, [("user", "换成华南"), ("assistant", "华南 50")], parent=a1)
    script = Script(("text", "【要点】按月拆开看过，1 月 30"))
    with build_app(script, mcp) as client:
        response = client.post(
            f"{API}/{sid}/carry",
            json={"from_message_id": str(old_q), "to_message_id": str(new_a)},
            headers=AUTH,
        )
    assert response.status_code == 200, response.text
    said = transcript(script)
    assert "按月拆开" in said and "1 月 30" in said
    assert "问华东" not in said and "换成华南" not in said, "只摘要离开的那段"
    messages = response.json()["messages"]
    carried = messages[-1]
    assert carried["parent_id"] == str(new_a) and carried["role"] == "user"
    assert carried["parts"][0]["text"].startswith(MARK)
    assert [m["id"] for m in messages[:-1]][-1] == str(new_a)
    assert u1 is not None


@pytest.mark.integration
def test_summary_failure_creates_nothing(mcp):  # noqa: F811
    sid = new_session()
    _u, a1 = seed(sid, [("user", "问"), ("assistant", "答")])
    _q2, a2 = seed(sid, [("user", "另一个问法"), ("assistant", "另一个答")], parent=_u)
    before = sessions_of()
    with build_app(Script(("boom", "upstream exploded")), mcp) as client:
        fork = client.post(f"{API}/{sid}/fork", json={"message_id": str(a1)}, headers=AUTH)
        carry = client.post(
            f"{API}/{sid}/carry",
            json={"from_message_id": str(a1), "to_message_id": str(a2)},
            headers=AUTH,
        )
    assert fork.status_code == 502 and carry.status_code == 502
    assert "exploded" not in fork.text
    assert sessions_of() == before

    async def count(s):
        return await s.scalar(select(func.count()).where(MessageRow.session_id == sid))

    assert run_db(count) == 4


@pytest.mark.integration
def test_fork_on_a_reply_takes_the_whole_turn(mcp):  # noqa: F811

    sid = new_session()
    _u1, a1_first, _a1_last, _u2, _a2 = seed(
        sid,
        [
            ("user", "问华东"),
            ("assistant", "（查询中）"),
            ("assistant", "华东 100"),
            ("user", "再问华南"),
            ("assistant", "华南 50"),
        ],
    )
    script = Script(("text", "【摘要】"))
    with build_app(script, mcp) as client:
        response = client.post(
            f"{API}/{sid}/fork", json={"message_id": str(a1_first)}, headers=AUTH
        )
    assert response.status_code == 201
    said = transcript(script)
    assert "华东 100" in said and "华南" not in said


@pytest.mark.integration
def test_fork_copies_the_attachments_of_the_carried_branch_into_the_new_session(mcp):  # noqa: F811

    from shuzi_assistant import attachment_store
    from shuzi_assistant.models import AttachmentRow

    sid = new_session()

    async def make(s):
        made = []
        for name in ("营收.xlsx", "之后.xlsx"):
            row = await attachment_store.create(
                s,
                ME,
                sid,
                name=name,
                media_type="text/plain",
                data=name.encode(),
                text=f"<excel>{name}</excel>",
                thumbnail="data:image/png;base64,AAAA",
                kind="document",
                source="upload",
            )
            made.append(row.id)
        return made

    carried, later = run_db(make)

    def ref(i):
        return {"type": "data-attachment", "data": {"id": str(i), "name": "x"}}

    async def messages(s):
        ids, previous = [], None
        for role, parts in (
            ("user", [*text("看附件"), ref(carried)]),
            ("assistant", text("华东 100")),
            ("user", [*text("再看这个"), ref(later)]),
        ):
            [row] = await store.append_messages(
                s, sid, previous, [NewMessage(id=uuid.uuid4(), role=role, parts=parts)]
            )
            ids.append(row.id)
            previous = row.id
        return ids

    _u1, a1, _u2 = run_db(messages)
    with build_app(Script(("text", "【摘要】")), mcp) as client:
        fork = client.post(f"{API}/{sid}/fork", json={"message_id": str(a1)}, headers=AUTH).json()
        detail = client.get(f"{API}/{fork['id']}", headers=AUTH).json()
        listed = client.get(f"{API}/{fork['id']}/attachments", headers=AUTH).json()
        [first] = detail["messages"]
        assert first["parts"][0]["text"].startswith(MARK)
        [part] = [p for p in first["parts"] if p["type"] == "data-attachment"]
        assert [a["name"] for a in listed] == ["营收.xlsx"]
        assert part["data"]["id"] == listed[0]["id"] != str(carried)
        raw = client.get(f"{API}/{fork['id']}/attachments/{listed[0]['id']}/raw", headers=AUTH)
        assert raw.content == "营收.xlsx".encode()
        got = client.get(f"{API}/{fork['id']}/attachments/{listed[0]['id']}/text", headers=AUTH)
        assert got.json() == {"text": "<excel>营收.xlsx</excel>"}

    async def originals(s):
        return await s.scalar(
            select(func.count()).select_from(AttachmentRow).where(AttachmentRow.session_id == sid)
        )

    assert run_db(originals) == 2
