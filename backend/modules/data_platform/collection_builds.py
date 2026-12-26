from __future__ import annotations

import shutil
import threading
import time
from collections.abc import Callable
from contextlib import nullcontext
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import structlog
from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session, sessionmaker

from contracts.dataset import DatasetColumn
from contracts.dataset_collection import (
    CollectionFollow,
    DatasetCollectionDraft,
    DatasetTableEntry,
)
from contracts.errors import AppError, ConflictError
from core.duckdb_sandbox import QueryCancelledError, sandboxed
from core.logging import get_logger
from core.settings import get_settings
from db.code_models import FactoryImportSeed
from db.models import (
    CollectionJob,
    CollectionOutput,
    CollectionRevision,
    CollectionSnapshot,
    DatasetCollection,
)
from db.notices import add_for_seeds
from modules.data_platform import (
    collection_jobs,
    collection_snapshots,
    collections,
    version_references,
    versioning,
)
from modules.data_platform.collection_jobs import _merge_published_entry, run_entry
from modules.data_platform.collection_plan import TablePlan, plan_build
from modules.data_platform.connection import FetchLimitReachedError
from modules.data_platform.entry_sources import SourceError
from modules.data_platform.materialize import (
    new_layout,
    relabel_internal_asset,
    save_internal_asset,
    write_table_version,
)
from modules.data_platform.preparation_sql import apply_comments, input_entries, source_comments
from modules.data_platform.storage import VersionLayout

logger = get_logger(__name__)
HEARTBEAT_SECONDS = 5


class _BuildFailedError(Exception):
    def __init__(self, failed: dict[str, str], names: dict[str, str]) -> None:
        self.failed = failed
        parts = [f"{names.get(t, t)}（{reason}）" for t, reason in failed.items()]
        super().__init__(f"{len(failed)} 张表失败：" + "；".join(parts))


class _Watch:
    def __init__(self, session_factory: sessionmaker[Session], job_id: str, timeout: float) -> None:
        self._factory, self._job_id = session_factory, job_id
        self.timeout = timeout
        self._deadline = time.monotonic() + timeout
        self.cancelled = threading.Event()
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._loop, daemon=True)

    def remaining(self) -> float:
        return max(1.0, self._deadline - time.monotonic())

    def expired(self) -> str:

        if time.monotonic() < self._deadline:
            return ""
        return f"构建超过整体时限 {self.timeout:.0f} 秒，这张表没有开始生成"

    def should_stop(self) -> bool:
        return self.cancelled.is_set()

    def _beat(self) -> None:
        with self._factory() as session:
            job = session.get(CollectionJob, self._job_id)
            if job is None:
                return
            job.heartbeat_at = datetime.now(timezone.utc)
            if job.cancel_requested:
                self.cancelled.set()
            session.commit()

    def _loop(self) -> None:
        while not self._stop.wait(HEARTBEAT_SECONDS):
            try:
                self._beat()
            except Exception:  # noqa: BLE001
                logger.warning("collection_build_heartbeat_failed", job=self._job_id)

    def __enter__(self) -> _Watch:
        self._beat()
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join()


def run_build(
    job_id: str,
    session_factory: sessionmaker[Session],
    *,
    data_root: Path,
    reachable_space_ids: set[str] | None,
    bind_execution: Callable[[Session, CollectionJob], None] | None = None,
) -> None:

    task_run_id = None
    try:
        with session_factory() as session:
            task_run_id = session.scalar(
                select(CollectionJob.task_run_id).where(CollectionJob.id == job_id)
            )
    except Exception:  # noqa: BLE001
        task_run_id = None
    context = (
        structlog.contextvars.bound_contextvars(task_run_id=task_run_id)
        if task_run_id
        else nullcontext()
    )
    with context:
        _run_build(
            job_id,
            session_factory,
            data_root=data_root,
            reachable_space_ids=reachable_space_ids,
            bind_execution=bind_execution,
        )


