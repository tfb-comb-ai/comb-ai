from __future__ import annotations

import re
import shutil
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, sessionmaker

from contracts.dataset_collection import (
    BuildProgress,
    CollectionBuildJob,
    CollectionFollow,
    CollectionSnapshotRecord,
    CollectionStatus,
    DatasetCollectionDraft,
    SnapshotTable,
)
from contracts.errors import AppError, ConflictError
from core.logging import get_logger
from db.models import (
    CollectionJob,
    CollectionOutput,
    CollectionRevision,
    CollectionSnapshot,
    CubeSnapshotPublication,
    CubeSnapshotSet,
    DataVersion,
    SemanticModel,
    TableAsset,
)
from modules.data_platform import version_references, versioning
from modules.data_platform.collection_plan import Base
from modules.data_platform.storage import VersionLayout

logger = get_logger(__name__)


def _ready(
    session: Session,
    collection_id: str,
    revision: int | None = None,
    *,
    tenant_id: str | None = None,
    staged: bool = False,
) -> list[CollectionSnapshot]:

    statuses = ("ready", "staged", "preview") if staged else ("ready",)
    query = select(CollectionSnapshot).where(
        CollectionSnapshot.collection_id == collection_id, CollectionSnapshot.status.in_(statuses)
    )
    if tenant_id is not None:
        query = query.where(CollectionSnapshot.tenant_id == tenant_id)
    if revision is not None:
        query = query.where(CollectionSnapshot.definition_revision == revision)
    return list(session.scalars(query.order_by(CollectionSnapshot.number.desc())))


def latest_ready(
    session: Session,
    collection_id: str,
    *,
    revision: int | None = None,
    tenant_id: str | None = None,
) -> CollectionSnapshot | None:
    snaps = _ready(session, collection_id, revision, tenant_id=tenant_id)
    return snaps[0] if snaps else None


def base_for(session: Session, collection_id: str, *, kind: str, revision: int) -> Base | None:
    snap = latest_ready(session, collection_id, revision=None if kind == "publish" else revision)
    if snap is None:
        return None
    stored = session.get(CollectionRevision, (collection_id, snap.definition_revision))
    if stored is None:
        return None
    return Base(
        number=snap.number,
        tables=dict(snap.tables),
        definition=DatasetCollectionDraft.model_validate(stored.definition),
    )


def moved_inputs(
    session: Session,
    collection_id: str,
    base: Base | None,
    draft: DatasetCollectionDraft,
    inputs: dict[str, str],
) -> set[str]:

    if base is None or not inputs:
        return set()
    from modules.data_platform.collection_jobs import _pinned_assets
    from modules.data_platform.entry_sources import SourceError
    from modules.data_platform.preparation_sql import input_entries

    moved: set[str] = set()
    for entry in draft.tables:
        try:
            reads = _pinned_assets(input_entries(entry, draft))
        except SourceError:
            reads = _pinned_assets([entry])
        assets = sorted(a for a in reads if a in inputs)
        version = (base.tables.get(entry.id) or {}).get("version_id")
        if not assets or not version:
            continue
        read = session.scalar(
            select(CollectionOutput.inputs)
            .where(
                CollectionOutput.collection_id == collection_id,
                CollectionOutput.table_id == entry.id,
                CollectionOutput.version_id == version,
            )
            .limit(1)
        )
        if read is not None and any(read.get(a) != inputs[a] for a in assets):
            moved.add(entry.id)
    return moved


def _queryable(session: Session, snap: CollectionSnapshot) -> bool:
    return all(
        session.get(CubeSnapshotPublication, (t["asset_id"], t["version_id"])) is not None
        for t in snap.tables.values()
    )


def resolve_table(
    session: Session,
    collection_id: str,
    revision: int,
    table_id: str,
    version: str | None = None,
) -> tuple[str, str] | None:

    snaps = [
        s
        for s in _ready(session, collection_id, revision, staged=bool(version))
        if table_id in s.tables
    ]
    if version:
        for snap in snaps:
            if snap.tables[table_id]["version_id"] == version:
                return snap.tables[table_id]["asset_id"], version
        return None
    chosen = next((s for s in snaps if _queryable(session, s)), snaps[0] if snaps else None)
    if chosen is None:
        return None
    return chosen.tables[table_id]["asset_id"], chosen.tables[table_id]["version_id"]


def queryable(session: Session, snap: CollectionSnapshot) -> bool:

    return _queryable(session, snap)


