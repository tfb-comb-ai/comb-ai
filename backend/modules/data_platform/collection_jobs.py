from __future__ import annotations

import json
import re
import tempfile
import time
from collections.abc import Callable, Mapping, Sequence
from contextlib import suppress
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Literal, cast

import duckdb
import pyarrow as pa
from pydantic import ValidationError
from sqlalchemy import Table, func, literal_column, or_, select, text
from sqlalchemy.orm import Session, sessionmaker

from contracts.dataset import DatasetColumn
from contracts.dataset_collection import (
    DatasetCollectionDraft,
    DatasetTableEntry,
    PythonSource,
    SqlSource,
    TableAssetSource,
)
from contracts.errors import AppError, ConflictError, ErrorCode, InvalidRequestError, not_found
from contracts.prep_steps import CastColumn, CompositeKey, RenameColumn
from contracts.sql import ExternalSource
from core.duckdb_sandbox import QueryCancelledError, QueryTimeoutError, interrupt_after, sandboxed
from core.settings import get_settings
from db import notices
from db.code_models import CodeDeployment, CodeEnvironment, CodeRepo, FactoryImportSeed
from db.models import (
    CollectionJob,
    CollectionRevision,
    CollectionSnapshot,
    CubeModelArtifact,
    DatasetCollection,
    SemanticModel,
    SemanticModelRelease,
)
from modules.data_platform import collection_snapshots, job_slots, version_references, versioning
from modules.data_platform.collection_revisions import keep_inputs, require_revision
from modules.data_platform.connection import FetchLimitReachedError
from modules.data_platform.external_sql import DIRECT_ALIAS
from modules.data_platform.prep import apply_steps, result_columns
from modules.data_platform.preparation_sql import (
    authorized_paths,
    external_paths,
    fetch_externals,
    input_entries,
    register_inputs,
)
from modules.data_platform.preview_store import (
    PREVIEW_TTL_SECONDS,
    PreviewWriter,
    stored_files,
    write_preview,
)

PREVIEW_ROWS = 200
BUILD_KINDS = ("publish", "refresh")
_SEEDS = cast(Table, FactoryImportSeed.__table__)
_COLLECTIONS = cast(Table, DatasetCollection.__table__)

_INSTANCE = re.compile(r"__[0-9a-f]{8}$")


def _pin_inputs(session: Session, entries: list[DatasetTableEntry]) -> dict[str, str | None]:

    inputs: dict[str, str | None] = {}
    for source in _pinned_assets(entries):
        try:
            inputs[source] = versioning.current_version(session, source).version_id
        except AppError:
            inputs[source] = None

    for entry in entries:
        if isinstance(entry.source, SqlSource):
            for connection_id in entry.source.connection_ids:
                inputs[f"connection:{connection_id}"] = None
    return inputs


def _with_pins(
    inputs: dict[str, str | None], pins: Mapping[str, str] | None
) -> dict[str, str | None]:

    if not pins:
        return inputs
    unknown = sorted(set(pins) - set(inputs))
    if unknown:
        raise InvalidRequestError(f"指定版本的表资产不是这一单要读的：{'、'.join(unknown)}")
    return {**inputs, **pins}