def _run_build(
    job_id: str,
    session_factory: sessionmaker[Session],
    *,
    data_root: Path,
    reachable_space_ids: set[str] | None,
    bind_execution: Callable[[Session, CollectionJob], None] | None = None,
) -> None:
    spill = Path(data_root) / "_collection_build" / job_id
    snapshot_id: str | None = None
    try:
        timeout = get_settings().collection_build_timeout_seconds
        with _Watch(session_factory, job_id, timeout) as watch, session_factory() as session:
            job = session.get(CollectionJob, job_id)
            if job is None:
                return
            if job.cancel_requested or watch.should_stop():
                raise QueryCancelledError("已取消")
            if bind_execution is not None:
                bind_execution(session, job)
            record, draft = _load(session, job)
            snapshot = _start(session, job, record, draft)
            snapshot_id = snapshot.id
            tables, merged = _build_all(
                session,
                job,
                record,
                draft,
                snapshot,
                watch,
                data_root,
                spill,
                reachable_space_ids,
            )
            authorize = session.info.get("authorize_collection_run")
            if authorize is not None:
                authorize(session)
            _finish_ready(session, job, record, draft, snapshot, tables, merged)
    except QueryCancelledError:
        _finish_failed(session_factory, job_id, snapshot_id, "cancelled", {}, "已取消")
    except _BuildFailedError as exc:
        _finish_failed(session_factory, job_id, snapshot_id, "failed", exc.failed, str(exc))
    except AppError as exc:
        logger.info("collection_build_failed", job=job_id, error=exc.message)
        _finish_failed(session_factory, job_id, snapshot_id, "failed", {}, exc.message)
    except Exception as exc:  # noqa: BLE001
        logger.exception("collection_build_crashed", job=job_id)
        _finish_failed(session_factory, job_id, snapshot_id, "failed", {}, str(exc))
    finally:
        shutil.rmtree(spill, ignore_errors=True)


def _load(session: Session, job: CollectionJob) -> tuple[DatasetCollection, DatasetCollectionDraft]:

    session.info["tenant_id"] = job.tenant_id
    session.info["actor_id"] = job.actor_id
    record = session.get(DatasetCollection, job.collection_id)
    if record is None:
        raise AppError(f"数据集不存在: {job.collection_id}")
    if job.definition is None or job.definition_revision is None:
        raise ConflictError("旧作业未固定准备修订，请重新提交")

    if job.kind == "refresh" and record.published_revision != job.definition_revision:
        raise ConflictError("入队后数据集发布了新定义，请重新刷新")
    draft = DatasetCollectionDraft.model_validate(job.definition)
    session.info["collection_definition"] = draft
    session.info["collection_input_versions"] = job.input_versions or {}
    session.info["collection_job_id"] = job.id
    session.info["collection_revision"] = job.definition_revision
    return record, draft


def _start(
    session: Session, job: CollectionJob, record: DatasetCollection, draft: DatasetCollectionDraft
) -> CollectionSnapshot:

    session.execute(
        select(DatasetCollection.id).where(DatasetCollection.id == record.id).with_for_update()
    )
    snapshot = CollectionSnapshot(
        collection_id=record.id,
        tenant_id=job.tenant_id,
        number=collection_snapshots.next_number(session, record.id),
        definition_revision=job.definition_revision,
        trigger=job.trigger or ("publish" if job.kind == "publish" else "manual"),
        status="building",
        job_id=job.id,
        retry_of=job.retry_of,
        created_by=job.actor_id or "system",
    )
    session.add(snapshot)
    session.flush()
    job.snapshot_id = snapshot.id
    session.commit()
    return snapshot


def _carried(session: Session, job: CollectionJob) -> tuple[dict[str, dict], set[str]]:

    if not job.retry_of:
        return {}, set()
    assert job.definition_revision is not None

    failed = collection_snapshots.retryable(
        session, job.collection_id, job.retry_of, job.definition_revision
    )
    original = session.get(CollectionJob, failed.job_id) if failed.job_id else None
    return dict(failed.tables), set((original.requested_tables if original else None) or [])


