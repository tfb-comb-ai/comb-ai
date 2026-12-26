from __future__ import annotations

import pytest
from sqlalchemy import select

from shuzi_assistant import memory_store
from shuzi_assistant.memory_store import MemoryConflictError, MemoryRejectedError
from shuzi_assistant.models import ConfigAuditRow, MemoryVersionRow

pytestmark = pytest.mark.integration
SETTINGS = {"via": "settings"}


async def work(s, title="口径", body="金额用万元", owner="u1", tenant="t1", **kw):
    return await memory_store.save_work(
        s,
        tenant,
        owner,
        memory_id=kw.get("memory_id"),
        title=title,
        description=kw.get("description", "讲口径，问金额时用"),
        body=body,
        bindings=kw.get("bindings", []),
        note="",
        source=SETTINGS,
        actor_id=owner,
    )


async def test_work_notes_have_limits_and_unique_titles(db):
    async with db.session() as s:
        for i in range(memory_store.WORK_LIMIT):
            await work(s, title=f"说明{i}")
        with pytest.raises(MemoryRejectedError, match="30"):
            await work(s, title="第三十一份")
    async with db.session() as s:
        await work(s, title="说明0", owner="u3")
    async with db.session() as s:
        with pytest.raises(MemoryConflictError):
            await work(s, title="说明0", owner="u3")
    async with db.session() as s:
        with pytest.raises(MemoryRejectedError, match="8000"):
            await work(s, title="长的", body="字" * (memory_store.BODY_LIMIT + 1), owner="u2")
        with pytest.raises(MemoryRejectedError, match="标题"):
            await work(s, title="", owner="u2")
        with pytest.raises(MemoryRejectedError, match="绑定"):
            binding = {"space_id": "s1", "kind": "model", "code": "m"}
            await work(s, title="绑太多", owner="u2", bindings=[binding] * 11)


async def test_secrets_are_rejected_without_echoing_them(db):

    secret = "sk-" + "a1" * 12
    async with db.session() as s:
        with pytest.raises(MemoryRejectedError) as caught:
            await work(s, body=f"调接口用 {secret}")
        assert "API 密钥" in str(caught.value) and secret not in str(caught.value)
        with pytest.raises(MemoryRejectedError):
            await memory_store.save_general(
                s, "t1", "u1", body=secret, note="", source=SETTINGS, actor_id="u1"
            )


async def test_one_general_note_per_person_and_each_save_is_a_version(db):
    async with db.session() as s:
        first, _ = await memory_store.save_general(
            s, "t1", "u1", body="用中文", note="", source=SETTINGS, actor_id="u1"
        )
        again, version = await memory_store.save_general(
            s, "t1", "u1", body="用中文，简短", note="改短", source=SETTINGS, actor_id="u1"
        )
        assert again.id == first.id and again.current_version == 2 and version.note == "改短"
        assert len(await memory_store.versions(s, again)) == 2
        with pytest.raises(MemoryRejectedError, match="4000"):
            await memory_store.save_general(
                s, "t1", "u1", body="字" * 4001, note="", source=SETTINGS, actor_id="u1"
            )


async def test_rollback_saves_the_old_text_as_a_new_version(db):
    async with db.session() as s:
        row, _ = await work(s, body="v1")
        await work(s, body="v2", memory_id=row.id)
        back, version = await memory_store.rollback(
            s, "t1", "u1", row.id, 1, actor_id="u1", source={"via": "rollback"}
        )
        assert back.current_version == 3 and version.body == "v1"
        assert version.source == {"via": "rollback", "from_version": 1}


async def test_other_tenant_or_owner_sees_nothing(db):
    async with db.session() as s:
        row, _ = await work(s)
        assert await memory_store.get(s, "t2", "u1", row.id) is None
        assert await memory_store.get(s, "t1", "u2", row.id) is None
        assert await memory_store.list_work(s, "t2", "u1") == []
        assert await memory_store.get(s, "t1", "u1", row.id) is not None


async def test_delete_removes_versions_and_every_write_is_audited(db):
    async with db.session() as s:
        row, _ = await work(s)
        await memory_store.set_enabled(s, "t1", "u1", row.id, False, actor_id="u1")
        assert await memory_store.delete(s, "t1", "u1", row.id, actor_id="u1") is True
        assert await memory_store.delete(s, "t1", "u1", row.id, actor_id="u1") is False
        left = await s.scalars(select(MemoryVersionRow).where(MemoryVersionRow.memory_id == row.id))
        assert list(left) == []
        actions = [r.action for r in await s.scalars(select(ConfigAuditRow))]
        assert sorted(actions) == ["memory.delete", "memory.enable", "memory.save"]
        audit = (await s.scalars(select(ConfigAuditRow))).first()
        assert "金额用万元" not in str(audit.detail), "审计里不放正文"


async def test_mark_used_counts_and_stamps(db):
    async with db.session() as s:
        row, _ = await work(s)
        await memory_store.mark_used(s, [row.id])
        await memory_store.mark_used(s, [row.id])
        fresh, _ = await memory_store.get(s, "t1", "u1", row.id)
        assert fresh.use_count == 2 and fresh.last_used_at is not None
