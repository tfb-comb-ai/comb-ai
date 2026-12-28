from __future__ import annotations

import importlib
import logging
import os
import signal
import socket
import sys
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import Connection, Engine, create_engine, func, or_, select, update
from sqlalchemy.orm import Session, sessionmaker

from contracts.errors import AppError
from contracts.flow import FlowNode, FlowRunResult
from core.cron import trigger as standard_cron
from core.logging import configure_logging, get_logger
from core.settings import get_settings
from db.models import (
    AppUser,
    CollectionJob,
    CubeSnapshotPublication,
    DataVersion,
    ExportJobRecord,
    FlowCredential,
    LandingJob,
    TableAsset,
    Workflow,
    WorkflowRun,
    WorkflowVersion,
)
from db.session import get_engine
from modules.cube_gateway import export
from modules.cube_gateway.factory import create_query_service
from modules.cube_gateway.service import CubeQueryService
from modules.data_platform import collection_jobs, credentials, landing, repository, versioning
from modules.flow import registry
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal

logger = get_logger(__name__)


CONFIG_SCAN_SECONDS = 30


EXPORT_SCAN_SECONDS = 5

DOWNLOAD_SCAN_SECONDS = 2


FLOW_SCAN_SECONDS = 1


RECLAIM_SCAN_SECONDS = 20

WAKES = {
    "code_deployment": ("code_deployments",),
    "export_job": ("downloads", "exports"),
    "landing_job": ("drain_landing_jobs",),
    "collection_job": ("drain_collection_jobs", "drain_collection_builds"),
    "workflow_run": ("drain_flow_runs",),
}
PURGE_CRON = "17 3 * * *"


TASK_FIRE_SECONDS = 15
TASK_ADVANCE_SECONDS = 5

TASK_ALERT_SECONDS = 15

SPOOL_PURGE_SECONDS = 300


def _quiet_apscheduler() -> None:

    logging.getLogger("apscheduler.executors.default").setLevel(logging.WARNING)
    logging.getLogger("apscheduler.scheduler").setLevel(logging.WARNING)


def reachable_for_job(session: Session, job: CollectionJob) -> set[str]:

    account = session.execute(
        select(AppUser.role, AppUser.enabled, AppUser.tenant_id).where(AppUser.id == job.actor_id)
    ).first()
    if account is not None and (not account.enabled or account.tenant_id != job.tenant_id):
        reachable: set[str] = set()
    else:
        principal = Principal(
            actor_type="user",
            actor_id=job.actor_id,
            role=account.role if account is not None else "viewer",
            tenant_id=job.tenant_id,
        )
        reachable = set(reachable_ids(session, principal))
    if job.trigger == "schedule":
        from db.models import DatasetCollection

        previous = session.info.get("tenant_id")
        session.info["tenant_id"] = job.tenant_id
        try:
            collection = session.get(DatasetCollection, job.collection_id)
        finally:
            if previous is None:
                session.info.pop("tenant_id", None)
            else:
                session.info["tenant_id"] = previous
        if collection is not None and collection.space_id:
            reachable.add(collection.space_id)
    return reachable


ORPHANED = "调度进程重启了，这一单没有跑完，请重新提交"


def fail_orphaned_jobs(engine: Engine) -> Connection:

    alive = engine.connect().execution_options(isolation_level="AUTOCOMMIT")
    key = func.hashtext("shuzi-scheduler-alive")
    if alive.scalar(select(func.pg_try_advisory_lock(key))):
        with Session(engine) as session:
            now = datetime.now(timezone.utc)
            landed = session.execute(
                update(LandingJob)
                .where(LandingJob.status == "running")
                .values(status="failed", finished_at=now, error=ORPHANED, file=None)
                .returning(LandingJob.id)
            ).all()
            exported = session.execute(
                update(ExportJobRecord)
                .where(ExportJobRecord.status == "running")
                .values(status="failed", finished_at=now, error=ORPHANED, content=None)
                .returning(ExportJobRecord.id)
            ).all()
            session.commit()
        if landed or exported:
            logger.warning("orphaned_jobs_failed", landing=len(landed), export=len(exported))
        alive.execute(select(func.pg_advisory_unlock(key)))
    alive.execute(select(func.pg_advisory_lock_shared(key)))
    return alive