def _build_all(
    session: Session,
    job: CollectionJob,
    record: DatasetCollection,
    draft: DatasetCollectionDraft,
    snapshot: CollectionSnapshot,
    watch: _Watch,
    data_root: Path,
    spill: Path,
    reachable: set[str] | None,
) -> tuple[dict[str, dict], dict[str, DatasetTableEntry]]:
    assert job.definition_revision is not None
    base = collection_snapshots.base_for(
        session, record.id, kind=job.kind, revision=job.definition_revision
    )
    carried, retried = _carried(session, job)
    requested: set[str] | None = None
    if job.kind == "refresh":
        requested = set(job.requested_tables or []) | retried
        if job.retry_of:
            job.requested_tables = sorted(requested)
            session.commit()

    unreachable = collections.unreachable_sources(session, draft) if job.kind == "publish" else {}

    seeded = set(
        session.scalars(
            select(FactoryImportSeed.table_id).where(FactoryImportSeed.job_id == job.id)
        )
    )
    plans = plan_build(
        draft,
        kind="publish" if job.kind == "publish" else "refresh",
        base=base,
        requested=requested,
        carried=carried,
        unreachable=unreachable,
        seeded=seeded,
        moved=collection_snapshots.moved_inputs(
            session, record.id, base, draft, job.input_versions or {}
        ),
    )
    entries = {e.id: e for e in draft.tables}
    todo = sum(1 for p in plans if p.data is None)
    progress: dict[str, Any] = {"total": todo, "done": 0, "current_table": "", "rows": 0}
    tables: dict[str, dict] = {}
    merged: dict[str, DatasetTableEntry] = {}
    failed: dict[str, str] = {}
    for plan in plans:
        if watch.should_stop():
            raise QueryCancelledError("已取消")
        entry = entries[plan.table_id]
        if plan.data is not None:
            tables[plan.table_id] = _row(plan, plan.data)
            continue
        broken = _failed_upstream(entry, draft, tables, failed)
        if broken:
            failed[entry.id] = f"上游「{entries[broken].name}」没有生成成功"
            continue
        if expired := watch.expired():
            failed[entry.id] = expired
            continue
        progress.update(
            current_table=entry.name, current_started_at=datetime.now(timezone.utc).isoformat()
        )
        _save_progress(session, job, snapshot, progress, tables)
        result, reason = _build_table(
            session,
            job,
            record,
            entry,
            tables,
            watch,
            data_root,
            spill,
            reachable,
            imported=entry.id in seeded,
        )
        if reason:
            failed[entry.id] = reason
            continue
        merged[entry.id] = result.pop("entry")
        tables[entry.id] = _row(plan, result)
        if result.pop("imported", False):
            tables[entry.id]["origin"] = "imported"
        progress["done"] += 1
        progress["rows"] += result["rows"]
        _save_progress(session, job, snapshot, progress, tables)
    if job.kind == "publish":
        for entry in draft.tables:
            if entry.storage_mode == "materialized":
                continue
            if entry.id in unreachable:
                merged[entry.id] = entry
                continue
            if expired := watch.expired():
                failed[entry.id] = expired
                continue

            comments = source_comments(session, entry)
            columns, _, reason = run_entry(
                session,
                entry,
                limit=0,
                reachable_space_ids=reachable,
                collection_id=record.id,
                timeout_seconds=watch.remaining(),
                should_stop=watch.should_stop,
                spill_dir=spill / f"_structure_{entry.id}",
                first_batch_rows=1,
                on_external_batch=_enough,
                schema_only=True,
            )
            checked = _merge_published_entry(entry, apply_comments(columns, comments), reason)
            if checked.availability != "available":
                failed[entry.id] = checked.unavailable_reason
            else:
                merged[entry.id] = checked
    if failed:
        raise _BuildFailedError(failed, {e.id: e.name for e in draft.tables})
    return tables, merged


def _enough(*_args: object) -> None:

    raise FetchLimitReachedError("只核对结构")


def _failed_upstream(
    entry: DatasetTableEntry,
    draft: DatasetCollectionDraft,
    tables: dict[str, dict],
    failed: dict[str, str],
) -> str:

    try:
        chain = input_entries(entry, draft, built=set(tables))
    except SourceError:
        return ""
    return next((t.id for t in chain if t.id in failed), "")


def _declared_where_empty(
    conn: Any, view: str, entry: DatasetTableEntry, columns: list[DatasetColumn]
) -> list[DatasetColumn]:

    declared = {c.column: c for c in entry.columns}
    suspects = [
        c.column
        for c in columns
        if c.type == "integer" and c.column in declared and declared[c.column].type != "integer"
    ]
    if not suspects:
        return columns
    counts = conn.execute(
        "SELECT "
        + ", ".join('count("' + name.replace('"', '""') + '")' for name in suspects)
        + f" FROM {view}"
    ).fetchone()
    empty = {name for name, count in zip(suspects, counts or (), strict=False) if count == 0}
    return [
        c.model_copy(
            update={
                "type": declared[c.column].type,
                "precision": declared[c.column].precision,
                "scale": declared[c.column].scale,
            }
        )
        if c.column in empty
        else c
        for c in columns
    ]


