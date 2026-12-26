from __future__ import annotations

import uuid

import pytest

from shuzi_assistant import store
from shuzi_assistant.auth import Principal
from shuzi_assistant.types import CapturedQuery, NewMessage

pytestmark = pytest.mark.integration


def who(user: str = "u1", tenant: str = "default") -> Principal:
    return Principal(tenant_id=tenant, actor_id=user, role="viewer", display_name=user, token="t")


def text_message(text: str, role: str = "user") -> NewMessage:
    return NewMessage(id=uuid.uuid4(), role=role, parts=[{"type": "text", "text": text}])


async def test_session_is_scoped_to_owner(db):
    async with db.session() as s:
        created = await store.create_session(s, who("u1"))
    async with db.session() as s:
        assert (await store.get_session(s, who("u1"), created.id)) is not None
        assert (await store.get_session(s, who("u2"), created.id)) is None
        assert (await store.get_session(s, who("u1", tenant="t2"), created.id)) is None


async def test_append_builds_tree_and_branch_follows_head(db):
    async with db.session() as s:
        session = await store.create_session(s, who())
        [root] = await store.append_messages(s, session.id, None, [text_message("问题")])
        [first] = await store.append_messages(
            s, session.id, root.id, [text_message("答一", "assistant")]
        )
        [second] = await store.append_messages(
            s, session.id, root.id, [text_message("答二", "assistant")]
        )
    async with db.session() as s:
        branch = await store.get_branch(s, session.id)
        assert [m.id for m in branch] == [root.id, second.id]
        refreshed = await store.get_session(s, who(), session.id)
        assert refreshed is not None and refreshed.head_message_id == second.id
        assert first.id not in [m.id for m in branch]


async def test_list_orders_by_last_message_and_hides_archived(db):
    async with db.session() as s:
        a = await store.create_session(s, who())
        b = await store.create_session(s, who())
        c = await store.create_session(s, who())
        await store.append_messages(s, a.id, None, [text_message("甲")])
        await store.append_messages(s, b.id, None, [text_message("乙")])
        await store.set_archived(s, who(), c.id, True)
    async with db.session() as s:
        live = await store.list_sessions(s, who(), q=None, archived=False)
        assert [x.id for x in live] == [b.id, a.id]
        archived = await store.list_sessions(s, who(), q=None, archived=True)
        assert [x.id for x in archived] == [c.id]
        assert await store.list_sessions(s, who("u2"), q=None, archived=False) == []


async def test_query_run_roundtrip_and_isolation(db):
    run = CapturedQuery(
        query_id="call_1",
        request={"model_id": "m"},
        columns=["v.amount"],
        row_count=3,
        truncated=False,
        llm_text='{"data":[]}',
    )
    async with db.session() as s:
        one = await store.create_session(s, who())
        other = await store.create_session(s, who())
        await store.save_query_runs(s, one.id, None, [run])
    async with db.session() as s:
        found = await store.get_query_runs(s, one.id, ["call_1", "call_9"])
        assert list(found) == ["call_1"]
        assert found["call_1"].llm_text == '{"data":[]}' and found["call_1"].row_count == 3
        assert await store.get_query_runs(s, other.id, ["call_1"]) == {}


async def test_search_chinese_substring_in_title_and_message(db):
    async with db.session() as s:
        titled = await store.create_session(s, who())
        await store.rename_session(s, who(), titled.id, "上月营收对比")
        spoken = await store.create_session(s, who())
        await store.append_messages(s, spoken.id, None, [text_message("华东区回款情况怎么样")])
    async with db.session() as s:
        assert [x.id for x in await store.list_sessions(s, who(), q="营收", archived=False)] == [
            titled.id
        ]
        assert [x.id for x in await store.list_sessions(s, who(), q="回款", archived=False)] == [
            spoken.id
        ]
        assert await store.list_sessions(s, who(), q="不存在", archived=False) == []

        assert await store.list_sessions(s, who(), q="%", archived=False) == []


async def test_busy_lock_is_exclusive_until_released_or_expired(db):
    async with db.session() as s:
        session = await store.create_session(s, who())
    async with db.session() as s:
        assert await store.try_acquire_busy(s, session.id) is True
    async with db.session() as s:
        assert await store.try_acquire_busy(s, session.id) is False
    async with db.session() as s:
        await store.release_busy(s, session.id)
    async with db.session() as s:
        assert await store.try_acquire_busy(s, session.id, seconds=-1) is True
    async with db.session() as s:
        assert await store.try_acquire_busy(s, session.id) is True


async def test_nul_characters_cannot_break_persisting(db):

    nul = "a\x00b"
    async with db.session() as s:
        session = await store.create_session(s, who())
        [row] = await store.append_messages(
            s,
            session.id,
            None,
            [
                NewMessage(
                    id=uuid.uuid4(),
                    role="assistant",
                    parts=[{"type": "text", "text": nul}, {"type": "x", "input": {"k": [nul]}}],
                )
            ],
        )
        await store.save_query_runs(
            s,
            session.id,
            row.id,
            [CapturedQuery("q1", {"m": nul}, [nul], 1, False, f"行：{nul}")],
        )
    async with db.session() as s:
        [message] = await store.get_branch(s, session.id)
        [run] = (await store.get_query_runs(s, session.id, ["q1"])).values()
    assert message.parts[0]["text"] == "a�b" and message.parts[1]["input"]["k"] == ["a�b"]
    assert "\x00" not in message.search_text
    assert run.llm_text == "行：a�b" and run.request == {"m": "a�b"}
