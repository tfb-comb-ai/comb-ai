from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select, update

from shuzi_assistant import config_store, file_store
from shuzi_assistant.auth import Principal
from shuzi_assistant.db import Database
from shuzi_assistant.models import ArtifactRow, ConfigAuditRow, SessionRow
from shuzi_assistant.retention import purge_expired, purge_hidden_files
from tests.conftest import TEST_URL
from tests.test_chat import new_session, run_db

pytestmark = pytest.mark.integration
NOW = datetime(2026, 10, 18, 12, 0, tzinfo=timezone.utc)
ADMIN = Principal("default", "admin1", "admin", "管理员", "t")
OTHER_ADMIN = Principal("other", "admin2", "admin", "他租户管理员", "t")


def aged(session_id: uuid.UUID, days: int, **extra) -> None:
    async def go(s):
        await s.execute(
            update(SessionRow)
            .where(SessionRow.id == session_id)
            .values(last_message_at=NOW - timedelta(days=days), **extra)
        )

    run_db(go)


def set_retention(principal: Principal, days: int | None) -> None:
    async def go(s):
        await config_store.put_settings(s, principal, {"retention_days": days}, 6)

    run_db(go)


def purge() -> dict[str, int]:
    import asyncio

    async def go():
        db = Database(TEST_URL)
        try:
            return await purge_expired(db, now=NOW)
        finally:
            await db.dispose()

    return asyncio.run(go())


def ids() -> set[uuid.UUID]:
    async def go(s):
        return set((await s.scalars(select(SessionRow.id))).all())

    return run_db(go)


def test_only_expired_sessions_of_tenants_with_a_retention_are_deleted(clean_database):
    old, fresh = new_session(), new_session()
    hidden_old = new_session()
    other_tenant = new_session(Principal("other", "u9", "viewer", "x", "t"))
    forever = new_session(Principal("third", "u8", "viewer", "x", "t"))
    aged(old, 100)
    aged(fresh, 10)
    aged(hidden_old, 200, hidden_at=NOW - timedelta(days=150))
    aged(other_tenant, 500)
    aged(forever, 500)
    set_retention(ADMIN, 90)
    result = purge()
    assert result == {"default": 2}
    assert ids() == {fresh, other_tenant, forever}

    async def audit(s):
        rows = await s.scalars(
            select(ConfigAuditRow).where(ConfigAuditRow.action == "retention.purge")
        )
        return [(r.tenant_id, r.actor_id, r.detail["count"]) for r in rows]

    assert run_db(audit) == [("default", "system", 2)]


def test_running_twice_is_harmless_and_a_zero_count_is_not_logged(clean_database):
    old = new_session()
    aged(old, 100)
    set_retention(ADMIN, 30)
    assert purge() == {"default": 1}
    assert purge() == {}
    assert ids() == set()


def test_each_tenant_uses_its_own_retention(clean_database):
    mine = new_session()
    theirs = new_session(Principal("other", "u9", "viewer", "x", "t"))
    aged(mine, 40)
    aged(theirs, 40)
    set_retention(ADMIN, 30)
    set_retention(OTHER_ADMIN, 60)
    assert purge() == {"default": 1}
    assert ids() == {theirs}


def test_a_session_that_is_generating_right_now_is_left_alone(clean_database):
    busy = new_session()
    aged(busy, 100, busy_until=NOW + timedelta(minutes=5))
    set_retention(ADMIN, 30)
    assert purge() == {}
    assert ids() == {busy}


def test_unreferenced_attachments_older_than_a_day_are_deleted(clean_database):

    import asyncio

    from sqlalchemy import update as sa_update

    from shuzi_assistant import attachment_store, store
    from shuzi_assistant.models import AttachmentRow
    from shuzi_assistant.retention import purge_orphan_attachments
    from shuzi_assistant.types import NewMessage
    from tests.test_chat import ME

    sid, other = new_session(), new_session()

    async def seed(s):
        made = {}
        for name in ("used", "orphan", "fresh", "elsewhere"):
            row = await attachment_store.create(
                s,
                ME,
                sid,
                name=name,
                media_type="text/plain",
                data=b"x",
                text="t",
                thumbnail=None,
                kind="document",
                source="upload",
            )
            made[name] = row.id
        old = NOW - timedelta(hours=25)
        await s.execute(
            sa_update(AttachmentRow).where(AttachmentRow.id != made["fresh"]).values(created_at=old)
        )
        await s.execute(
            sa_update(AttachmentRow)
            .where(AttachmentRow.id == made["fresh"])
            .values(created_at=NOW - timedelta(hours=23))
        )

        def ref(name):
            return [{"type": "data-attachment", "data": {"id": str(made[name]), "name": name}}]

        await store.append_messages(
            s, sid, None, [NewMessage(id=uuid.uuid4(), role="user", parts=ref("used"))]
        )

        await store.append_messages(
            s, other, None, [NewMessage(id=uuid.uuid4(), role="user", parts=ref("elsewhere"))]
        )
        return made

    made = run_db(seed)

    async def go():
        db = Database(TEST_URL)
        try:
            return await purge_orphan_attachments(db, now=NOW), await purge_orphan_attachments(
                db, now=NOW
            )
        finally:
            await db.dispose()

    assert asyncio.run(go()) == (2, 0)

    async def left(s):
        return set((await s.scalars(select(AttachmentRow.id))).all())

    assert run_db(left) == {made["used"], made["fresh"]}


def _file(owner: Principal, sid: uuid.UUID | None = None) -> uuid.UUID:
    async def go(s):
        row = await file_store.create_file(s, owner, "sp1", "销售", "{}", source="import")
        if sid is not None:
            await file_store.link(s, sid, row.id)
        return row.id

    return run_db(go)


def _files() -> set[uuid.UUID]:
    async def go(s):
        return set(
            (await s.scalars(select(ArtifactRow.id).where(ArtifactRow.kind == "office"))).all()
        )

    return run_db(go)


def test_purging_a_conversation_keeps_the_files_it_referenced(clean_database):

    set_retention(ADMIN, 30)
    old = new_session(ADMIN)
    fid = _file(ADMIN, old)
    aged(old, 31)
    assert purge() == {"default": 1}
    assert old not in ids()
    assert fid in _files()


def test_hidden_files_are_purged_after_retention_days(clean_database):

    set_retention(ADMIN, 30)
    gone, kept, alive = _file(ADMIN), _file(ADMIN), _file(ADMIN)
    forever = _file(OTHER_ADMIN)

    async def hide(s):
        for fid, days in ((gone, 31), (kept, 29), (forever, 400)):
            await s.execute(
                update(ArtifactRow)
                .where(ArtifactRow.id == fid)
                .values(hidden_at=NOW - timedelta(days=days))
            )
        await s.execute(
            update(ArtifactRow)
            .where(ArtifactRow.id == alive)
            .values(updated_at=NOW - timedelta(days=400))
        )

    run_db(hide)

    def purge_files() -> int:
        import asyncio

        async def go():
            db = Database(TEST_URL)
            try:
                return await purge_hidden_files(db, now=NOW)
            finally:
                await db.dispose()

        return asyncio.run(go())

    assert purge_files() == 1
    assert _files() == {kept, alive, forever}
    assert purge_files() == 0
