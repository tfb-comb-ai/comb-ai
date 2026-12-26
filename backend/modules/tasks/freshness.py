from __future__ import annotations

import time
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, load_only

from contracts.task import DataFreshness
from core.logging import get_logger
from db.code_models import CodeEnvironment, CodeRepo
from db.models import (
    CollectionJob,
    CollectionSnapshot,
    CubeSnapshotSet,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    SemanticModelRelease,
)
from db.task_models import TaskSchedule
from modules.cube_gateway import registry
from modules.data_platform import collection_snapshots

PRODUCTION = "production"
UTC = timezone.utc
logger = get_logger(__name__)


def _finished(snap: CollectionSnapshot) -> datetime:
    return snap.finished_at or snap.created_at


def _run_of(session: Session, snap: CollectionSnapshot) -> str | None:
    if not snap.job_id:
        return None
    job = session.get(CollectionJob, snap.job_id)
    return job.task_run_id if job is not None else None


def _producer(
    session: Session, collection_id: str, table_id: str, version_id: str | None
) -> CollectionSnapshot | None:

    if not version_id:
        return None
    return session.scalar(
        select(CollectionSnapshot)
        .where(
            CollectionSnapshot.collection_id == collection_id,
            CollectionSnapshot.tables[table_id]["version_id"].astext == version_id,
        )
        .order_by(CollectionSnapshot.number)
        .limit(1)
    )


def _dataset_oldest(
    session: Session, snap: CollectionSnapshot
) -> tuple[datetime, CollectionSnapshot]:

    oldest = (_finished(snap), snap)
    for table_id, table in (snap.tables or {}).items():
        made = _producer(session, snap.collection_id, table_id, table.get("version_id")) or snap
        if _finished(made) < oldest[0]:
            oldest = (_finished(made), made)
    return oldest


def datasets_as_of(session: Session, collection_ids: Iterable[str]) -> dict[str, datetime]:

    ids = sorted(set(collection_ids))
    if not ids:
        return {}
    snaps = session.scalars(
        select(CollectionSnapshot)
        .where(CollectionSnapshot.collection_id.in_(ids), CollectionSnapshot.status == "ready")
        .distinct(CollectionSnapshot.collection_id)
        .order_by(CollectionSnapshot.collection_id, CollectionSnapshot.number.desc())
    ).all()
    return {snap.collection_id: _dataset_oldest(session, snap)[0] for snap in snaps}


def next_refresh(session: Session, collections: Iterable[DatasetCollection]) -> datetime | None:

    rows = list(collections)
    if not rows:
        return None
    ids = [r.id for r in rows]
    found = list(
        session.scalars(
            select(TaskSchedule.next_fire_at).where(
                TaskSchedule.kind == "dataset",
                TaskSchedule.target_id.in_(ids),
                TaskSchedule.enabled.is_(True),
                TaskSchedule.next_fire_at.is_not(None),
                TaskSchedule.trigger_mode == "cron",
            )
        )
    )

    spaces = sorted({r.space_id for r in rows if r.space_id and r.environment_id is None})
    if spaces:
        found += list(
            session.scalars(
                select(TaskSchedule.next_fire_at)
                .join(CodeEnvironment, CodeEnvironment.id == TaskSchedule.target_id)
                .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
                .where(
                    TaskSchedule.kind == "environment",
                    TaskSchedule.enabled.is_(True),
                    TaskSchedule.next_fire_at.is_not(None),
                    CodeEnvironment.name == PRODUCTION,
                    CodeEnvironment.change_id.is_(None),
                    CodeRepo.space_id.in_(spaces),
                )
            )
        )
    times = [t for t in found if t is not None]
    return min(times) if times else None


def for_dataset(session: Session, collection: DatasetCollection) -> DataFreshness:
    snap = collection_snapshots.latest_ready(session, collection.id)
    oldest = _dataset_oldest(session, snap) if snap is not None else None
    return DataFreshness(
        as_of=oldest[0] if oldest else None,
        run_id=_run_of(session, oldest[1]) if oldest else None,
        source_kind="dataset" if snap is not None else None,
        source_id=collection.id if snap is not None else None,
        next_refresh_at=next_refresh(session, [collection]),
    )