def unpublished_tables(session: Session, snap: CollectionSnapshot) -> list[str]:

    from modules.data_platform.analytical_snapshot import waiting

    return [
        f"{table_id}（{reason}）" if (reason := waiting(*key)) else table_id
        for table_id, t in snap.tables.items()
        if session.get(CubeSnapshotPublication, key := (t["asset_id"], t["version_id"])) is None
    ]


def follow_target(
    session: Session, collection_id: str, revision: int, *, at_least: int | None = None
) -> CollectionSnapshot | None:

    for snap in _ready(session, collection_id, revision):
        if at_least is not None and snap.number < at_least:
            return None
        if _queryable(session, snap):
            return snap
    return None


def holding(
    session: Session, collection_id: str, revision: int, table_id: str, version_id: str | None
) -> CollectionSnapshot | None:

    if not version_id:
        return None
    for snap in _ready(session, collection_id, revision, staged=True):
        table = snap.tables.get(table_id)
        if table is not None and table["version_id"] == version_id:
            return snap
    return None


def next_number(session: Session, collection_id: str) -> int:

    current = session.scalar(
        select(func.max(CollectionSnapshot.number)).where(
            CollectionSnapshot.collection_id == collection_id
        )
    )
    return int(current or 0) + 1


def table_path(data_root: Path, table: dict) -> Path:

    return VersionLayout(data_root, table["asset_id"], table["version_id"]).table_path(
        table["asset_id"]
    )


def retryable(
    session: Session, collection_id: str, snapshot_id: str, revision: int
) -> CollectionSnapshot:

    failed = session.get(CollectionSnapshot, snapshot_id)

    if (
        failed is None
        or failed.collection_id != collection_id
        or failed.status not in ("failed", "cancelled")
    ):
        raise ConflictError("要重试的版本不存在或不是失败状态")
    if failed.definition_revision != revision:
        raise ConflictError("要重试的版本定义已变化，请重新发布或刷新")
    latest = latest_ready(session, collection_id)
    if latest is not None and latest.number > failed.number:
        raise ConflictError("已有更新的可用版本，请重新发布或刷新")
    return failed


def _errors(
    session: Session, snaps: list[CollectionSnapshot], *, tenant_id: str | None = None
) -> dict[str, str | None]:

    ids = [s.id for s in snaps if s.job_id and s.status in ("failed", "cancelled")]
    if not ids:
        return {}
    query = (
        select(CollectionJob.id, CollectionJob.error)
        .join(CollectionSnapshot, CollectionSnapshot.job_id == CollectionJob.id)
        .where(
            CollectionSnapshot.id.in_(ids),
            CollectionJob.tenant_id == CollectionSnapshot.tenant_id,
            CollectionJob.collection_id == CollectionSnapshot.collection_id,
        )
    )
    if tenant_id is not None:
        query = query.where(CollectionJob.tenant_id == tenant_id)
    return dict(session.execute(query).tuples().all())


def to_record(
    snap: CollectionSnapshot, *, current_id: str | None, error: str | None = None
) -> CollectionSnapshotRecord:
    return CollectionSnapshotRecord(
        id=snap.id,
        collection_id=snap.collection_id,
        number=snap.number,
        definition_revision=snap.definition_revision,
        trigger=snap.trigger,
        status=snap.status,
        tables={k: SnapshotTable.model_validate(v) for k, v in snap.tables.items()},
        failed_tables={k: v for k, v in (snap.failed_tables or {}).items() if k != "_"},
        error=error if snap.status in ("failed", "cancelled") else None,
        retry_of=snap.retry_of,
        job_id=snap.job_id,
        created_by=snap.created_by,
        created_at=snap.created_at,
        finished_at=snap.finished_at,
        current=snap.id == current_id,
    )


def list_records(
    session: Session, collection_id: str, *, tenant_id: str | None = None
) -> list[CollectionSnapshotRecord]:
    current = latest_ready(session, collection_id, tenant_id=tenant_id)
    query = select(CollectionSnapshot).where(CollectionSnapshot.collection_id == collection_id)
    if tenant_id is not None:
        query = query.where(CollectionSnapshot.tenant_id == tenant_id)
    snaps = list(session.scalars(query.order_by(CollectionSnapshot.number.desc())))
    errors = _errors(session, snaps, tenant_id=tenant_id)
    return [
        to_record(s, current_id=current.id if current else None, error=errors.get(s.job_id or ""))
        for s in snaps
    ]