def _build_table(
    session: Session,
    job: CollectionJob,
    record: DatasetCollection,
    entry: DatasetTableEntry,
    tables: dict[str, dict],
    watch: _Watch,
    data_root: Path,
    spill: Path,
    reachable: set[str] | None,
    *,
    imported: bool = False,
) -> tuple[dict[str, Any], str]:

    layout = new_layout(session, data_root, record.id, entry.id)
    built = {t: collection_snapshots.table_path(data_root, v) for t, v in tables.items()}
    result: dict[str, Any] = {}

    comments = source_comments(session, entry)

    def consume(conn: Any, view: str, columns: list[Any]) -> None:
        columns = _declared_where_empty(conn, view, entry, columns)
        checked = _merge_published_entry(entry, apply_comments(columns, comments), "")
        if checked.availability != "available":
            raise ConflictError(checked.unavailable_reason)
        asset_id, version_id, rows = write_table_version(
            session,
            entry=checked,
            columns=checked.columns,
            collection_id=record.id,
            space_id=record.space_id,
            conn=conn,
            view=view,
            layout=layout,
        )
        result.update(asset_id=asset_id, version_id=version_id, rows=rows, entry=checked)

    seed = session.scalar(
        select(FactoryImportSeed).where(
            FactoryImportSeed.job_id == job.id, FactoryImportSeed.table_id == entry.id
        )
    )
    if seed is not None:
        reason = _from_seed(seed, consume, data_root, spill, layout.table_path(layout.source_id))
        result["imported"] = True
    elif imported:
        return {}, "导入的数据在构建途中不见了（被丢弃或被新的导入替换）：请重新导入"
    else:
        _, _, reason = run_entry(
            session,
            entry,
            limit=None,
            reachable_space_ids=reachable,
            check_grain_integrity=True,
            collection_id=record.id,
            consume=consume,
            built=built,
            extra_paths=[layout.table_path(layout.source_id)],
            timeout_seconds=watch.remaining(),
            should_stop=watch.should_stop,
            spill_dir=spill,
        )
    if reason:
        session.rollback()
        return {}, reason
    session.add(
        CollectionOutput(
            job_id=job.id,
            collection_id=record.id,
            revision=job.definition_revision,
            table_id=entry.id,
            asset_id=result["asset_id"],
            version_id=result["version_id"],
            definition=result["entry"].model_dump(mode="json"),
            inputs=job.input_versions or {},
        )
    )
    session.commit()
    return result, ""


def settle_seeds(
    session: Session, job_id: str, tables: dict[str, dict], version: str
) -> list[FactoryImportSeed]:

    now = datetime.now(timezone.utc)
    used = []
    for seed in session.scalars(
        select(FactoryImportSeed).where(FactoryImportSeed.job_id == job_id)
    ):
        if (tables.get(seed.table_id) or {}).get("origin") == "imported":
            seed.used_at, seed.used_version, seed.file = now, version, b""
            used.append(seed)
        seed.job_id = None
    return used


def _from_seed(
    seed: FactoryImportSeed,
    consume: Callable[[Any, str, list[Any]], None],
    data_root: Path,
    spill: Path,
    output: Path,
) -> str:

    spill.mkdir(parents=True, exist_ok=True)
    if seed.copy_from:
        source = seed.copy_from
        path = VersionLayout(data_root, source["asset_id"], source["version_id"]).table_path(
            source["asset_id"]
        )
        if not path.exists():
            return (
                "原本那一版数据已经不在了（过期回收），副本拿不到首版数据：请在原本刷新后重新复制"
            )
    else:
        path = spill / f"_import_{seed.table_id}.parquet"
        path.write_bytes(seed.file)
    quoted = str(path).replace("'", "''")
    try:
        with sandboxed(data_root, allowed_paths=[path, output], timezone="UTC") as conn:
            conn.execute(f"CREATE VIEW imported AS SELECT * FROM read_parquet('{quoted}')")
            columns = [DatasetColumn.model_validate(c) for c in seed.columns]
            consume(conn, "imported", columns)
    except (AppError, duckdb.Error) as error:
        return f"导入的数据写不进去：{getattr(error, 'message', None) or error}"
    return ""


def _row(plan: TablePlan, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "asset_id": data["asset_id"],
        "version_id": data["version_id"],
        "rows": int(data.get("rows") or 0),
        "origin": plan.origin,
        "from_number": plan.from_number,
        **({"note": plan.note} if plan.note else {}),
    }