def enqueue(
    session: Session,
    *,
    collection_id: str,
    kind: str,
    table_id: str = "",
    actor_id: str = "",
    expected_revision: int | None = None,
    retry_of: str | None = None,
    definition: DatasetCollectionDraft | None = None,
    revision: int | None = None,
    deployment_id: str | None = None,
    change_id: str | None = None,
    trigger: str | None = None,
    pins: Mapping[str, str] | None = None,
    job_id: str | None = None,
) -> CollectionJob:

    record = session.scalar(
        select(DatasetCollection)
        .where(DatasetCollection.id == collection_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )

    if record is None and definition is None:
        raise ConflictError("数据集不存在")
    if (
        expected_revision is not None
        and record is not None
        and record.draft_revision != expected_revision
    ):
        raise ConflictError("数据集已被修改，请重新加载后提交")
    if retry_of and record is not None:
        collection_snapshots.retryable(session, collection_id, retry_of, record.draft_revision)
    if definition is not None:
        draft = definition
    else:
        assert record is not None
        draft = DatasetCollectionDraft.model_validate(record.draft)
    selected = (
        draft.tables
        if kind == "publish"
        else [entry for entry in draft.tables if entry.id == table_id]
    )
    dependencies = {item.id: item for entry in selected for item in input_entries(entry, draft)}
    inputs = _with_pins(_pin_inputs(session, list(dependencies.values())), pins)
    if deployment_id is None:
        job_slots.require_slot(session, actor_id)
    job = CollectionJob(
        **({"id": job_id} if job_id else {}),
        definition=draft.model_dump(mode="json"),
        definition_revision=(
            revision if revision is not None else record.draft_revision if record else 0
        ),
        deployment_id=deployment_id,
        change_id=change_id,
        input_versions=inputs,
        collection_id=collection_id,
        kind=kind,
        table_id=table_id,
        actor_id=actor_id,
        tenant_id=session.info.get("tenant_id", "default"),
        trigger=trigger or ("publish" if kind == "publish" else None),
        retry_of=retry_of,
    )
    session.add(job)
    session.flush()
    keep_inputs(session, inputs, job.id)
    return job


def enqueue_refresh(
    session: Session,
    *,
    collection_id: str,
    actor_id: str,
    trigger: Literal["manual", "schedule"],
    tables: list[str] | None,
    retry_of: str | None = None,
    task_run_id: str | None = None,
    pins: Mapping[str, str] | None = None,
    deployment_id: str | None = None,
) -> CollectionJob:

    record = session.scalar(
        select(DatasetCollection)
        .where(DatasetCollection.id == collection_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if record is None:
        raise ConflictError("数据集不存在")
    if record.published_revision is None:
        raise ConflictError("数据集还没发布过，先发布再刷新")
    if retry_of:
        collection_snapshots.retryable(session, collection_id, retry_of, record.published_revision)
    stored = session.get(CollectionRevision, (collection_id, record.published_revision))
    if stored is None:  # pragma: no cover - 发布必写修订
        raise ConflictError("已发布的定义修订不存在")
    definition = DatasetCollectionDraft.model_validate(stored.definition)
    materialized = [e.id for e in definition.tables if e.storage_mode == "materialized"]
    if tables is None:
        tables = materialized
    unknown = sorted(set(tables) - set(materialized))
    if unknown:
        raise ConflictError(f"这些表不需要生成数据或不存在：{'、'.join(unknown)}")
    if not tables and retry_of is None:
        raise ConflictError("没有选中要刷新的表")
    if retry_of is None and task_run_id is None and not pins:
        same = session.scalars(
            select(CollectionJob).where(
                CollectionJob.collection_id == collection_id,
                CollectionJob.kind == "refresh",
                CollectionJob.status == "queued",
                CollectionJob.retry_of.is_(None),
                CollectionJob.task_run_id.is_(None),
                CollectionJob.definition_revision == record.published_revision,
            )
        ).all()
        for queued in same:
            if sorted(queued.requested_tables or []) == sorted(tables):
                return queued
    deps = {i.id: i for e in definition.tables for i in input_entries(e, definition)}
    inputs = _with_pins(_pin_inputs(session, list(deps.values())), pins)
    if deployment_id is None and task_run_id is None:
        job_slots.require_slot(session, actor_id)
    job = CollectionJob(
        definition=definition.model_dump(mode="json"),
        definition_revision=record.published_revision,
        input_versions=inputs,
        collection_id=collection_id,
        kind="refresh",
        actor_id=actor_id,
        trigger=trigger,
        requested_tables=tables,
        retry_of=retry_of,
        task_run_id=task_run_id,
        deployment_id=deployment_id,
        tenant_id=session.info.get("tenant_id", record.tenant_id or "default"),
    )
    session.add(job)
    session.flush()
    keep_inputs(session, inputs, job.id)
    return job


def _pinned_assets(entries: list[DatasetTableEntry]) -> set[str]:

    assets: set[str] = set()
    for entry in entries:
        if isinstance(entry.source, TableAssetSource):
            assets.add(entry.source.table_asset_id)
        elif isinstance(entry.source, (SqlSource, PythonSource)):
            for item in entry.source.inputs:
                if item.table_asset_id:
                    assets.add(item.table_asset_id)
    return assets


def claim_next(session: Session, *, kinds: tuple[str, ...] = ("preview",)) -> CollectionJob | None:

    job = session.execute(
        select(CollectionJob)
        .where(CollectionJob.status == "queued", CollectionJob.kind.in_(kinds))
        .order_by(CollectionJob.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    ).scalar_one_or_none()
    if job is not None:
        job.status = "running"
        job.started_at = datetime.now(timezone.utc)
        job.heartbeat_at = job.started_at
        session.flush()
    return job


_DEPLOYING = ("queued", "running")
_PRODUCTION = "production"


def deploying_collections(session: Session) -> set[str]:

    return {str(collection_id) for (collection_id,) in session.execute(_deploying_ids())}


def _deploying_ids() -> Any:
    collections = DatasetCollection.__table__
    repos, environments = CodeRepo.__table__, CodeEnvironment.__table__
    deployments = CodeDeployment.__table__
    return (
        select(collections.c.id)
        .join(repos, repos.c.space_id == collections.c.space_id)
        .join(
            environments,
            (environments.c.repo_id == repos.c.id)
            & or_(
                environments.c.id == collections.c.environment_id,
                (collections.c.environment_id.is_(None)) & (environments.c.name == _PRODUCTION),
            ),
        )
        .join(deployments, deployments.c.environment_id == environments.c.id)
        .where(deployments.c.status.in_(_DEPLOYING))
        .distinct()
    )


def published_models_bound(session: Session, collection_id: str) -> list[str]:

    artifact = CubeModelArtifact
    return list(
        session.scalars(
            select(SemanticModel.id)
            .join(
                SemanticModelRelease,
                (SemanticModelRelease.id == SemanticModel.published_release_id)
                & (SemanticModelRelease.model_id == SemanticModel.id),
            )
            .join(artifact, artifact.id == SemanticModelRelease.artifact_id)
            .where(
                SemanticModel.environment_id.is_(None),
                func.jsonb_path_exists(
                    artifact.definition,
                    literal_column("'$.bindings.* ? (@.collection_id == $c)'::jsonpath"),
                    func.jsonb_build_object("c", collection_id),
                ),
            )
            .order_by(SemanticModel.id)
        )
    )


def claim_next_build(session: Session, *, tenant_limit: int = 0) -> CollectionJob | None:

    session.execute(text("SELECT pg_advisory_xact_lock(hashtext('collection_build_claim'))"))

    building = (
        CollectionJob.status == "running",
        CollectionJob.kind.in_(BUILD_KINDS),
        CollectionJob.follow.is_(None),
    )
    running = select(CollectionJob.collection_id).where(*building)
    full = (
        select(CollectionJob.tenant_id)
        .where(*building)
        .group_by(CollectionJob.tenant_id)
        .having(func.count() >= tenant_limit)
    )
    job = session.execute(
        select(CollectionJob)
        .where(
            CollectionJob.status == "queued",
            CollectionJob.kind.in_(BUILD_KINDS),
            CollectionJob.collection_id.not_in(running),
            *([CollectionJob.tenant_id.not_in(full)] if tenant_limit > 0 else []),
            or_(
                CollectionJob.kind != "refresh",
                CollectionJob.deployment_id.is_not(None),
                CollectionJob.collection_id.not_in(_deploying_ids()),
            ),
        )
        .order_by(CollectionJob.created_at)
        .limit(1)
        .with_for_update(skip_locked=True)
    ).scalar_one_or_none()
    if job is not None:
        now = datetime.now(timezone.utc)
        job.status, job.started_at, job.heartbeat_at = "running", now, now
        session.flush()
    return job


def request_cancel(session: Session, job_id: str) -> CollectionJob:

    job = session.get(CollectionJob, job_id, with_for_update=True, populate_existing=True)
    if job is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"作业不存在: {job_id}")
    if job.status == "queued":
        job.status, job.error = "cancelled", "已取消（还没开始）"
        job.finished_at = datetime.now(timezone.utc)
        version_references.release(session, kind="collection_job", owner_id=job_id)
    elif job.status == "running":
        job.cancel_requested = True
    session.flush()
    return job


def notify_failed(session: Session, job: CollectionJob) -> None:

    if (
        job.status != "failed"
        or job.kind not in BUILD_KINDS
        or job.deployment_id
        or job.trigger == "schedule"
    ):
        return
    event_key = f"build:{job.task_run_id or job.id}:{job.collection_id}"

    seeds, collections = _SEEDS.c, _COLLECTIONS.c
    imported = session.execute(
        select(
            seeds.repo_id,
            seeds.kind,
            seeds.code,
            seeds.created_by,
            seeds.tenant_id,
            seeds.copy_from,
        ).where(seeds.job_id == job.id, seeds.copy_from.is_(None))
    ).all()
    if imported:
        notices.add_for_seeds(
            session,
            imported,
            kind="import_failed",
            event_key=event_key,
            ref_id=job.id,
            users={job.actor_id},
            detail=job.error or "",
        )
        return
    found = session.execute(
        select(collections.space_id, collections.draft["name"].astext.label("name")).where(
            collections.id == job.collection_id
        )
    ).one_or_none()
    if found is None:
        return
    code = _INSTANCE.sub("", job.collection_id)
    notices.add(
        session,
        tenant_id=job.tenant_id,
        users={job.actor_id},
        kind="build_failed",
        event_key=event_key,
        space_id=found.space_id,
        source="data",
        ref_id=job.id,
        title=found.name or code,
        resources=[{"kind": "dataset", "code": code}],
        detail=job.error or "",
    )


def reclaim_stale_builds(session: Session, *, now: datetime, stale_seconds: int = 120) -> int:

    cutoff = now - timedelta(seconds=stale_seconds)
    stale = session.scalars(
        select(CollectionJob)
        .where(
            CollectionJob.status == "running",
            CollectionJob.kind.in_((*BUILD_KINDS, "preview", "materialize")),
            CollectionJob.follow.is_(None),
            func.coalesce(
                CollectionJob.heartbeat_at, CollectionJob.started_at, CollectionJob.created_at
            )
            < cutoff,
        )
        .with_for_update(skip_locked=True)
    ).all()
    for job in stale:
        job.status, job.finished_at = "failed", now
        job.error = "执行中断：逐表物化已下线" if job.kind == "materialize" else "执行中断，请重试"
        if job.kind == "preview" and job.result is not None:
            job.result = {
                **job.result,
                "complete": False,
                "has_more": False,
                "total_rows": None,
                "matched_rows": None,
            }
        _release_or_keep_preview_inputs(session, job)
        if job.snapshot_id:
            snap = session.get(CollectionSnapshot, job.snapshot_id)
            if snap is not None and snap.status == "building":
                snap.status, snap.finished_at = "failed", now
        notify_failed(session, job)
    session.flush()
    return len(stale)


def active_build(
    session: Session, collection_id: str, *, tenant_id: str | None = None
) -> CollectionJob | None:

    query = select(CollectionJob).where(
        CollectionJob.collection_id == collection_id,
        CollectionJob.kind.in_(BUILD_KINDS),
        CollectionJob.status.in_(("queued", "running")),
    )
    if tenant_id is not None:
        query = query.where(CollectionJob.tenant_id == tenant_id)
    return session.scalar(query.order_by(CollectionJob.created_at.desc()).limit(1))


def run_entry(
    session: Session,
    entry: DatasetTableEntry,
    *,
    limit: int | None,
    reachable_space_ids: set[str] | None = None,
    check_grain_integrity: bool = False,
    collection_id: str | None = None,
    consume: Callable[[duckdb.DuckDBPyConnection, str, list[DatasetColumn]], None] | None = None,
    built: Mapping[str, Path | list[Path]] | None = None,
    extra_paths: Sequence[Path] = (),
    timeout_seconds: float = 60,
    should_stop: Callable[[], bool] | None = None,
    spill_dir: Path | None = None,
    first_batch_rows: int | None = None,
    batch_rows: int = 50_000,
    on_external_batch: Callable[[DatasetTableEntry, ExternalSource, pa.Table, dict[str, str]], None]
    | None = None,
    final_result_only: bool = False,
    schema_only: bool = False,
) -> tuple[list[DatasetColumn], list[dict[str, Any]], str]:

    deadline = time.monotonic() + timeout_seconds
    draft = session.info.get("collection_definition")
    try:
        authorize = session.info.get("authorize_collection_run")
        if authorize is not None:
            authorize(session)
        entries = input_entries(entry, draft, built=set(built or {}))

        paths = authorized_paths(
            session, entries, reachable_space_ids, collection_id, built=built
        ) + list(extra_paths)

        live = fetch_externals(
            session,
            entries,
            data_root=get_settings().data_root,
            spill_dir=spill_dir,
            should_stop=should_stop,
            built=set(built or {}),
            deadline=deadline,
            first_batch_rows=first_batch_rows,
            batch_rows=batch_rows,
            on_external_batch=on_external_batch,
            final_result_only=(
                final_result_only
                and consume is not None
                and on_external_batch is not None
                and not check_grain_integrity
            ),
            schema_only=schema_only,
        )
        paths += external_paths(live)
        with (
            sandboxed(get_settings().data_root, allowed_paths=paths, timezone="UTC") as conn,
            interrupt_after(conn, max(1.0, deadline - time.monotonic()), should_stop=should_stop),
        ):
            column_labels: dict[str, str] = {}
            source = register_inputs(
                conn,
                session,
                entries,
                reachable_space_ids,
                collection_id,
                live,
                built=built,
                column_labels=column_labels,
            )
            conn.execute(f"CREATE TEMP VIEW __shuzi_src AS SELECT * FROM {source}")
            view = apply_steps(
                conn,
                source_view="__shuzi_src",
                steps=entry.prep_steps,
                prefix="__shuzi_prep_",
                column_labels=column_labels,
            )
            if check_grain_integrity:
                reason = _grain_taint_reason(conn, entry)
                if reason:
                    return [], [], reason
            columns = result_columns(conn, view, column_labels=column_labels)
            if consume:
                consume(conn, view, columns)
                return columns, [], ""
            if limit is None:
                cursor = conn.execute(f"SELECT * FROM {view}")
                while cursor.fetchmany(4096):
                    pass
                return columns, [], ""

            tail = f" LIMIT {int(limit)}" if limit is not None else ""
            cursor = conn.execute(f"SELECT * FROM {view}{tail}")
            names = [c[0] for c in cursor.description or []]
            rows = [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]
            return columns, rows, ""
    except AppError as exc:
        _raise_if_cancelled(should_stop, exc)

        return [], [], str(exc)
    except (duckdb.Error, QueryTimeoutError) as exc:
        _raise_if_cancelled(should_stop, exc)
        return [], [], str(exc)


def _raise_if_cancelled(should_stop: Callable[[], bool] | None, exc: Exception) -> None:

    if should_stop is not None and should_stop():
        raise QueryCancelledError("已取消") from exc


def _null_count(conn: duckdb.DuckDBPyConnection, view: str, column: str) -> int:
    row = conn.execute(f'SELECT COUNT(*) FROM {view} WHERE "{column}" IS NULL').fetchone()
    return int(row[0]) if row else 0


def _grain_taint_reason(conn: duckdb.DuckDBPyConnection, entry: DatasetTableEntry) -> str:

    tainted: dict[str, str] = {}
    for index, step in enumerate(entry.prep_steps):
        if isinstance(step, CastColumn):
            pre_view = "__shuzi_src" if index == 0 else f"__shuzi_prep_{index - 1}"
            post_view = f"__shuzi_prep_{index}"
            before = _null_count(conn, pre_view, step.column)
            after = _null_count(conn, post_view, step.column)
            if after > before:
                tainted[step.column] = (
                    f"第 {index + 1} 步（cast_column）把列 {step.column} 转成 "
                    f"{step.type} 时，有 {after - before} 个源值转不过去变成了 NULL"
                )
        elif isinstance(step, RenameColumn) and step.column in tainted:
            tainted[step.to] = tainted.pop(step.column)
        elif isinstance(step, CompositeKey):
            hit = [f for f in step.fields if f in tainted]
            if hit:
                names = "、".join(hit)
                return (
                    f"第 {index + 1} 步组合键 {step.column} 用到的字段（{names}）"
                    f"带有类型转换失败产生的 NULL：{tainted[hit[0]]}；"
                    "不同的源值会被 null_encoding 占位符折叠成同一个键"
                )
    for name in entry.grain:
        if name in tainted:
            return f"粒度列 {name} 带有类型转换失败产生的 NULL：{tainted[name]}"
    return ""


def execute(
    job_id: str,
    session_factory: sessionmaker[Session],
    *,
    data_root: Path | None = None,
    reachable_space_ids: set[str] | None = None,
    bind_execution: Callable[[Session, CollectionJob], None] | None = None,
) -> None:

    with session_factory() as session:
        job = session.get(CollectionJob, job_id)
        if job is None:
            return
        kind, collection_id, table_id = job.kind, job.collection_id, job.table_id
        tenant_id, actor_id = job.tenant_id, job.actor_id

    if kind in BUILD_KINDS:
        from modules.data_platform import collection_builds

        collection_builds.run_build(
            job_id,
            session_factory,
            data_root=data_root or get_settings().data_root,
            reachable_space_ids=reachable_space_ids,
            bind_execution=bind_execution,
        )
        return

    from modules.data_platform.collection_builds import _Watch

    try:
        timeout = get_settings().collection_preview_timeout_seconds
        with _Watch(session_factory, job_id, timeout) as watch, session_factory() as session:
            if kind != "preview":
                raise AppError("逐表物化已下线，请通过发布 / 刷新生成数据")
            if watch.should_stop():
                raise QueryCancelledError("已取消")
            session.info["tenant_id"] = tenant_id
            session.info["actor_id"] = actor_id
            if bind_execution is not None:
                bind_execution(session, job)

            change = job.trigger == "change"
            record = session.get(DatasetCollection, collection_id)
            if record is None and not change:
                raise AppError(f"集合不存在: {collection_id}")
            if job.definition is None or job.definition_revision is None:
                raise ConflictError("旧作业未固定准备修订，请重新提交")
            draft = DatasetCollectionDraft.model_validate(job.definition)
            expected_revision = job.definition_revision
            session.info["collection_input_versions"] = job.input_versions or {}
            session.info["collection_definition"] = draft
            session.info["collection_job_id"] = job_id
            session.info["collection_revision"] = expected_revision

            if not change and record is not None and record.draft_revision != expected_revision:
                raise ConflictError("入队后草稿已更新，请按当前修订重新提交")
            result = _run_preview(
                session,
                draft,
                table_id,
                reachable_space_ids,
                collection_id,
                data_root,
                timeout_seconds=watch.remaining(),
                should_stop=watch.should_stop,
                on_progress=lambda result: _preview_progress(
                    session_factory, job, result, bind_execution, watch.cancelled.set
                ),
            )
            authorize = session.info.get("authorize_collection_run")
            if authorize is not None:
                authorize(session)
            session.commit()
        _finish(session_factory, job_id, status="success", result=result)
    except QueryCancelledError:
        _finish(session_factory, job_id, status="cancelled", error="已取消")
    except Exception as exc:
        _finish(session_factory, job_id, status="failed", error=str(exc))


def _run_preview(
    session: Session,
    draft: DatasetCollectionDraft,
    table_id: str,
    reachable_space_ids: set[str] | None,
    collection_id: str,
    data_root: Path | None = None,
    *,
    timeout_seconds: float | None = None,
    should_stop: Callable[[], bool] | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    entry = next((t for t in draft.tables if t.id == table_id), None)
    if entry is None:
        raise AppError(f"集合里没有这个表入口: {table_id}")
    root = data_root or get_settings().data_root
    job_id = session.info["collection_job_id"]
    writer = PreviewWriter(root, job_id, on_progress=on_progress, should_stop=should_stop)
    early = False
    cap = get_settings().collection_preview_max_rows

    def on_batch(
        current: DatasetTableEntry, source: ExternalSource, table: pa.Table, labels: dict[str, str]
    ) -> None:
        nonlocal early

        if current.id == entry.id and source.alias == DIRECT_ALIAS and not entry.prep_steps:
            early = True
            if cap:
                room = cap - writer.rows
                if table.num_rows > room:
                    writer.capped = True
                    table = table.slice(0, max(room, 0))
            if table.num_rows or not writer.columns:
                writer.append(table, column_labels=labels)
            if writer.capped:
                raise FetchLimitReachedError("预览行数已到上限")

    def consume(conn: duckdb.DuckDBPyConnection, view: str, columns: list[DatasetColumn]) -> None:
        if not early:
            write_preview(root, job_id, conn, view, writer=writer, columns=columns)

    spill_root = root / "_collection_preview_spill"
    spill_root.mkdir(parents=True, exist_ok=True)

    sampled: list[bool] = []
    try:
        with tempfile.TemporaryDirectory(prefix=f"{job_id}-", dir=spill_root) as directory:
            stored = _stored_upstreams(
                session, draft, entry, collection_id, root, Path(directory) / "_stored", sampled
            )
            columns, _, reason = run_entry(
                session,
                entry,
                limit=None,
                built=stored,
                reachable_space_ids=reachable_space_ids,
                collection_id=collection_id,
                consume=consume,
                spill_dir=Path(directory),
                first_batch_rows=PREVIEW_ROWS,
                batch_rows=5000,
                timeout_seconds=(
                    timeout_seconds
                    if timeout_seconds is not None
                    else get_settings().collection_preview_timeout_seconds
                ),
                should_stop=should_stop,
                on_external_batch=on_batch,
                final_result_only=True,
            )
            if reason:
                raise AppError(reason)
            writer.capped = writer.capped or bool(sampled)
            return writer.finish(columns)
    except Exception:
        with suppress(Exception):
            writer.stop()
        raise


def _stored_upstreams(
    session: Session,
    draft: DatasetCollectionDraft,
    entry: DatasetTableEntry,
    collection_id: str,
    root: Path,
    directory: Path,
    sampled: list[bool] | None = None,
) -> dict[str, Path | list[Path]]:

    stored: dict[str, Path | list[Path]] = {}
    for upstream in input_entries(entry, draft)[:-1]:
        if not (isinstance(upstream.source, SqlSource) and upstream.source.connection_ids):
            continue
        found = _stored_result(
            session,
            collection_id,
            draft,
            upstream,
            root,
            directory / f"{upstream.id}.parquet",
            sampled,
        )
        if found is None:
            raise AppError(f"「{upstream.name}」还没有与当前定义一致的结果，请先运行它")
        stored[upstream.id] = found
    return stored


def _definition_key(draft: DatasetCollectionDraft, entry_id: str) -> str | None:

    entry = next((t for t in draft.tables if t.id == entry_id), None)
    if entry is None:
        return None
    return json.dumps(
        [
            [
                t.id,
                t.source.model_dump(mode="json"),
                [s.model_dump(mode="json") for s in t.prep_steps],
                t.storage_mode,
            ]
            for t in input_entries(entry, draft)
        ],
        sort_keys=True,
        ensure_ascii=False,
    )


def _stored_result(
    session: Session,
    collection_id: str,
    draft: DatasetCollectionDraft,
    entry: DatasetTableEntry,
    root: Path,
    destination: Path,
    sampled: list[bool] | None = None,
) -> Path | list[Path] | None:

    key = _definition_key(draft, entry.id)
    since = datetime.now(timezone.utc) - timedelta(seconds=PREVIEW_TTL_SECONDS)
    jobs = session.scalars(
        select(CollectionJob)
        .where(
            CollectionJob.collection_id == collection_id,
            CollectionJob.table_id == entry.id,
            CollectionJob.kind == "preview",
            CollectionJob.status == "success",
            CollectionJob.finished_at >= since,
        )
        .order_by(CollectionJob.finished_at.desc())
        .limit(20)
    )
    for job in jobs:
        try:
            if (
                _definition_key(DatasetCollectionDraft.model_validate(job.definition), entry.id)
                != key
            ):
                continue
            files = stored_files(root, job.id, job.result, destination)
            if sampled is not None and (job.result or {}).get("capped"):
                sampled.append(True)
            return files
        except (ValidationError, ConflictError):
            continue
    record = session.get(DatasetCollection, collection_id)
    revision = getattr(record, "published_revision", None)
    if revision is None:
        return None
    published = DatasetCollectionDraft.model_validate(
        require_revision(session, collection_id, revision).definition
    )
    if _definition_key(published, entry.id) != key:
        return None
    found = collection_snapshots.resolve_table(session, collection_id, revision, entry.id)
    if found is None:
        return None
    path = collection_snapshots.table_path(root, {"asset_id": found[0], "version_id": found[1]})
    return path if path.is_file() else None


def _preview_progress(
    session_factory: sessionmaker[Session],
    job: CollectionJob,
    result: dict[str, Any],
    bind_execution: Callable[[Session, CollectionJob], None] | None,
    cancelled: Callable[[], None],
) -> None:

    with session_factory() as session:
        session.info["tenant_id"], session.info["actor_id"] = job.tenant_id, job.actor_id
        if bind_execution is not None:
            bind_execution(session, job)
        authorize = session.info.get("authorize_collection_run")
        if authorize is not None:
            authorize(session)
        current = session.get(CollectionJob, job.id, with_for_update=True, populate_existing=True)
        if current is None or current.status != "running" or current.cancel_requested:
            cancelled()
            raise QueryCancelledError("已取消")
        current.result = result
        current.heartbeat_at = datetime.now(timezone.utc)
        session.commit()


def _merge_published_entry(
    entry: DatasetTableEntry, columns: list[DatasetColumn], reason: str
) -> DatasetTableEntry:

    declared = {c.column: c for c in entry.columns}

    merged = [
        c.model_copy(
            update={
                "nullable": declared[c.column].nullable,
                "label": declared[c.column].label or c.label,
                "description": declared[c.column].description or c.description,
                "localizations": declared[c.column].localizations or c.localizations,
            }
        )
        if c.column in declared
        else c
        for c in columns
    ]
    candidate = entry.model_copy(
        update={
            "columns": merged if not reason else entry.columns,
            "availability": "unavailable" if reason else "available",
            "unavailable_reason": reason,
        }
    )
    try:
        return DatasetTableEntry.model_validate(candidate.model_dump(mode="json"))
    except ValidationError as exc:
        first = exc.errors()[0]
        return entry.model_copy(
            update={
                "availability": "unavailable",
                "unavailable_reason": (
                    f"验证结果与入口声明不一致，无法发布：{first.get('msg', exc)}"
                ),
            }
        )


def _finish(
    session_factory: sessionmaker[Session],
    job_id: str,
    *,
    status: Literal["success", "failed", "cancelled"],
    result: dict[str, Any] | None = None,
    error: str | None = None,
) -> None:
    with session_factory() as session:
        job = session.get(CollectionJob, job_id, with_for_update=True, populate_existing=True)
        if job is None:  # pragma: no cover
            return

        if job.status not in ("queued", "running"):
            return

        if job.kind == "preview" and status != "cancelled" and job.cancel_requested:
            status, error = "cancelled", "已取消"
            if result is not None:
                result = {
                    **result,
                    "complete": False,
                    "has_more": False,
                    "total_rows": None,
                    "matched_rows": None,
                }
        job.status = status
        if result is not None or job.kind != "preview" or status == "success":
            job.result = result
        elif job.result is not None:
            job.result = {
                **job.result,
                "complete": False,
                "has_more": False,
                "total_rows": None,
                "matched_rows": None,
            }
        job.error = error
        job.finished_at = datetime.now(timezone.utc)
        _release_or_keep_preview_inputs(session, job)
        session.commit()


def _release_or_keep_preview_inputs(session: Session, job: CollectionJob) -> None:

    result = job.result or {}
    if job.kind == "preview" and (result.get("available_rows", 0) or result.get("rows")):
        pairs = [
            (source, version)
            for source, version in (job.input_versions or {}).items()
            if version is not None and not source.startswith("connection:")
        ]
        if pairs:
            version_references.acquire(
                session,
                pairs,
                kind="collection_job",
                owner_id=job.id,
                ttl_seconds=PREVIEW_TTL_SECONDS,
            )
            return
    version_references.release(session, kind="collection_job", owner_id=job.id)


def _jsonable(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:

    out = []
    for row in rows:
        item: dict[str, Any] = {}
        for key, value in row.items():
            if isinstance(value, Decimal):
                item[key] = format(value, "f")
            elif hasattr(value, "isoformat"):
                item[key] = value.isoformat()
            else:
                item[key] = value
        out.append(item)
    return out


__all__ = [
    "BUILD_KINDS",
    "PREVIEW_ROWS",
    "active_build",
    "claim_next",
    "claim_next_build",
    "enqueue",
    "enqueue_refresh",
    "execute",
    "reclaim_stale_builds",
    "request_cancel",
    "run_entry",
]
