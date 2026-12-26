from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.dataset import DatasetSpec
from contracts.version import VersionManifest
from core.logging import get_logger
from core.settings import get_settings
from db.models import SyncRun, TableAsset
from modules.data_platform import repository, versioning
from modules.data_platform.mapping import RowMapper, declare_nullability, logical_type_name
from modules.data_platform.storage import VersionLayout, new_version_layout

logger = get_logger(__name__)

TriggerType = Literal["schedule", "manual", "resync", "push"]


LandMode = Literal["full", "incremental"]


@dataclass
class SyncOutcome:
    status: Literal["success", "failed", "skipped"]
    source_id: str
    version_id: str | None = None
    rows_fetched: int = 0
    rows_written: int = 0
    error: str | None = None


class SourceLock:
    def __init__(self, key: str) -> None:
        self.key = key
        self._engine: Engine | None = None
        self._conn: Any = None

    def __enter__(self) -> bool:
        self._engine = create_engine(get_settings().database_url, poolclass=NullPool)
        self._conn = self._engine.connect()
        acquired = bool(
            self._conn.execute(
                text("SELECT pg_try_advisory_lock(hashtext(:k))"), {"k": self.key}
            ).scalar()
        )
        if not acquired:
            self._release()
        return acquired

    def __exit__(self, *_: object) -> None:
        self._release()

    def _release(self) -> None:
        if self._conn is not None:
            try:
                self._conn.execute(text("SELECT pg_advisory_unlock(hashtext(:k))"), {"k": self.key})
                self._conn.commit()
            finally:
                self._conn.close()
                self._conn = None
        if self._engine is not None:
            self._engine.dispose()
            self._engine = None


def land_rows(
    *,
    spec: DatasetSpec,
    rows: list[dict[str, Any]],
    session_factory: sessionmaker[Session],
    data_root: Path,
    trigger: TriggerType = "manual",
    mode: LandMode = "full",
) -> SyncOutcome:

    with SourceLock(f"dataset:{spec.id}") as acquired:
        if not acquired:
            outcome = SyncOutcome(status="skipped", source_id=spec.id, error="上一次落地还没结束")
            _record_run(session_factory, spec.id, outcome, trigger)
            return outcome
        return _land_locked(
            spec=spec,
            rows=rows,
            session_factory=session_factory,
            data_root=data_root,
            trigger=trigger,
            mode=mode,
        )


def land_parquet(
    *,
    spec: DatasetSpec,
    path: Path,
    session_factory: sessionmaker[Session],
    data_root: Path,
    trigger: TriggerType = "manual",
) -> SyncOutcome:

    with SourceLock(f"dataset:{spec.id}") as acquired:
        if not acquired:
            outcome = SyncOutcome(status="skipped", source_id=spec.id, error="上一次落地还没结束")
            _record_run(session_factory, spec.id, outcome, trigger)
            return outcome
        return _land_locked(
            spec=spec,
            rows=None,
            session_factory=session_factory,
            data_root=data_root,
            trigger=trigger,
            mode="full",
            delta=path,
        )


def _land_locked(
    *,
    spec: DatasetSpec,
    rows: list[dict[str, Any]] | None,
    session_factory: sessionmaker[Session],
    data_root: Path,
    trigger: TriggerType,
    mode: LandMode,
    expected_revision: int | None = None,
    added_columns: set[str] | None = None,
    delta: Path | None = None,
    rows_fetched: int | None = None,
) -> SyncOutcome:

    started = datetime.now(timezone.utc)
    layout = new_version_layout(data_root, spec.id, started)

    with session_factory() as session:
        versioning.begin_version(session, source_id=spec.id, layout=layout)
        previous = current_table_path(session, spec, data_root)
        session.commit()

    merge_base = previous if mode == "incremental" else None

    try:
        table: Any = delta if delta is not None else RowMapper(spec.columns).to_arrow(rows or [])

        layout.ensure_directory()
        from modules.data_platform.merge import merge_into_new_version

        written = merge_into_new_version(
            delta=table,
            previous_parquet=merge_base,
            output_parquet=layout.table_path(spec.table),
            primary_key=spec.primary_key,
            allowed_missing_columns=added_columns,
        )

        declare_nullability(layout.table_path(spec.table), spec.columns)

        _validate(previous, written)

        layout.write_manifest(
            VersionManifest(
                source_id=spec.id,
                version_id=layout.version_id,
                created_at=started,
                row_counts={spec.table: written},
                schemas={spec.table: {c.column: logical_type_name(c) for c in spec.columns}},
                synced_since=None,
                synced_until=started,
            )
        )

        outcome = SyncOutcome(
            status="success",
            source_id=spec.id,
            version_id=layout.version_id,
            rows_fetched=len(rows) if rows is not None else (rows_fetched or written),
            rows_written=written,
        )
        with session_factory() as session:
            if expected_revision is not None:
                record = session.scalar(
                    select(TableAsset).where(TableAsset.id == spec.id).with_for_update()
                )
                if record is None or record.revision != expected_revision:
                    raise ValueError("目标结构在运行期间已变更，本次不发布；请重新预检")
                if added_columns:
                    if record.code_managed:
                        raise ValueError(
                            "这张表的结构由代码仓库管理：上游多出的列"
                            f"（{'、'.join(sorted(added_columns))}）"
                            "要先写进它的 table.yaml 并部署，这次不发布"
                        )
                    repository.save_dataset(session, spec)
            versioning.publish_version(
                session,
                source_id=spec.id,
                version_id=layout.version_id,
                row_counts={spec.table: written},
            )
            _write_run(session, spec.id, outcome, trigger, started)
            session.commit()

        logger.info("land_succeeded", dataset=spec.id, version=layout.version_id, written=written)
        return outcome

    except Exception as exc:
        logger.exception("land_failed", dataset=spec.id, error=str(exc))
        outcome = SyncOutcome(
            status="failed", source_id=spec.id, version_id=layout.version_id, error=str(exc)
        )
        with session_factory() as session:
            versioning.fail_version(session, source_id=spec.id, version_id=layout.version_id)
            _write_run(session, spec.id, outcome, trigger, started)
            session.commit()
        return outcome