def _save_progress(
    session: Session,
    job: CollectionJob,
    snapshot: CollectionSnapshot,
    progress: dict[str, Any],
    tables: dict[str, dict],
) -> None:
    session.execute(
        update(CollectionJob).where(CollectionJob.id == job.id).values(progress=dict(progress))
    )
    session.execute(
        update(CollectionSnapshot)
        .where(CollectionSnapshot.id == snapshot.id)
        .values(tables=dict(tables))
    )
    session.commit()


def _finish_ready(
    session: Session,
    job: CollectionJob,
    record: DatasetCollection,
    draft: DatasetCollectionDraft,
    snapshot: CollectionSnapshot,
    tables: dict[str, dict],
    merged: dict[str, DatasetTableEntry],
) -> None:

    now = datetime.now(timezone.utc)

    status = session.scalar(
        select(CollectionJob.status).where(CollectionJob.id == job.id).with_for_update()
    )
    if status != "running":
        session.rollback()
        logger.warning("collection_build_no_longer_running", job=job.id, status=status)
        return
    checked = {**_checked_entries(session, draft, tables), **merged}

    preview = job.change_id is not None
    staged = job.deployment_id is not None or preview
    if not staged:
        _register_and_activate(session, job, record, draft, tables, checked)
    revision = job.definition_revision
    definition: dict[str, Any] = job.definition or {}
    if job.kind == "publish":
        definition = _write_revision(session, job, record, draft, checked)
        if not staged:
            _point_revision(session, record, revision, definition, now)
    session.execute(
        update(CollectionSnapshot)
        .where(CollectionSnapshot.id == snapshot.id, CollectionSnapshot.status == "building")
        .values(
            status="preview" if preview else "staged" if staged else "ready",
            tables=tables,
            finished_at=now,
        )
    )
    if preview:
        assert job.change_id is not None
        version_references.acquire(
            session,
            [(t["asset_id"], t["version_id"]) for t in tables.values()],
            kind="code_change",
            owner_id=job.change_id,
        )
    if not staged:
        used = settle_seeds(session, job.id, tables, str(snapshot.number))
        add_for_seeds(
            session,
            used,
            kind="data_applied",
            event_key=f"data:{job.id}",
            ref_id=job.id,
            users={job.actor_id},
        )
    done = session.get(CollectionJob, job.id)
    assert done is not None

    if (
        not staged
        and job.task_run_id is None
        and collection_jobs.published_models_bound(session, job.collection_id)
    ):
        done.follow = CollectionFollow(
            stage="replicas", snapshot_number=snapshot.number, started_at=now
        ).model_dump(mode="json")
    else:
        done.status, done.finished_at = "success", now
    done.result = {"published_revision": revision, "tables": definition.get("tables", [])}
    done.progress = {**(done.progress or {}), "current_table": ""}
    version_references.release(session, kind="collection_job", owner_id=job.id)
    session.commit()


def _register_and_activate(
    session: Session,
    job: CollectionJob,
    record: DatasetCollection,
    draft: DatasetCollectionDraft,
    tables: dict[str, dict],
    checked: dict[str, DatasetTableEntry],
) -> None:
    declared = {e.id: e for e in draft.tables}
    names = {e.id: e.name for e in draft.tables}
    for table_id, table in tables.items():
        if table["origin"] == "reused":
            if job.kind == "publish":
                relabel_internal_asset(session, entry=declared[table_id], collection_id=record.id)
        else:
            entry = checked.get(table_id)
            if entry is None:
                raise AppError(
                    f"表「{names.get(table_id, table_id)}」的数据没有产出记录，"
                    "无法登记，请重新发布或刷新"
                )
            save_internal_asset(
                session,
                entry=entry,
                columns=entry.columns,
                collection_id=record.id,
                space_id=record.space_id,
            )
    for table in tables.values():
        versioning.activate_version(
            session, source_id=table["asset_id"], version_id=table["version_id"]
        )


def _write_revision(
    session: Session,
    job: CollectionJob,
    record: DatasetCollection,
    draft: DatasetCollectionDraft,
    checked: dict[str, DatasetTableEntry],
) -> dict[str, Any]:

    revision = job.definition_revision
    entries = [
        checked.get(e.id)
        or e.model_copy(update={"availability": "available", "unavailable_reason": ""})
        for e in draft.tables
    ]
    definition = draft.model_copy(update={"tables": entries}).model_dump(mode="json")
    prior = session.get(CollectionRevision, (record.id, revision))
    if prior is None:
        session.add(
            CollectionRevision(
                collection_id=record.id,
                revision=revision,
                tenant_id=job.tenant_id,
                definition=definition,
            )
        )
        return definition
    return dict(prior.definition)