def _model_reads(
    session: Session, model: SemanticModel, set_id: str | None = None
) -> (
    tuple[
        tuple[datetime, str, str, str | None] | None,
        bool,
        list[tuple[str, str, str | None, datetime | None]],
    ]
    | None
):

    release = session.scalar(
        select(SemanticModelRelease).where(
            SemanticModelRelease.id == model.published_release_id,
            SemanticModelRelease.model_id == model.id,
        )
    )
    if release is None:
        return None
    raw = registry.fetch(session, release.artifact_id).definition.get("bindings", {}) or {}
    set_id = set_id or model.current_snapshot_set_id or release.snapshot_set_id
    held = {}
    if set_id:
        snapshot_set = session.get(CubeSnapshotSet, set_id)
        held = dict(snapshot_set.bindings or {}) if snapshot_set is not None else {}
    oldest: tuple[datetime, str, str, str | None] | None = None
    live = False
    tables: list[tuple[str, str, str | None, datetime | None]] = []
    for name, binding in raw.items():
        if not isinstance(binding, dict):
            continue
        if binding.get("registration_id"):
            live = True
            continue
        version = (held.get(name) or {}).get("version") or binding.get("version")
        found: tuple[datetime, str, str, str | None] | None = None
        collection_id = binding.get("collection_id")
        if collection_id:
            snap = _producer(session, collection_id, str(binding["table_id"]), version)
            if snap is not None:
                found = (_finished(snap), "dataset", collection_id, _run_of(session, snap))
            tables.append(
                (collection_id, str(binding["table_id"]), version, found[0] if found else None)
            )
        elif binding.get("dataset_id") and version:
            created = session.scalar(
                select(DataVersion.created_at).where(
                    DataVersion.source_id == binding["dataset_id"],
                    DataVersion.version_id == version,
                )
            )
            if created is not None:
                found = (created, "table", binding["dataset_id"], None)
        if found is not None and (oldest is None or found[0] < oldest[0]):
            oldest = found
    return oldest, live, tables


def for_model(session: Session, model: SemanticModel) -> DataFreshness:

    reads = _model_reads(session, model)
    if reads is None:
        return DataFreshness()
    oldest, live, tables = reads
    collection_ids = {t[0] for t in tables}
    collections = (
        list(
            session.scalars(
                select(DatasetCollection).where(DatasetCollection.id.in_(sorted(collection_ids)))
            )
        )
        if collection_ids
        else []
    )
    return DataFreshness(
        as_of=oldest[0] if oldest else None,
        source_kind=oldest[1] if oldest else None,
        source_id=oldest[2] if oldest else None,
        run_id=oldest[3] if oldest else None,
        live=live,
        next_refresh_at=next_refresh(session, collections),
    )


BEHIND_GRACE = timedelta(minutes=30)
QUERY_STATUS_TTL_SECONDS = 60.0
_QUERY_STATUS_SIZE = 512
_QUERY_STATUS: dict[tuple[str, str, str | None], tuple[float, dict[str, Any] | None]] = {}

REFRESH_FAILED = "The dataset's latest refresh failed; the model still reads the previous version"
REFRESH_BLOCKED = (
    "The dataset has a newer version, but the model could not switch to it and still reads "
    "the previous version"
)
_BUILD_KINDS = ("refresh", "publish")


def _iso(moment: datetime) -> str:
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=UTC)
    return moment.astimezone(UTC).isoformat(timespec="seconds")


def _blocked_in(job: CollectionJob, model_id: str) -> bool:
    models = (job.follow or {}).get("models") if isinstance(job.follow, dict) else None
    return any(
        isinstance(m, dict) and m.get("model_id") == model_id and m.get("status") == "blocked"
        for m in models or []
    )