def to_build_job(session: Session, job: CollectionJob) -> CollectionBuildJob:
    snap = session.get(CollectionSnapshot, job.snapshot_id) if job.snapshot_id else None
    if snap is not None and (
        snap.tenant_id != job.tenant_id or snap.collection_id != job.collection_id
    ):
        snap = None
    return CollectionBuildJob(
        job_id=job.id,
        collection_id=job.collection_id,
        kind=job.kind,
        trigger=job.trigger or ("publish" if job.kind == "publish" else "manual"),
        status=job.status,
        progress=BuildProgress.model_validate(job.progress or {}),
        snapshot_number=snap.number if snap else None,
        definition_revision=job.definition_revision,
        actor_id=job.actor_id,
        created_at=job.created_at,
        started_at=job.started_at,
        cancel_requested=bool(job.cancel_requested),
        error=job.error,
        follow=CollectionFollow.model_validate(job.follow) if job.follow else None,
    )


def statuses_of(
    session: Session, collection_ids: list[str], *, tenant_id: str | None = None
) -> list[CollectionStatus]:

    if not collection_ids:
        return []
    from modules.data_platform.collection_jobs import BUILD_KINDS

    current: dict[str, CollectionSnapshot] = {}
    failures: dict[str, CollectionSnapshot] = {}
    snapshots = select(CollectionSnapshot).where(
        CollectionSnapshot.collection_id.in_(collection_ids)
    )
    if tenant_id is not None:
        snapshots = snapshots.where(CollectionSnapshot.tenant_id == tenant_id)
    for snap in session.scalars(snapshots.order_by(CollectionSnapshot.number.desc())):
        if snap.status == "ready":
            current.setdefault(snap.collection_id, snap)
        elif snap.status in ("failed", "cancelled") and snap.collection_id not in current:
            failures.setdefault(snap.collection_id, snap)
    active: dict[str, CollectionJob] = {}
    jobs = select(CollectionJob).where(
        CollectionJob.collection_id.in_(collection_ids),
        CollectionJob.kind.in_(BUILD_KINDS),
        CollectionJob.status.in_(("queued", "running")),
    )
    if tenant_id is not None:
        jobs = jobs.where(CollectionJob.tenant_id == tenant_id)
    for job in session.scalars(jobs.order_by(CollectionJob.created_at.desc())):
        active.setdefault(job.collection_id, job)
    errors = _errors(session, list(failures.values()), tenant_id=tenant_id)
    result = []
    for cid in collection_ids:
        cur, fail, act = current.get(cid), failures.get(cid), active.get(cid)
        current_id = cur.id if cur else None
        result.append(
            CollectionStatus(
                collection_id=cid,
                current=to_record(cur, current_id=current_id) if cur else None,
                active=to_build_job(session, act) if act else None,
                last_failure=to_record(
                    fail, current_id=current_id, error=errors.get(fail.job_id or "")
                )
                if fail
                else None,
            )
        )
    return result


def status_of(
    session: Session, collection_id: str, *, tenant_id: str | None = None
) -> CollectionStatus:
    return statuses_of(session, [collection_id], tenant_id=tenant_id)[0]


FAILED_KEEP_HOURS = 12
LEFTOVER_GRACE_HOURS = 1


def _models_in_use(session: Session) -> set[tuple[str, str]]:

    models = SemanticModel.__table__
    sets = CubeSnapshotSet.__table__
    rows = session.execute(
        select(sets.c.bindings).join(models, models.c.current_snapshot_set_id == sets.c.id)
    )
    found: set[tuple[str, str]] = set()
    for (bindings,) in rows:
        for b in (bindings or {}).values():
            if isinstance(b, dict) and b.get("dataset_id") and b.get("version"):
                found.add((b["dataset_id"], b["version"]))
    return found


def _expire(session: Session, source_id: str, version_id: str, *, root: Path, now: datetime) -> int:
    status = session.scalar(
        select(DataVersion.status).where(
            DataVersion.source_id == source_id, DataVersion.version_id == version_id
        )
    )
    if status in (None, "expired"):
        return 0
    try:
        with session.begin_nested():
            for (job_id,) in session.execute(
                select(CollectionOutput.job_id).where(
                    CollectionOutput.asset_id == source_id,
                    CollectionOutput.version_id == version_id,
                )
            ).all():
                version_references.release(session, kind="collection_output", owner_id=job_id)
            versioning.delete_version(
                session, source_id=source_id, version_id=version_id, root=root, now=now
            )
    except AppError as exc:
        logger.info(
            "collection_version_kept", source=source_id, version=version_id, reason=exc.message
        )
        return 0
    except Exception:  # noqa: BLE001
        logger.exception("collection_version_purge_failed", source=source_id, version=version_id)
        return 0
    return 1


