from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import Text, cast, delete, func, select

from shuzi_assistant import config_store
from shuzi_assistant.contracts import ATTACHMENT_PART
from shuzi_assistant.db import Database
from shuzi_assistant.models import ArtifactRow, AttachmentRow, MessageRow, SessionRow, SettingRow

log = logging.getLogger(__name__)


async def purge_expired(db: Database, now: datetime | None = None) -> dict[str, int]:

    now = now or datetime.now(timezone.utc)
    cleared: dict[str, int] = {}
    async with db.session() as s:
        settings = await s.scalars(select(SettingRow).where(SettingRow.key == "retention_days"))
        policies = {row.tenant_id: int(row.value) for row in settings}
    for tenant_id, days in policies.items():
        async with db.session() as s:
            result = await s.execute(
                delete(SessionRow)
                .where(
                    SessionRow.tenant_id == tenant_id,
                    SessionRow.last_message_at < now - timedelta(days=days),
                    (SessionRow.busy_until.is_(None)) | (SessionRow.busy_until < now),
                )
                .returning(SessionRow.id)
            )
            count = len(result.all())
            if count:
                await config_store.audit_as(
                    s, tenant_id, "system", "retention.purge", detail={"count": count, "days": days}
                )
                cleared[tenant_id] = count
    return cleared


ORPHAN_AFTER = timedelta(hours=24)


async def purge_orphan_attachments(db: Database, now: datetime | None = None) -> int:

    now = now or datetime.now(timezone.utc)
    ref = func.jsonb_build_array(
        func.jsonb_build_object(
            "type",
            ATTACHMENT_PART,
            "data",
            func.jsonb_build_object("id", cast(AttachmentRow.id, Text)),
        )
    )
    referenced = (
        select(MessageRow.id)
        .join(SessionRow, SessionRow.id == MessageRow.session_id)
        .where(
            MessageRow.session_id == AttachmentRow.session_id,
            SessionRow.tenant_id == AttachmentRow.tenant_id,
            MessageRow.parts.op("@>")(ref),
        )
        .exists()
    )
    async with db.session() as s:
        result = await s.execute(
            delete(AttachmentRow)
            .where(
                AttachmentRow.source == "upload",
                AttachmentRow.created_at < now - ORPHAN_AFTER,
                ~referenced,
            )
            .returning(AttachmentRow.id)
        )
        return len(result.all())


async def purge_hidden_files(db: Database, now: datetime | None = None) -> int:

    now = now or datetime.now(timezone.utc)
    async with db.session() as s:
        settings = await s.scalars(select(SettingRow).where(SettingRow.key == "retention_days"))
        policies = {row.tenant_id: int(row.value) for row in settings}
    cleared = 0
    for tenant_id, days in policies.items():
        async with db.session() as s:
            result = await s.execute(
                delete(ArtifactRow)
                .where(
                    ArtifactRow.kind == "office",
                    ArtifactRow.tenant_id == tenant_id,
                    ArtifactRow.hidden_at < now - timedelta(days=days),
                )
                .returning(ArtifactRow.id)
            )
            cleared += len(result.all())
    return cleared


async def run_forever(db: Database, interval_seconds: int) -> None:

    while True:
        await asyncio.sleep(interval_seconds)
        try:
            cleared = await purge_expired(db)
            if cleared:
                log.info("保留期清理：%s", cleared)
            if orphans := await purge_orphan_attachments(db):
                log.info("清掉没有消息引用的附件 %s 个", orphans)
            if files := await purge_hidden_files(db):
                log.info("清掉过了保留期的已删 Office 文件 %s 个", files)
        except Exception:
            log.exception("保留期清理失败")
