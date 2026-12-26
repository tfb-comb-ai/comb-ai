from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from contracts.errors import QuotaExceededError
from contracts.storage_quota import StorageQuotaOut, StorageQuotaSave
from db.models import DataVersion, LandingJob, SystemLogRetention, TableAsset
from db.space_models import Space


def get(session: Session) -> StorageQuotaOut:
    row = session.get(SystemLogRetention, 1)
    if row is None:
        return StorageQuotaOut()
    return StorageQuotaOut(
        personal_table_rows_max=row.personal_table_rows_max,
        personal_tables_max=row.personal_tables_max,
    )


def save(session: Session, payload: StorageQuotaSave, *, actor: str) -> StorageQuotaOut:
    row = session.get(SystemLogRetention, 1)
    if row is None:
        row = SystemLogRetention(id=1, updated_by=actor)
        session.add(row)
    row.personal_table_rows_max = payload.personal_table_rows_max
    row.personal_tables_max = payload.personal_tables_max
    session.flush()
    return get(session)


def version_rows(version: DataVersion | None, table: TableAsset) -> int | None:

    if version is None:
        return None
    counts = version.row_counts or {}
    name = table.table_name or table.id
    return int(counts[name]) if name in counts else sum(int(n) for n in counts.values())


ROW_COUNT = "row_count"
_IN_FLIGHT = ("queued", "running")


@dataclass(frozen=True)
class Usage:
    rows: int
    tables: int
    target_rows: int | None


def _projected(current: int | None, jobs: list[LandingJob]) -> int | None:

    if not jobs:
        return current
    value = current or 0
    for job in jobs:
        raw = (job.request or {}).get(ROW_COUNT)
        n = raw if isinstance(raw, int) and not isinstance(raw, bool) and raw > 0 else 0
        value = value + n if job.mode == "incremental" else n
    return max(value, current or 0)


def personal_usage(session: Session, target: TableAsset) -> Usage:

    uploaded = exists().where(LandingJob.dataset_id == TableAsset.id, LandingJob.source == "upload")
    environment = (
        TableAsset.environment_id.is_(None)
        if target.environment_id is None
        else TableAsset.environment_id == target.environment_id
    )
    tables = list(
        session.scalars(
            select(TableAsset).where(
                TableAsset.space_id == target.space_id,
                TableAsset.deleted_at.is_(None),
                TableAsset.origin != "dataset_internal",
                environment,
                TableAsset.uploads_allowed.is_(True) | uploaded,
            )
        )
    )
    ids = {t.id for t in tables} | {target.id}
    current = {
        v.source_id: v
        for v in session.scalars(
            select(DataVersion).where(
                DataVersion.source_id.in_(ids),
                DataVersion.is_current.is_(True),
                DataVersion.status == "ready",
            )
        )
    }
    pending: dict[str, list[LandingJob]] = {}
    for job in session.scalars(
        select(LandingJob)
        .where(
            LandingJob.dataset_id.in_(ids),
            LandingJob.source == "upload",
            LandingJob.status.in_(_IN_FLIGHT),
        )
        .order_by(LandingJob.created_at, LandingJob.id)
    ):
        pending.setdefault(job.dataset_id, []).append(job)

    def rows_of(table: TableAsset) -> int | None:
        return _projected(version_rows(current.get(table.id), table), pending.get(table.id, []))

    rows = 0
    count = 0
    for table in tables:
        if table.id == target.id:
            continue
        n = rows_of(table)
        if n is None:
            continue
        rows += n
        count += 1
    return Usage(rows=rows, tables=count, target_rows=rows_of(target))


def check_personal_upload(
    session: Session, target: TableAsset, incoming: int, *, mode: str
) -> None:

    if target.space_id is None:
        return
    space = session.get(Space, target.space_id)
    if space is None or space.kind != "personal":
        return

    session.get(Space, target.space_id, with_for_update=True, populate_existing=True)
    quota = get(session)
    usage = personal_usage(session, target)
    if usage.target_rows is None and usage.tables >= quota.personal_tables_max:
        raise QuotaExceededError(
            f"个人空间里已经有 {usage.tables} 张有数据的数据表，"
            f"上限 {quota.personal_tables_max} 张。"
            "删掉不用的表，或者把要给别人用、长期用的表复制到团队空间后删掉个人空间里的那张，再上传。",
            params={
                "kind": "tables",
                "used": usage.tables,
                "limit": quota.personal_tables_max,
            },
        )
    kept = (usage.target_rows or 0) if mode == "incremental" else 0
    after = usage.rows + kept + incoming
    if after > quota.personal_table_rows_max:
        raise QuotaExceededError(
            f"个人空间里的数据表合计最多 {quota.personal_table_rows_max} 行："
            f"别的表已用 {usage.rows} 行，"
            f"这次要放进 {kept + incoming} 行，合计 {after} 行超了。"
            "删掉不用的表，或者把要给别人用、长期用的表复制到团队空间后删掉个人空间里的那张，再上传。",
            params={
                "kind": "rows",
                "used": usage.rows,
                "incoming": kept + incoming,
                "limit": quota.personal_table_rows_max,
            },
        )


__all__ = [
    "ROW_COUNT",
    "Usage",
    "check_personal_upload",
    "get",
    "personal_usage",
    "save",
    "version_rows",
]