def purge(
    factory: sessionmaker[Session], *, root: Path, now: datetime, orphan_cap: int | None = None
) -> int:

    cutoff = now - timedelta(hours=FAILED_KEEP_HOURS)
    removed = 0
    with factory() as session:
        in_use = _models_in_use(session)
        pairs = session.execute(
            select(CollectionSnapshot.collection_id, CollectionSnapshot.tenant_id).distinct()
        ).all()
    for collection_id, tenant_id in pairs:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant_id
                removed += _purge_dataset(
                    session, collection_id, in_use, cutoff, root=root, now=now
                )
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("collection_purge_failed", collection_id=collection_id)
    with factory() as session:
        removed_dirs = _purge_spill(session, root=root, now=now)
    if removed_dirs:
        logger.info("collection_spill_purged", count=removed_dirs)
    try:
        with factory() as session:
            _purge_orphan_assets(session, root=root, now=now, cap=orphan_cap)
    except Exception:  # noqa: BLE001
        logger.exception("orphan_asset_purge_failed")
    return removed


def _building(session: Session, collection_id: str) -> bool:

    if session.scalar(
        select(CollectionSnapshot.id)
        .where(
            CollectionSnapshot.collection_id == collection_id,
            CollectionSnapshot.status.in_(("building", "staged")),
        )
        .limit(1)
    ):
        return True
    return (
        session.scalar(
            select(CollectionJob.id)
            .where(
                CollectionJob.collection_id == collection_id,
                CollectionJob.kind.in_(("publish", "refresh")),
                CollectionJob.status.in_(("queued", "running")),
            )
            .limit(1)
        )
        is not None
    )


def _purge_dataset(
    session: Session,
    collection_id: str,
    in_use: set[tuple[str, str]],
    cutoff: datetime,
    *,
    root: Path,
    now: datetime,
) -> int:
    if _building(session, collection_id):
        return 0

    owned = set(
        session.scalars(
            select(TableAsset.id).where(
                TableAsset.owner_dataset_id == collection_id,
                TableAsset.origin == "dataset_internal",
            )
        )
    )
    snaps = list(
        session.scalars(
            select(CollectionSnapshot)
            .where(CollectionSnapshot.collection_id == collection_id)
            .order_by(CollectionSnapshot.number.desc())
        )
    )
    protected: dict[str, set[str]] = {}

    def referenced(asset: str, version: str) -> bool:
        if asset not in protected:
            protected[asset] = version_references.protected(session, asset, now=now)
        return version in protected[asset]

    ready = [s for s in snaps if s.status == "ready"]
    keep = {s.id for s in ready[:2]}

    keep |= {
        s.id
        for s in snaps
        if s.status in ("failed", "cancelled") and (s.finished_at or s.created_at) >= cutoff
    }

    keep |= {
        s.id
        for s in snaps
        if any(
            (t["asset_id"], t["version_id"]) in in_use or referenced(t["asset_id"], t["version_id"])
            for t in s.tables.values()
        )
    }
    kept = {
        (t["asset_id"], t["version_id"]) for s in snaps if s.id in keep for t in s.tables.values()
    }
    doomed: dict[tuple[str, str], None] = {}
    for snap in snaps:
        if snap.id in keep:
            continue
        for table in snap.tables.values():
            key = (table["asset_id"], table["version_id"])
            if key[0] in owned and key not in kept and key not in in_use:
                doomed[key] = None
        session.delete(snap)
    removed = sum(_expire(session, *key, root=root, now=now) for key in doomed)
    return removed + _expire_legacy(session, owned, kept | in_use, root=root, now=now)


def _expire_legacy(
    session: Session, owned: set[str], kept: set[tuple[str, str]], *, root: Path, now: datetime
) -> int:

    removed = 0
    fresh = now - timedelta(hours=LEFTOVER_GRACE_HOURS)
    for asset_id in sorted(owned):
        for version in session.scalars(
            select(DataVersion).where(
                DataVersion.source_id == asset_id,
                DataVersion.status.in_(("ready", "building", "failed")),
            )
        ).all():
            if (asset_id, version.version_id) in kept or version.is_current:
                continue
            if version.created_at and version.created_at > fresh:
                continue
            removed += _expire(session, asset_id, version.version_id, root=root, now=now)
    return removed