class SchedulerApp:
    def __init__(self) -> None:
        self.settings = get_settings()
        self.session_factory = sessionmaker(bind=get_engine(), expire_on_commit=False)
        from modules.governance.execution import bind_controlled_sessions

        bind_controlled_sessions(self.session_factory)
        self.scheduler = BackgroundScheduler(timezone="UTC")
        self._registered: dict[str, str] = {}

        self._indexed_joins: set[tuple[str, str, str]] = set()

        self._refresh_skips: dict[str, str] = {}

        self._running: dict[str, Future[None]] = {}
        self._flow_workers = ThreadPoolExecutor(
            max_workers=self.settings.max_concurrent_runs, thread_name_prefix="flow"
        )

        self._builds: dict[str, Future[None]] = {}
        self._build_workers = ThreadPoolExecutor(
            max_workers=self.settings.collection_build_workers,
            thread_name_prefix="collection-build",
        )

        self._previews: dict[str, Future[None]] = {}
        self._preview_workers = ThreadPoolExecutor(
            max_workers=self.settings.collection_preview_workers,
            thread_name_prefix="collection-preview",
        )

        self._worker_id = f"{socket.gethostname()}:{os.getpid()}"[:64]

    def refresh_ai_model_specs(self) -> None:

        from contracts.errors import AppError
        from core.error_text import error_reason
        from db.models import AiModel, AiProvider
        from modules.governance import ai_agent

        with self.session_factory() as session:
            ids = session.scalars(
                select(AiProvider.id).where(
                    AiProvider.enabled.is_(True),
                    AiProvider.id.in_(
                        select(AiModel.provider_id).where(AiModel.limits_mode == "auto")
                    ),
                )
            ).all()
        for provider_id in ids:
            try:
                with self.session_factory() as session:
                    ai_agent.sync_provider(session, provider_id, details=False)
                    session.commit()
            except AppError as exc:
                logger.error(
                    "ai_model_specs_refresh_failed",
                    provider_id=provider_id,
                    code=exc.code.value,
                    error=error_reason(exc),
                )
            except Exception as exc:  # noqa: BLE001
                logger.error(
                    "ai_model_specs_refresh_failed",
                    provider_id=provider_id,
                    error=error_reason(exc),
                    exc_info=True,
                )

    def refresh_cube_releases(self) -> None:

        from modules.cube_gateway import releases

        now = datetime.now(timezone.utc)
        with self.session_factory() as session:
            for version in releases.unchecked(session, now=now):
                releases.check_params(session, version, now=now)
                session.commit()

    def download_jdbc_drivers(self) -> None:

        from modules.data_platform import jdbc_drivers

        with self.session_factory() as session:
            jdbc_drivers.run_downloads(session, now=datetime.now(timezone.utc))
            session.commit()

    def initialize_jdbc_drivers(self) -> None:

        from modules.data_platform import jdbc_bundled

        with self.session_factory() as session:
            result = jdbc_bundled.initialize(session, now=datetime.now(timezone.utc))
            session.commit()
        logger.info("jdbc_bundled_initialized", installed=result.installed, skipped=result.skipped)

    def advance_cube_rolling(self) -> None:

        from modules.cube_gateway import rolling

        with self.session_factory() as session:
            rolling.advance(
                session,
                now=datetime.now(timezone.utc),
                validate=lambda pilot, baseline: rolling.compare(session, pilot, baseline),
                capture=lambda url: rolling.sample(session, url),
            )
            session.commit()

    def publish_cube_snapshots(self) -> None:

        if not self.settings.cube_snapshot_database_url:
            return
        from modules.data_platform import snapshot_readers
        from modules.data_platform.analytical_snapshot import SnapshotDeferredError
        from modules.data_platform.cube_snapshot import publish_query_snapshot
        from modules.data_platform.storage import VersionLayout

        engine = create_engine(
            self.settings.cube_snapshot_database_url, connect_args={"connect_timeout": 5}
        )
        try:
            pending: list[tuple[str, str, str, str]] = []
            for tenant in self._tenants(DataVersion):
                with self.session_factory() as session:
                    session.info["tenant_id"] = tenant

                    reader = snapshot_readers.reader_role(
                        session, tenant, self.settings.cube_snapshot_reader
                    )
                    if reader is None:
                        logger.warning("snapshot_reader_missing", tenant=tenant)
                        continue
                    statement = (
                        select(DataVersion)
                        .outerjoin(
                            CubeSnapshotPublication,
                            (DataVersion.source_id == CubeSnapshotPublication.source_id)
                            & (DataVersion.version_id == CubeSnapshotPublication.version_id),
                        )
                        .where(
                            DataVersion.status == "ready",
                            or_(
                                CubeSnapshotPublication.source_id.is_(None),
                                CubeSnapshotPublication.tables == {},
                            ),
                        )
                    )
                    pending += [
                        (tenant, reader, row.source_id, row.version_id)
                        for row in session.scalars(
                            statement.order_by(DataVersion.created_at.desc()).limit(10)
                        )
                    ]
            published = False
            for tenant, reader, source_id, version_id in pending:
                try:
                    layout = VersionLayout(self.settings.data_root, source_id, version_id)
                    tables = publish_query_snapshot(
                        engine, source_id, version_id, layout.directory, reader_role=reader
                    )
                    with self.session_factory() as session:
                        session.info["tenant_id"] = tenant
                        publication = session.get(CubeSnapshotPublication, (source_id, version_id))
                        if publication is None or not publication.tables:
                            if publication is None:
                                session.add(
                                    CubeSnapshotPublication(
                                        source_id=source_id, version_id=version_id, tables=tables
                                    )
                                )
                            else:
                                publication.tables = tables
                            session.flush()
                        session.commit()
                    logger.info("cube_snapshot_published", source=source_id, version=version_id)
                    published = True
                except SnapshotDeferredError as exc:
                    self._indexed_joins = set()
                    logger.warning(
                        "cube_snapshot_deferred",
                        source=source_id,
                        version=version_id,
                        reason=exc.message,
                    )
                except Exception:
                    self._indexed_joins = set()
                    logger.exception(
                        "cube_snapshot_publish_failed", source=source_id, version=version_id
                    )
            if published:
                self._wake("code_deployments")
                self._wake("collection_follows")
                self._wake("task_runs")

                self._wake("published_models")
        finally:
            engine.dispose()

    def refresh_published_models(self) -> None:

        from modules.semantic_models.service import refresh_published_models

        seen = self.__dict__.setdefault("_refresh_skips", {})
        advanced, locked = refresh_published_models(self.session_factory, self.settings, seen=seen)
        if advanced:
            logger.info("cube_model_snapshots_refreshed", count=advanced)
        if locked:
            logger.info("cube_model_snapshots_refresh_deferred", locked=locked)

    def follow_collection_refreshes(self) -> None:

        from modules.semantic_models.service import advance_follow, note_follow_crash

        for job_id, tenant in self._pending_follows():
            try:
                with self.session_factory() as session:
                    session.info["tenant_id"] = tenant
                    job = session.scalar(
                        select(CollectionJob)
                        .where(CollectionJob.id == job_id)
                        .with_for_update(skip_locked=True)
                    )
                    if job is None:
                        continue
                    advance_follow(session, self.settings, job, datetime.now(timezone.utc))
                    session.commit()
            except Exception as exc:
                logger.exception("collection_follow_crashed", job=job_id)

                try:
                    with self.session_factory() as session:
                        session.info["tenant_id"] = tenant
                        job = session.scalar(
                            select(CollectionJob)
                            .where(CollectionJob.id == job_id)
                            .with_for_update(skip_locked=True)
                        )
                        if job is not None:
                            note_follow_crash(job, f"{type(exc).__name__}: {exc}")
                            session.commit()
                except Exception:
                    logger.exception("collection_follow_note_failed", job=job_id)

    def _pending_follows(self) -> list[tuple[str, str]]:

        jobs = CollectionJob.__table__
        with self.session_factory() as session:
            return [
                (row.id, row.tenant_id)
                for row in session.execute(
                    select(jobs.c.id, jobs.c.tenant_id).where(
                        jobs.c.status == "running", jobs.c.follow.is_not(None)
                    )
                )
            ]

    def _wake(self, job_id: str) -> None:

        job = self.scheduler.get_job(job_id)
        if job is not None:
            job.modify(next_run_time=datetime.now(timezone.utc))

    def review_metrics(self) -> None:

        from modules.governance import metric_center

        with self.session_factory() as session:
            flagged = metric_center.review_changed(session)
        if flagged:
            logger.info("metrics_flagged_for_review", count=flagged)

    def index_cube_joins(self) -> None:

        if not self.settings.cube_snapshot_database_url:
            return
        from modules.cube_gateway import registry
        from modules.data_platform import analytical_snapshot

        known = self._indexed_joins
        with self.session_factory() as session:
            artifacts = {context["artifact"] for _, context in registry.published_contexts(session)}
            wanted = set()
            for artifact_id in artifacts:
                wanted |= registry.join_columns(registry.fetch(session, artifact_id).model)
        wanted -= known
        if not wanted:
            return
        engine = create_engine(
            self.settings.cube_snapshot_database_url, connect_args={"connect_timeout": 5}
        )
        try:
            created = analytical_snapshot.ensure_indexes(engine, wanted)
            known |= wanted
            if created:
                logger.info("cube_join_indexes_created", columns=created)
        except Exception:
            logger.exception("cube_join_indexes_failed")
        finally:
            engine.dispose()

    def drain_exports(self) -> None:

        while True:
            with self.session_factory() as session:
                record = export.claim_next(session)
                if record is None:
                    return
                job_id = record.id
                session.commit()

            try:
                with self.session_factory() as session:
                    service = self._query_service()
                    claimed = session.get(ExportJobRecord, job_id)
                    assert claimed is not None
                    from modules.governance.cube_context import bind_export

                    bind_export(session, claimed)
                    output = service.run_export(
                        session, claimed, session_factory=self.session_factory
                    )
                    export.mark_done(session, job_id, output)
                    session.commit()
                logger.info(
                    "export_done", job_id=job_id, rows=output.row_count, file=output.file_name
                )
            except export.ExportCancelledError as exc:
                logger.info("export_cancelled", job_id=job_id)
                with self.session_factory() as session:
                    export.mark_cancelled(session, job_id, str(exc))
                    session.commit()
            except Exception as exc:
                logger.exception("export_failed", job_id=job_id, error=str(exc))
                with self.session_factory() as session:
                    export.mark_failed(session, job_id, str(exc))
                    session.commit()

    def drain_downloads(self) -> None:

        from modules.codebase.migration import build_package
        from modules.data_platform import downloads
        from modules.governance.download_jobs import build_table_data

        builders = {"table_data": build_table_data, "factory_package": build_package}

        root = Path(self.settings.export_root)
        while True:
            with self.session_factory() as session:
                record = downloads.claim_inline(session)
                for kind in builders:
                    record = record or downloads.claim_generated(session, kind)  # type: ignore[arg-type]
                if record is None:
                    return
                download_id, kind = record.id, record.kind
                session.commit()
            try:
                with self.session_factory() as session:
                    claimed = session.get(ExportJobRecord, download_id)
                    assert claimed is not None
                    if claimed.content is not None:
                        downloads.materialize(session, claimed, root)
                    else:
                        content = builders[claimed.kind](session, claimed, self.settings)
                        downloads.finish(session, claimed, root, content)
                    session.commit()
                logger.info("download_done", download_id=download_id, kind=kind)
            except Exception as exc:
                logger.exception("download_failed", download_id=download_id, error=str(exc))
                with self.session_factory() as session:
                    claimed = session.get(ExportJobRecord, download_id)
                    if claimed is not None:
                        reason = getattr(exc, "message", None) or "生成失败，详情见调度器日志"
                        downloads.fail(session, claimed, reason)
                        session.commit()

    def seed_demo(self) -> None:

        from modules.demo import seeder

        try:
            if self.settings.dev_skip_auth and (
                landed := seeder.ensure_dev_access(self.session_factory, self.settings.data_root)
            ):
                logger.info("demo_dev_access", landed=landed)

            if joined := seeder.ensure_everyone(self.session_factory, self.settings.data_root):
                logger.info("demo_everyone", joined=joined)
            if seeder.is_done(self.session_factory):
                return
            status = seeder.run_once(self.settings, self.session_factory)
            logger.info("demo_seed", done=status.done, steps=status.line())
        except Exception as exc:  # noqa: BLE001
            logger.error("demo_seed_failed", error=str(exc))

    def cleanup_cube_logs(self) -> None:
        from modules.governance import log_retention

        with self.session_factory() as session:
            try:
                if log_retention.maybe_cleanup(session, datetime.now(timezone.utc)):
                    logger.info("cube_logs_cleaned")
            except Exception as exc:  # noqa: BLE001
                logger.error("cube_log_cleanup_failed", error=str(exc))

    def purge_report_trash(self) -> None:
        from db.recycle_models import RecycleEntry
        from modules.governance.recycle import purge_expired as purge_assets
        from modules.governance.recycle import purge_files
        from modules.governance.report_library import purge_expired

        with self.session_factory() as session:
            removed = purge_expired(session)
            tenants = list(session.scalars(select(RecycleEntry.tenant_id).distinct()))
            session.commit()
        for tenant in tenants:
            with self.session_factory() as session:
                session.info["tenant_id"] = tenant
                removed += purge_assets(session)
                session.commit()
        with self.session_factory() as session:
            purge_files(session, self.settings.data_root)
            session.commit()
        if removed:
            logger.info("report_trash_purged", count=removed)

    def purge_exports(self) -> None:

        from modules.data_platform import downloads
        from modules.data_platform.preview_store import purge_previews

        scan_started = time.time()
        with self.session_factory() as session:
            active_previews = set(
                session.scalars(
                    select(CollectionJob.id).where(
                        CollectionJob.kind == "preview",
                        CollectionJob.status.in_(("queued", "running")),
                    )
                )
            )
            active_previews.update(self._previews)
            purge_previews(
                self.settings.data_root,
                active_spill_jobs=active_previews,
                spill_before=scan_started,
            )
            downloads.purge(
                session,
                export_root=self.settings.export_root,
                ttl_hours=self.settings.export_ttl_hours,
            )
            session.commit()

    def purge_profile_artifacts(self) -> None:

        from modules.codebase.profiling import purge_stale

        with self.session_factory() as session:
            removed = purge_stale(session)
            session.commit()
        if removed:
            logger.info("profile_artifacts_purged", count=removed)

    def purge_flow_spool(self) -> None:

        from db.models import WorkflowRun
        from modules.flow import debug as debug_cache
        from modules.flow import frames

        with self.session_factory() as session:
            keep = set(
                session.scalars(
                    select(WorkflowRun.id).where(
                        WorkflowRun.status.in_(("queued", "running", "waiting"))
                    )
                )
            )
            keep |= debug_cache.referenced_runs(session)
        removed = frames.purge(self.settings.data_root, keep=keep)
        if removed:
            logger.info("flow_spool_purged", count=removed)

    def purge_credential_versions(self) -> None:

        with self.session_factory() as session:
            tenant_ids = list(
                session.scalars(select(FlowCredential.__table__.c.tenant_id).distinct())
            )
        cleared = 0
        for tenant_id in tenant_ids:
            with self.session_factory() as session:
                session.info["tenant_id"] = tenant_id
                cleared += credentials.purge_expired_versions(
                    session,
                    keep_versions=self.settings.credential_keep_versions,
                    keep_days=self.settings.credential_keep_days,
                )
                session.commit()
        if cleared:
            logger.info("credential_versions_purged", count=cleared)

    def _query_service(self) -> CubeQueryService:
        return create_query_service(settings=self.settings)

    def _tenants(self, model: Any) -> list[str]:

        with self.session_factory() as session:
            return [str(t) for t in session.scalars(select(model.__table__.c.tenant_id).distinct())]

    def purge_versions(self) -> None:

        for tenant in self._tenants(TableAsset):
            try:
                with self.session_factory() as session:
                    session.info["tenant_id"] = tenant
                    for spec in repository.list_datasets(session):
                        deleted = versioning.purge_expired(
                            session,
                            source_id=spec.id,
                            policy=spec.retention,
                            root=self.settings.data_root,
                            now=datetime.now(timezone.utc),
                        )
                        if deleted:
                            logger.info(
                                "purged",
                                source_id=spec.id,
                                count=len(deleted),
                                bytes_reclaimed=sum(c.bytes_reclaimable for c in deleted),
                            )
                    session.commit()
            except Exception:  # noqa: BLE001
                logger.exception("version_purge_failed", tenant=tenant)
        from modules.data_platform import collection_snapshots

        try:
            removed = collection_snapshots.purge(
                self.session_factory,
                root=self.settings.data_root,
                now=datetime.now(timezone.utc),
                orphan_cap=self.settings.orphan_asset_purge_max,
            )
            if removed:
                logger.info("collection_versions_purged", count=removed)
        except Exception:  # noqa: BLE001
            logger.exception("collection_versions_purge_failed")
        self.purge_cube_snapshots()

    def purge_cube_snapshots(self) -> None:

        if not self.settings.cube_snapshot_database_url:
            return
        from modules.data_platform.cube_snapshot import drop_snapshot

        engine = create_engine(
            self.settings.cube_snapshot_database_url, connect_args={"connect_timeout": 5}
        )
        try:
            with self.session_factory() as session:
                versions = DataVersion.__table__
                expired = session.scalars(
                    select(CubeSnapshotPublication)
                    .outerjoin(
                        versions,
                        (versions.c.source_id == CubeSnapshotPublication.source_id)
                        & (versions.c.version_id == CubeSnapshotPublication.version_id),
                    )
                    .where(or_(versions.c.id.is_(None), versions.c.status == "expired"))
                ).all()
                for publication in expired:
                    try:
                        drop_snapshot(engine, publication.source_id, publication.version_id)
                    except Exception:  # noqa: BLE001
                        logger.exception(
                            "cube_snapshot_purge_failed",
                            source=publication.source_id,
                            version=publication.version_id,
                        )
                        continue
                    session.delete(publication)
                session.commit()
        finally:
            engine.dispose()

    def run_workflow(self, workflow_id: str) -> None:

        from modules.flow import repository as flow_repository

        with self.session_factory() as session:
            tenant = session.scalar(
                select(Workflow.__table__.c.tenant_id).where(Workflow.__table__.c.id == workflow_id)
            )
            if tenant is None:
                return
            session.info["tenant_id"] = tenant
            try:
                version = flow_repository.resolve_runnable_version(
                    session, workflow_id, prefer_draft=False
                )
            except AppError as exc:
                logger.warning("workflow_skipped", workflow_id=workflow_id, reason=exc.message)
                return
            flow_repository.enqueue_run(
                session,
                workflow_id=workflow_id,
                version=version,
                trigger_type="schedule",
                tenant_id=tenant,
                actor_id="scheduler",
                request={"kind": "workflow", "draft": False, "params": {}},
            )
            session.commit()

    def drain_flow_runs(self) -> None:

        from modules.flow import repository as flow_repository

        self._reap_finished()
        while len(self._running) < self.settings.max_concurrent_runs:
            with self.session_factory() as session:
                run = flow_repository.claim_next_run(
                    session,
                    worker_id=self._worker_id,
                    busy_lanes=set(self._running),
                    tenant_limit=self.settings.tenant_max_runs,
                )
                if run is None:
                    session.commit()
                    return
                claimed, lane = run.id, run.lane
                session.commit()
            self._running[lane] = self._flow_workers.submit(self._run_one_flow, claimed)

    def _reap_finished(self) -> None:

        for lane, future in list(self._running.items()):
            if future.done():
                del self._running[lane]

                if future.exception() is not None:  # pragma: no cover
                    logger.error("flow_worker_crashed", lane=lane, error=str(future.exception()))

    def _run_one_flow(self, run_id: str) -> None:
        from contracts.errors import ForbiddenError
        from modules.flow import repository as flow_repository
        from modules.flow import runner
        from modules.governance.execution import authorize_run, bind_runtime

        try:
            with self.session_factory() as session:
                record = session.get(WorkflowRun, run_id)
                assert record is not None

                try:
                    authorize_run(session, record)
                except ForbiddenError as denied:
                    flow_repository.finish_run(
                        session,
                        run_id=run_id,
                        result=FlowRunResult(status="failed", error=denied.message),
                    )
                    session.commit()
                    logger.warning("flow_run_denied", run=run_id, reason=denied.message)
                    return
                runner.execute(
                    record,
                    session_factory=self.session_factory,
                    data_root=self.settings.data_root,
                    max_rows=self.settings.flow_node_max_rows,
                    bind_execution=bind_runtime,
                )
        except Exception as exc:  # noqa: BLE001
            logger.exception("flow_run_crashed", run=run_id, error=str(exc))
            with self.session_factory() as session:
                flow_repository.finish_run(
                    session,
                    run_id=run_id,
                    result=FlowRunResult(
                        status="failed", error=f"{type(exc).__name__}: {exc}"[:500]
                    ),
                )
                session.commit()

    def reclaim_stale_runs(self) -> None:

        from modules.flow import alerts
        from modules.flow import repository as flow_repository

        with self.session_factory() as session:
            stale = flow_repository.reclaim_stale_runs(session)
            session.commit()

        for run in stale:
            with self.session_factory() as session:
                session.info["tenant_id"] = run.tenant_id
                alerts.notify_failure(session, run)
                session.commit()
        if stale:
            logger.warning("flow_runs_reclaimed", count=len(stale))

    def reconcile_jobs(self) -> None:

        from modules.flow import repository as flow_repository

        workflows = []
        for tenant in self._tenants(Workflow):
            with self.session_factory() as session:
                session.info["tenant_id"] = tenant

                workflows += [
                    w
                    for w in flow_repository.list_workflows(session)
                    if w.enabled
                    and w.schedule
                    and w.published_version is not None
                    and w.environment_id is None
                ]

        desired = {f"workflow:{w.id}": w.schedule or "" for w in workflows}

        for job_id, cron in desired.items():
            if self._registered.get(job_id) == cron:
                continue
            try:
                trigger = standard_cron(cron, "UTC")
            except ValueError as exc:
                logger.error("invalid_cron", job=job_id, cron=cron, error=str(exc))
                continue
            _kind, _, target = job_id.partition(":")
            self.scheduler.add_job(
                self.run_workflow,
                trigger=trigger,
                args=[target],
                id=job_id,
                replace_existing=True,
                coalesce=True,
                max_instances=1,
                misfire_grace_time=300,
            )
            self._registered[job_id] = cron
            logger.info("job_scheduled", job=job_id, cron=cron)

        for job_id in list(self._registered):
            if job_id not in desired:
                self.scheduler.remove_job(job_id, jobstore=None)
                self._registered.pop(job_id, None)
                logger.info("job_removed", job=job_id)

    def drain_landing_jobs(self) -> None:

        with self.session_factory() as session:
            job = landing.claim_next(session)
            if job is None:
                return
            job_id = job.id
            session.commit()

        try:
            landing.execute(job_id, self.session_factory, self.settings.data_root)
        except Exception:
            logger.exception("landing_job_crashed", job=job_id)

    def drain_collection_jobs(self) -> None:

        from modules.governance.collection_execution import bind_runtime

        for job_id, future in list(self._previews.items()):
            if future.done():
                self._previews.pop(job_id, None)
                if future.exception() is not None:  # pragma: no cover - execute 自己兜了
                    logger.error("collection_preview_crashed", job=job_id)
        while len(self._previews) < self.settings.collection_preview_workers:
            with self.session_factory() as session:
                job = collection_jobs.claim_next(session, kinds=("preview", "materialize"))
                if job is None:
                    session.commit()
                    return
                job_id = job.id
                reachable = reachable_for_job(session, job)
                session.commit()
            self._previews[job_id] = self._preview_workers.submit(
                collection_jobs.execute,
                job_id,
                self.session_factory,
                data_root=self.settings.data_root,
                reachable_space_ids=reachable,
                bind_execution=bind_runtime,
            )

    def drain_collection_builds(self) -> None:

        from modules.data_platform import collection_builds
        from modules.governance.collection_execution import bind_runtime

        for job_id, future in list(self._builds.items()):
            if future.done():
                self._builds.pop(job_id, None)
                if future.exception() is not None:  # pragma: no cover - run_build 自己兜了
                    logger.error(
                        "collection_build_crashed", job=job_id, error=str(future.exception())
                    )
        while len(self._builds) < self.settings.collection_build_workers:
            with self.session_factory() as session:
                job = collection_jobs.claim_next_build(
                    session, tenant_limit=self.settings.tenant_max_builds
                )
                if job is None:
                    session.commit()
                    return
                job_id = job.id
                reachable = reachable_for_job(session, job)
                session.commit()
            future = self._build_workers.submit(
                collection_builds.run_build,
                job_id,
                self.session_factory,
                data_root=self.settings.data_root,
                reachable_space_ids=reachable,
                bind_execution=bind_runtime,
            )

            future.add_done_callback(lambda _: self._wake("cube_snapshots"))
            future.add_done_callback(lambda _: self._wake("task_runs"))
            self._builds[job_id] = future

    def fire_tasks(self) -> None:

        from modules.tasks import firing

        with self.session_factory() as session:
            fired = firing.fire_due(session, datetime.now(timezone.utc))
            session.commit()
        if any(item.status == "queued" for item in fired):
            self._wake("task_runs")

    def advance_tasks(self) -> None:

        from modules.tasks import executor

        if executor.advance(self.session_factory, self.settings):
            self._wake("drain_collection_builds")

    def task_alerts(self) -> None:

        from modules.tasks import alerting

        alerting.scheduler_tick(self.session_factory, self.settings)

    def heartbeat(self) -> None:

        from modules.tasks import alerting

        with self.session_factory() as session:
            alerting.beat(session)
            session.commit()

    def advance_code_deployments(self) -> None:

        from modules.codebase import deploy

        deploy.tick(self.session_factory, self.settings)

    def collect_code_objects(self) -> None:

        from modules.codebase import gc

        gc.run(self.session_factory)

    def reclaim_collection_builds(self) -> None:

        with self.session_factory() as session:
            count = collection_jobs.reclaim_stale_builds(session, now=datetime.now(timezone.utc))
            session.commit()
        if count:
            logger.warning("collection_builds_reclaimed", count=count)

    def _audit_node_versions(self) -> None:

        try:
            with self.session_factory() as session:
                stale: dict[str, list[str]] = {}
                for version in session.scalars(select(WorkflowVersion)).all():
                    nodes = (version.graph or {}).get("nodes") or []
                    missing = registry.unresolvable(
                        [FlowNode.model_construct(**node) for node in nodes]
                    )
                    if missing:
                        stale[f"{version.workflow_id}@v{version.version}"] = missing
        except Exception as exc:
            logger.error("node_version_audit_failed", error=str(exc))
            return
        if stale:
            logger.warning("node_versions_unresolvable", flows=stale)
        else:
            logger.info("node_versions_ok")

    def start(self) -> None:
        configure_logging(self.settings.log_level, log_file=self.settings.log_file)
        from modules.governance import error_log

        error_log.install("scheduler", self.settings.database_url)
        _quiet_apscheduler()
        logger.info("scheduler_starting", data_root=str(self.settings.data_root))
        from modules.data_platform.connection import init_oracle_client

        init_oracle_client(self.settings.oracle_client_dir)
        self._alive = fail_orphaned_jobs(get_engine())
        self.initialize_jdbc_drivers()
        self._audit_node_versions()

        self.scheduler.add_job(
            self.advance_code_deployments,
            trigger="interval",
            seconds=3,
            id="code_deployments",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.collect_code_objects,
            trigger=CronTrigger.from_crontab("40 3 * * *", timezone="UTC"),
            id="code_object_gc",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.publish_cube_snapshots,
            trigger="interval",
            seconds=5,
            id="cube_snapshots",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.refresh_published_models,
            trigger="interval",
            seconds=60,
            id="published_models",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.follow_collection_refreshes,
            trigger="interval",
            seconds=5,
            id="collection_follows",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.fire_tasks,
            trigger="interval",
            seconds=TASK_FIRE_SECONDS,
            id="task_fire",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.advance_tasks,
            trigger="interval",
            seconds=TASK_ADVANCE_SECONDS,
            id="task_runs",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.heartbeat,
            trigger="interval",
            seconds=30,
            id="scheduler_heartbeat",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            next_run_time=datetime.now(timezone.utc),
        )
        self.scheduler.add_job(
            self.task_alerts,
            trigger="interval",
            seconds=TASK_ALERT_SECONDS,
            id="task_alerts",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.review_metrics,
            trigger="interval",
            seconds=15,
            id="metric_review",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.index_cube_joins,
            trigger="interval",
            seconds=60,
            id="cube_join_indexes",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )

        self.scheduler.add_job(
            self.refresh_cube_releases,
            trigger="interval",
            hours=1,
            id="cube_releases",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            next_run_time=datetime.now(timezone.utc),
        )
        self.scheduler.add_job(
            self.purge_profile_artifacts,
            trigger="interval",
            minutes=30,
            id="profile_artifacts",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.download_jdbc_drivers,
            trigger="interval",
            seconds=3,
            id="jdbc_drivers",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.advance_cube_rolling,
            trigger="interval",
            seconds=2,
            id="cube_rolling",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.purge_versions,
            trigger=CronTrigger.from_crontab(PURGE_CRON, timezone="UTC"),
            id="purge",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.refresh_ai_model_specs,
            trigger="interval",
            hours=6,
            id="ai_model_specs",
            replace_existing=True,
            next_run_time=datetime.now(timezone.utc),
            coalesce=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.drain_downloads,
            trigger="interval",
            seconds=DOWNLOAD_SCAN_SECONDS,
            id="downloads",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.drain_exports,
            trigger="interval",
            seconds=EXPORT_SCAN_SECONDS,
            id="exports",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        if self.settings.demo_mode:
            logger.warning("demo_mode_enabled", note="将自动创建演示数据；生产环境不要开启")
            self.scheduler.add_job(
                self.seed_demo,
                trigger="interval",
                seconds=20,
                id="seed_demo",
                replace_existing=True,
                max_instances=1,
                coalesce=True,
                next_run_time=datetime.now(timezone.utc),
            )
        self.scheduler.add_job(
            self.cleanup_cube_logs,
            trigger="interval",
            minutes=10,
            id="cleanup_cube_logs",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.purge_report_trash,
            trigger="interval",
            hours=1,
            id="purge_report_trash",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.purge_exports,
            trigger=CronTrigger.from_crontab(PURGE_CRON, timezone="UTC"),
            id="purge_exports",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.purge_flow_spool,
            trigger="interval",
            seconds=SPOOL_PURGE_SECONDS,
            id="purge_flow_spool",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
        )
        self.scheduler.add_job(
            self.purge_credential_versions,
            trigger=CronTrigger.from_crontab(PURGE_CRON, timezone="UTC"),
            id="purge_credential_versions",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.drain_flow_runs,
            trigger="interval",
            seconds=FLOW_SCAN_SECONDS,
            id="drain_flow_runs",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.reclaim_stale_runs,
            trigger="interval",
            seconds=RECLAIM_SCAN_SECONDS,
            id="reclaim_stale_runs",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.drain_landing_jobs,
            trigger="interval",
            seconds=FLOW_SCAN_SECONDS,
            id="drain_landing_jobs",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.drain_collection_jobs,
            trigger="interval",
            seconds=FLOW_SCAN_SECONDS,
            id="drain_collection_jobs",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.drain_collection_builds,
            trigger="interval",
            seconds=FLOW_SCAN_SECONDS,
            id="drain_collection_builds",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.reclaim_collection_builds,
            trigger="interval",
            seconds=RECLAIM_SCAN_SECONDS,
            id="reclaim_collection_builds",
            replace_existing=True,
            max_instances=1,
        )
        self.scheduler.add_job(
            self.reconcile_jobs,
            trigger="interval",
            seconds=CONFIG_SCAN_SECONDS,
            id="reconcile",
            replace_existing=True,
            max_instances=1,
        )

        register = getattr(importlib.import_module("ee"), "register_scheduler", None)
        if register is not None:
            register(self)

        try:
            self.reconcile_jobs()
        except Exception as exc:  # noqa: BLE001
            logger.error("scheduler_first_reconcile_failed", error=str(exc))
        self.scheduler.start()
        threading.Thread(target=self._listen_for_wakes, name="wake", daemon=True).start()
        logger.info("scheduler_started", jobs=len(self.scheduler.get_jobs()))

    def _listen_for_wakes(self) -> None:

        import psycopg
        from sqlalchemy.engine import make_url

        dsn = make_url(self.settings.database_url).set(drivername="postgresql")
        dsn_text = dsn.render_as_string(hide_password=False)
        while True:
            try:
                with psycopg.connect(dsn_text, autocommit=True) as conn:
                    conn.execute("LISTEN shuzi_wake")
                    for note in conn.notifies():
                        for job_id in WAKES.get(note.payload, ()):
                            self._wake(job_id)
            except Exception as exc:  # noqa: BLE001
                logger.warning("scheduler_wake_listener_lost", error=str(exc))
                time.sleep(5)

    def stop(self, *_: Any) -> None:
        logger.info("scheduler_stopping")
        self.scheduler.shutdown(wait=True)
        sys.exit(0)


def main() -> None:
    app = SchedulerApp()
    signal.signal(signal.SIGTERM, app.stop)
    signal.signal(signal.SIGINT, app.stop)
    app.start()
    while True:
        time.sleep(3600)


if __name__ == "__main__":
    main()