def current_table_path(session: Session, spec: DatasetSpec, data_root: Path) -> Path | None:

    try:
        current = versioning.current_version(session, spec.id)
    except Exception:
        return None
    path = VersionLayout(data_root, spec.id, current.version_id).table_path(spec.table)
    return path if path.is_file() else None


UNREADABLE_FOR_KEY = (
    "读不到这张表现在的数据，没法核对新主键：先确认数据版本完好，或整表覆盖一次再设主键"
)


def key_change_problem(
    session: Session, live: DatasetSpec, new_key: list[str], data_root: Path
) -> str | None:

    from contracts.errors import AppError, ErrorCode
    from modules.data_platform import merge

    wanted = list(new_key)
    if not wanted or set(wanted) == set(live.primary_key):
        return None
    try:
        current = versioning.current_version(session, live.id)
    except AppError as error:
        if error.code == ErrorCode.VERSION_NOT_FOUND:
            return None
        return UNREADABLE_FOR_KEY
    path = VersionLayout(data_root, live.id, current.version_id).table_path(live.table)
    if not path.is_file():
        return UNREADABLE_FOR_KEY
    try:
        empty, duplicated = merge.key_problems(path, wanted)
    except Exception:
        logger.warning("key_check_unreadable", table=live.id, path=str(path), exc_info=True)
        return UNREADABLE_FOR_KEY
    if not empty and not duplicated:
        return None
    parts = [f"{empty} 行为空"] if empty else []
    if duplicated:
        parts.append(f"{duplicated} 行重复")
    return (
        f"现在这一版数据里，主键列（{'、'.join(wanted)}）有 {'、'.join(parts)}："
        "先整表覆盖一份干净的数据，再设主键"
    )


def _validate(previous: Path | None, written: int) -> None:

    if written == 0 and previous is not None:
        raise ValueError("这次落地结果为空，但上一版本有数据——疑似上游异常，拒绝发布")


def _record_run(
    session_factory: sessionmaker[Session],
    source_id: str,
    outcome: SyncOutcome,
    trigger: TriggerType,
) -> None:
    with session_factory() as session:
        _write_run(session, source_id, outcome, trigger, datetime.now(timezone.utc))
        session.commit()


def _write_run(
    session: Session,
    source_id: str,
    outcome: SyncOutcome,
    trigger: TriggerType,
    started: datetime,
) -> None:
    session.add(
        SyncRun(
            id=str(uuid.uuid4()),
            source_id=source_id,
            started_at=started,
            finished_at=datetime.now(timezone.utc),
            status=outcome.status,
            rows_fetched=outcome.rows_fetched,
            rows_written=outcome.rows_written,
            version_id=outcome.version_id,
            error=outcome.error[:2000] if outcome.error else None,
            trigger_type=trigger,
        )
    )


def latest_success(session: Session, source_id: str) -> SyncRun | None:

    return session.execute(
        select(SyncRun)
        .where(SyncRun.source_id == source_id, SyncRun.status == "success")
        .order_by(SyncRun.started_at.desc())
        .limit(1)
    ).scalar_one_or_none()


__all__ = ["LandMode", "SyncOutcome", "TriggerType", "land_rows", "latest_success"]