def _purge_spill(session: Session, *, root: Path, now: datetime) -> int:

    base = Path(root) / "_collection_build"
    if not base.is_dir():
        return 0
    live = set(
        session.scalars(
            select(CollectionJob.id).where(CollectionJob.status.in_(("queued", "running")))
        )
    )
    cutoff = (now - timedelta(hours=LEFTOVER_GRACE_HOURS)).timestamp()
    removed = 0
    for child in base.iterdir():
        try:
            if child.is_symlink() or not child.is_dir() or child.name in live:
                continue
            if child.stat().st_mtime >= cutoff:
                continue
            shutil.rmtree(child)
            removed += 1
        except Exception:  # noqa: BLE001
            logger.exception("collection_spill_purge_failed", path=str(child))
    return removed


ORPHAN_ASSET_GRACE_HOURS = 24

ORPHAN_MIN_BREAKER = 20
ORPHAN_BREAKER_RATIO = 0.25

_INTERNAL_ASSET_DIR = re.compile(r"ta_int_[0-9a-f]{24}")


def _orphan_referenced(session: Session, asset_id: str) -> str | None:

    checks = {
        "table_asset": "SELECT 1 FROM table_asset WHERE id = :a",
        "data_version": "SELECT 1 FROM data_version WHERE source_id = :a",
        "version_reference": "SELECT 1 FROM version_reference WHERE source_id = :a",
        "collection_output": "SELECT 1 FROM collection_output WHERE asset_id = :a",
        "collection_snapshot": (
            "SELECT 1 FROM collection_snapshot WHERE position(:a in tables::text) > 0"
        ),
        "collection_job": (
            "SELECT 1 FROM collection_job WHERE status IN ('queued', 'running') AND "
            "position(:a in concat_ws(' ', progress::text, definition::text, "
            "input_versions::text, result::text)) > 0"
        ),
    }
    for name, sql in checks.items():
        if session.execute(text(sql + " LIMIT 1"), {"a": asset_id}).first():
            return name
    return None


def _abort_reason(
    candidates: int, present: int, has_internal_assets: bool, cap: int | None
) -> str | None:

    if not candidates:
        return None
    if not has_internal_assets:
        return "no_internal_assets_in_db"
    limit = cap if cap is not None else max(ORPHAN_MIN_BREAKER, int(present * ORPHAN_BREAKER_RATIO))
    return "too_many" if candidates > limit else None


def _purge_orphan_assets(
    session: Session, *, root: Path, now: datetime, cap: int | None = None
) -> int:

    base = Path(root)
    if not base.is_dir():
        return 0
    cutoff = (now - timedelta(hours=ORPHAN_ASSET_GRACE_HOURS)).timestamp()
    present = 0
    orphans: list[Path] = []
    for child in base.iterdir():
        try:
            if (
                not _INTERNAL_ASSET_DIR.fullmatch(child.name)
                or child.is_symlink()
                or not child.is_dir()
            ):
                continue
            present += 1
            if child.stat().st_mtime >= cutoff:
                continue
            holder = _orphan_referenced(session, child.name)
            if holder == "table_asset":
                continue
            if holder:
                logger.warning("orphan_asset_dir_referenced", asset_id=child.name, holder=holder)
                continue
            orphans.append(child)
        except Exception:  # noqa: BLE001
            session.rollback()
            logger.exception("orphan_asset_purge_item_failed", path=str(child))
    if not orphans:
        return 0
    has_internal = bool(
        session.scalar(text("SELECT 1 FROM table_asset WHERE id LIKE 'ta\\_int\\_%' LIMIT 1"))
    )
    reason = _abort_reason(len(orphans), present, has_internal, cap)
    if reason:
        logger.error(
            "orphan_asset_purge_aborted",
            reason=reason,
            candidates=len(orphans),
            hint="确认这些目录确实是孤儿后，把环境变量 ORPHAN_ASSET_PURGE_MAX 调到不小于候选数",
        )
        logger.warning(
            "orphan_asset_purge_candidates",
            names=[c.name for c in orphans[:50]],
            total=len(orphans),
        )
        return 0
    removed = 0
    for child in orphans:
        try:
            version_references.lock_versions(session, [child.name])
            if _orphan_referenced(session, child.name):
                continue
            size = sum(f.stat().st_size for f in child.rglob("*") if f.is_file())
            shutil.rmtree(child)
            removed += 1
            logger.info("orphan_asset_dir_removed", asset_id=child.name, bytes=size)
        except Exception:  # noqa: BLE001
            logger.exception("orphan_asset_purge_item_failed", path=str(child))
        finally:
            session.rollback()
    if removed:
        logger.info("orphan_asset_dirs_purged", count=removed)
    return removed


__all__ = [
    "base_for",
    "latest_ready",
    "list_records",
    "retryable",
    "next_number",
    "purge",
    "resolve_table",
    "table_path",
    "to_record",
]