def _point_revision(
    session: Session,
    record: DatasetCollection,
    revision: int | None,
    definition: dict[str, Any],
    now: datetime,
) -> None:

    draft_revision = session.execute(
        update(DatasetCollection)
        .where(
            DatasetCollection.id == record.id,
            or_(
                DatasetCollection.published_revision.is_(None),
                DatasetCollection.published_revision <= revision,
            ),
        )
        .values(published_revision=revision, published_draft=definition, updated_at=now)
        .returning(DatasetCollection.draft_revision)
    ).scalar_one_or_none()
    if draft_revision is None:
        raise ConflictError("构建期间数据集发布了更新的定义，这一修订不再发布")
    if draft_revision == revision:
        session.execute(
            update(DatasetCollection)
            .where(DatasetCollection.id == record.id)
            .values(draft=definition)
        )


def promote_staged(session: Session, job_id: str) -> None:

    job = session.get(CollectionJob, job_id, populate_existing=True)
    if job is None or job.status != "success" or not job.snapshot_id:
        raise ConflictError("部署构建没有成功完成，不能上线")
    snapshot = session.scalar(
        select(CollectionSnapshot)
        .where(CollectionSnapshot.id == job.snapshot_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    record = session.get(DatasetCollection, job.collection_id, populate_existing=True)
    if snapshot is None or snapshot.status != "staged" or record is None:
        raise ConflictError("部署构建的数据版本已失效，请重新部署")
    draft = DatasetCollectionDraft.model_validate(job.definition)
    checked = _checked_entries(session, draft, snapshot.tables)
    _register_and_activate(session, job, record, draft, snapshot.tables, checked)
    revision = session.get(CollectionRevision, (record.id, job.definition_revision))
    if revision is None:
        raise ConflictError("部署构建的定义修订不存在")
    _point_revision(
        session,
        record,
        job.definition_revision,
        dict(revision.definition),
        datetime.now(timezone.utc),
    )
    snapshot.status = "ready"


def abandon_staged(session: Session, job_id: str) -> None:

    job = session.get(CollectionJob, job_id)
    if job is None or not job.snapshot_id:
        return
    session.execute(
        update(CollectionSnapshot)
        .where(CollectionSnapshot.id == job.snapshot_id, CollectionSnapshot.status == "staged")
        .values(status="failed", finished_at=datetime.now(timezone.utc))
    )


def _checked_entries(
    session: Session, draft: DatasetCollectionDraft, tables: dict[str, dict]
) -> dict[str, DatasetTableEntry]:

    entries = {e.id: e for e in draft.tables}
    checked: dict[str, DatasetTableEntry] = {}
    for table_id, row in tables.items():
        output = session.scalars(
            select(CollectionOutput)
            .where(
                CollectionOutput.asset_id == row["asset_id"],
                CollectionOutput.version_id == row["version_id"],
            )
            .limit(1)
        ).first()
        if output is not None:
            columns = DatasetTableEntry.model_validate(output.definition).columns
            checked[table_id] = _merge_published_entry(entries[table_id], columns, "")
    return checked


def _finish_failed(
    session_factory: sessionmaker[Session],
    job_id: str,
    snapshot_id: str | None,
    status: str,
    failed: dict[str, str],
    error: str,
) -> None:

    now = datetime.now(timezone.utc)
    with session_factory() as session:
        ended = session.execute(
            update(CollectionJob)
            .where(CollectionJob.id == job_id, CollectionJob.status == "running")
            .values(status=status, error=error, finished_at=now)
            .returning(CollectionJob.id)
        ).scalar_one_or_none()
        if ended is not None:
            version_references.release(session, kind="collection_job", owner_id=job_id)
            job = session.get(CollectionJob, job_id, populate_existing=True)
            if job is not None:
                collection_jobs.notify_failed(session, job)
        if snapshot_id:
            session.execute(
                update(CollectionSnapshot)
                .where(
                    CollectionSnapshot.id == snapshot_id, CollectionSnapshot.status == "building"
                )
                .values(status=status, failed_tables=failed, finished_at=now)
            )
        session.commit()


__all__ = ["run_build"]