def _refresh_problem(
    session: Session,
    model_id: str,
    tables: list[tuple[str, str, str | None, datetime | None]],
    now: datetime,
) -> dict[str, Any] | None:

    by_collection: dict[str, list[tuple[str, str | None]]] = {}
    for collection_id, table_id, version, _ in tables:
        by_collection.setdefault(collection_id, []).append((table_id, version))
    from modules.flow.repository import TERMINAL_RUN_STATUSES

    finished = tuple(s for s in TERMINAL_RUN_STATUSES if s != "cancelled")
    for collection_id in sorted(by_collection):
        jobs = select(CollectionJob).where(
            CollectionJob.collection_id == collection_id,
            CollectionJob.kind.in_(_BUILD_KINDS),
            CollectionJob.deployment_id.is_(None),
            CollectionJob.change_id.is_(None),
        )
        newest = session.scalar(
            select(CollectionSnapshot)
            .where(
                CollectionSnapshot.collection_id == collection_id,
                CollectionSnapshot.status == "ready",
            )
            .order_by(CollectionSnapshot.number.desc())
            .limit(1)
        )
        last = session.scalar(
            jobs.options(
                load_only(
                    CollectionJob.status,
                    CollectionJob.created_at,
                    CollectionJob.finished_at,
                    CollectionJob.follow,
                )
            )
            .where(CollectionJob.status.in_(finished))
            .order_by(CollectionJob.created_at.desc())
            .limit(1)
        )
        failed_at = (last.finished_at or last.created_at) if last is not None else None

        if (
            last is not None
            and failed_at is not None
            and last.status == "failed"
            and (newest is None or _aware(_finished(newest)) <= _aware(failed_at))
        ):
            blocked = _blocked_in(last, model_id)
            return {
                "state": "blocked" if blocked else "failed",
                "at": _iso(failed_at),
                "reason": REFRESH_BLOCKED if blocked else REFRESH_FAILED,
            }
        if newest is None or _aware(_finished(newest)) > now - BEHIND_GRACE:
            continue
        newer = any(
            version is not None
            and (newest.tables or {}).get(table_id, {}).get("version_id") not in (None, version)
            for table_id, version in by_collection[collection_id]
        )
        if not newer:
            continue
        following = session.scalar(
            jobs.where(CollectionJob.status == "running", CollectionJob.follow.is_not(None))
            .with_only_columns(CollectionJob.id)
            .limit(1)
        )
        if following is None:
            return {"state": "blocked", "at": _iso(_finished(newest)), "reason": REFRESH_BLOCKED}
    return None


def _stale(
    session: Session, tables: list[tuple[str, str, str | None, datetime | None]], now: datetime
) -> bool:

    oldest: dict[str, datetime] = {}
    for collection_id, _, _, made in tables:
        if made is not None and (collection_id not in oldest or made < oldest[collection_id]):
            oldest[collection_id] = made
    if not oldest:
        return False
    rows = session.execute(
        select(TaskSchedule.target_id, TaskSchedule.stale_after_hours).where(
            TaskSchedule.kind == "dataset",
            TaskSchedule.target_id.in_(sorted(oldest)),
            TaskSchedule.enabled.is_(True),
            TaskSchedule.stale_after_hours.is_not(None),
        )
    ).all()
    return any(
        _aware(oldest[target]) < now - timedelta(hours=hours) for target, hours in rows if hours
    )


def _aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def _query_status(
    session: Session, model_id: str, snapshot_set_id: str | None, now: datetime
) -> dict[str, Any] | None:
    model = session.scalar(
        select(SemanticModel)
        .options(
            load_only(
                SemanticModel.id,
                SemanticModel.published_release_id,
                SemanticModel.current_snapshot_set_id,
            )
        )
        .where(SemanticModel.id == model_id)
    )
    if model is None:
        return None
    reads = _model_reads(session, model, snapshot_set_id)
    if reads is None:
        return None
    oldest, live, tables = reads
    out: dict[str, Any] = {}
    if oldest is not None:
        out["data_as_of"] = _iso(oldest[0])
    if live:
        out["live"] = True
    refresh = _refresh_problem(session, model_id, tables, now)
    if refresh is not None:
        out["refresh"] = refresh
    if oldest is not None and _stale(session, tables, now):
        out["stale"] = True
    return out or None


def for_query(
    session: Session, model_id: str, snapshot_set_id: str | None = None
) -> dict[str, Any] | None:

    tenant = str(session.info.get("tenant_id") or "")
    key = (tenant, model_id, snapshot_set_id)
    clock = time.monotonic()
    cached = _QUERY_STATUS.get(key)
    if cached is not None and cached[0] > clock:
        return cached[1]
    try:
        with session.begin_nested():
            value = _query_status(session, model_id, snapshot_set_id, datetime.now(UTC))
    except Exception:  # noqa: BLE001
        logger.warning("query_freshness_failed", model_id=model_id, exc_info=True)
        return None
    if len(_QUERY_STATUS) >= _QUERY_STATUS_SIZE:
        _QUERY_STATUS.clear()
    _QUERY_STATUS[key] = (clock + QUERY_STATUS_TTL_SECONDS, value)
    return value
