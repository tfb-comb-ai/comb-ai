from __future__ import annotations

import shutil
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import CursorResult, select, update
from sqlalchemy.orm import Session

from contracts.dataset import RetentionPolicy
from contracts.errors import ConflictError, ErrorCode, InvalidRequestError, not_found
from contracts.version import VersionRef, VersionStatus
from core.logging import get_logger
from db.models import CubeSnapshotPublication, DataVersion
from modules.data_platform import version_references
from modules.data_platform.retention import VersionRecord, select_expired
from modules.data_platform.storage import VersionLayout
from modules.data_platform.usage import directory_usage

logger = get_logger(__name__)


def begin_version(session: Session, *, source_id: str, layout: VersionLayout) -> str:

    layout.version_id = _unique_version_id(session, source_id, layout.version_id)
    record = DataVersion(
        id=str(uuid.uuid4()),
        source_id=source_id,
        version_id=layout.version_id,
        path=str(layout.directory),
        status=VersionStatus.BUILDING.value,
        row_counts={},
        is_current=False,
    )
    session.add(record)
    session.flush()
    return record.id


def _unique_version_id(session: Session, source_id: str, candidate: str) -> str:

    taken = {
        row[0]
        for row in session.execute(
            select(DataVersion.version_id)
            .where(DataVersion.source_id == source_id)
            .execution_options(include_recycled=True)
        ).all()
    }
    taken.update(
        session.scalars(
            select(CubeSnapshotPublication.version_id).where(
                CubeSnapshotPublication.source_id == source_id
            )
        )
    )
    if candidate not in taken:
        return candidate

    base, millis = candidate[:-3], int(candidate[-3:])
    for offset in range(1, 1000):
        bumped = f"{base}{(millis + offset) % 1000:03d}"
        if bumped not in taken:
            return bumped
    raise ConflictError(f"数据源 {source_id} 在同一秒内的版本号已耗尽")


def unique_version_id(session: Session, source_id: str, candidate: str) -> str:

    return _unique_version_id(session, source_id, candidate)


def publish_version(
    session: Session,
    *,
    source_id: str,
    version_id: str,
    row_counts: dict[str, int],
    current: bool = True,
) -> None:

    version_references.lock_versions(session, [source_id])
    if current:
        session.execute(
            update(DataVersion)
            .where(DataVersion.source_id == source_id, DataVersion.is_current.is_(True))
            .values(is_current=False)
        )
    result: CursorResult = session.execute(  # type: ignore[assignment]
        update(DataVersion)
        .where(
            DataVersion.source_id == source_id,
            DataVersion.version_id == version_id,
        )
        .values(
            status=VersionStatus.READY.value,
            is_current=current,
            row_counts=row_counts,
        )
    )
    if result.rowcount == 0:
        raise not_found(
            ErrorCode.VERSION_NOT_FOUND, f"版本 {source_id}/{version_id} 不存在，无法发布"
        )


def activate_version(session: Session, *, source_id: str, version_id: str) -> VersionRef:

    version_references.lock_versions(session, [source_id])
    target = session.execute(
        select(DataVersion).where(
            DataVersion.source_id == source_id,
            DataVersion.version_id == version_id,
        )
    ).scalar_one_or_none()
    if target is None:
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"版本 {source_id}/{version_id} 不存在")
    if target.status != VersionStatus.READY.value:
        raise ConflictError(
            f"版本 {version_id} 当前状态是 {target.status}，只有 ready 的版本可以被激活",
            code=ErrorCode.CONFLICT,
        )

    session.execute(
        update(DataVersion)
        .where(DataVersion.source_id == source_id, DataVersion.is_current.is_(True))
        .values(is_current=False)
    )
    target.is_current = True
    session.flush()
    logger.info("version_activated", source_id=source_id, version=version_id)
    return _to_ref(target)


def fail_version(session: Session, *, source_id: str, version_id: str) -> None:

    session.execute(
        update(DataVersion)
        .where(
            DataVersion.source_id == source_id,
            DataVersion.version_id == version_id,
        )
        .values(status=VersionStatus.FAILED.value, is_current=False)
    )


def current_version(session: Session, source_id: str) -> VersionRef:

    record = session.execute(
        select(DataVersion).where(
            DataVersion.source_id == source_id,
            DataVersion.is_current.is_(True),
            DataVersion.status == VersionStatus.READY.value,
        )
    ).scalar_one_or_none()
    if record is None:
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"数据源 {source_id} 还没有可用版本")
    return _to_ref(record)


def resolve_version(session: Session, source_id: str, spec: str | None) -> VersionRef:

    from contracts.version import is_asof, is_version_id, parse_asof

    if spec is None:
        return current_version(session, source_id)

    if is_asof(spec):
        moment = _parse_asof_moment(spec)
        record = session.execute(
            select(DataVersion)
            .where(
                DataVersion.source_id == source_id,
                DataVersion.status == VersionStatus.READY.value,
                DataVersion.created_at <= moment,
            )
            .order_by(DataVersion.created_at.desc())
            .limit(1)
        ).scalar_one_or_none()
        if record is None:
            raise not_found(
                ErrorCode.VERSION_NOT_FOUND,
                f"{parse_asof(spec)} 之前没有 {source_id} 的可用版本",
            )
        return _to_ref(record)

    if not is_version_id(spec):
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"无法识别的版本表达式: {spec}")

    record = session.execute(
        select(DataVersion).where(
            DataVersion.source_id == source_id,
            DataVersion.version_id == spec,
            DataVersion.status == VersionStatus.READY.value,
        )
    ).scalar_one_or_none()
    if record is None:
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"版本 {source_id}/{spec} 不存在或不可用")
    return _to_ref(record)


@dataclass(frozen=True)
class PurgeCandidate:
    version_id: str

    reason: str
    bytes_total: int
    bytes_reclaimable: int


def plan_purge(
    session: Session,
    *,
    source_id: str,
    policy: RetentionPolicy,
    root: Path,
    now: datetime | None = None,
    grace_seconds: int = 600,
) -> list[PurgeCandidate]:

    now = now or datetime.now(timezone.utc)
    version_references.lock_versions(session, [source_id])
    records = list(
        session.execute(select(DataVersion).where(DataVersion.source_id == source_id)).scalars()
    )
    if not records:
        return []

    candidates = [
        VersionRecord(
            version_id=r.version_id, created_at=_as_utc(r.created_at), is_current=r.is_current
        )
        for r in records
        if r.status in {VersionStatus.READY.value, VersionStatus.EXPIRED.value}
    ]
    protected = version_references.protected(session, source_id, now=now)
    reasons = {vid: "expired" for vid in select_expired(candidates, policy, now)}

    for record in records:
        is_leftover = record.status in {VersionStatus.BUILDING.value, VersionStatus.FAILED.value}
        if is_leftover and (now - _as_utc(record.created_at)).total_seconds() > grace_seconds:
            reasons[record.version_id] = "orphan"

    plan: list[PurgeCandidate] = []
    for record in records:
        reason = reasons.get(record.version_id)
        if reason is None or record.is_current or record.version_id in protected:
            continue
        if (now - _as_utc(record.created_at)).total_seconds() < grace_seconds:
            continue
        if record.status == VersionStatus.BUILDING.value and not version_references.writer_idle(
            session, source_id
        ):
            continue
        usage = directory_usage(_safe_directory(root, record.path))
        plan.append(
            PurgeCandidate(
                version_id=record.version_id,
                reason=reason,
                bytes_total=usage.bytes_total,
                bytes_reclaimable=usage.bytes_reclaimable,
            )
        )
    return sorted(plan, key=lambda c: c.version_id)


def purge_expired(
    session: Session,
    *,
    source_id: str,
    policy: RetentionPolicy,
    root: Path,
    now: datetime | None = None,
    grace_seconds: int = 600,
) -> list[PurgeCandidate]:

    version_references.lock_versions(session, [source_id])
    plan = plan_purge(
        session,
        source_id=source_id,
        policy=policy,
        root=root,
        now=now,
        grace_seconds=grace_seconds,
    )
    if not plan:
        return []

    now = now or datetime.now(timezone.utc)
    by_id = {c.version_id: c for c in plan}
    records = session.execute(
        select(DataVersion).where(
            DataVersion.source_id == source_id,
            DataVersion.version_id.in_(list(by_id)),
        )
    ).scalars()

    for record in records:
        _remove_directory(root, record.path)
        record.status = VersionStatus.EXPIRED.value
        record.expired_at = now

    logger.info(
        "purged_versions",
        source_id=source_id,
        versions=[c.version_id for c in plan],
        bytes_reclaimed=sum(c.bytes_reclaimable for c in plan),
    )
    return plan


def delete_version(
    session: Session,
    *,
    source_id: str,
    version_id: str,
    root: Path,
    now: datetime | None = None,
) -> PurgeCandidate:

    now = now or datetime.now(timezone.utc)
    version_references.lock_versions(session, [source_id])
    records = list(
        session.execute(select(DataVersion).where(DataVersion.source_id == source_id)).scalars()
    )
    target = next((r for r in records if r.version_id == version_id), None)
    if target is None:
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"版本 {source_id}/{version_id} 不存在")

    if target.is_current:
        raise InvalidRequestError(
            f"{version_id} 是当前版本，不能删除。先切到别的版本再删。",
            code=ErrorCode.INVALID_REQUEST,
        )

    alive = [
        r for r in records if r.status == VersionStatus.READY.value and r.version_id != version_id
    ]
    if target.status == VersionStatus.READY.value and not alive:
        raise InvalidRequestError(
            f"{version_id} 是唯一可用版本，删掉就查不到任何数据了",
            code=ErrorCode.INVALID_REQUEST,
        )

    if version_id in version_references.protected(session, source_id, now=now):
        raise ConflictError(f"版本 {version_id} 正被发布模型、任务或读取租约引用，不能删除")
    if target.status == VersionStatus.BUILDING.value and not version_references.writer_idle(
        session, source_id
    ):
        raise ConflictError(f"版本 {version_id} 正在写入，不能删除")
    usage = directory_usage(_safe_directory(root, target.path))
    _remove_directory(root, target.path)
    target.status = VersionStatus.EXPIRED.value
    target.expired_at = now

    logger.info(
        "version_deleted",
        source_id=source_id,
        version_id=version_id,
        bytes_reclaimed=usage.bytes_reclaimable,
    )
    return PurgeCandidate(
        version_id=version_id,
        reason="manual",
        bytes_total=usage.bytes_total,
        bytes_reclaimable=usage.bytes_reclaimable,
    )


def _to_ref(record: DataVersion) -> VersionRef:
    return VersionRef(
        source_id=record.source_id,
        version_id=record.version_id,
        path=record.path,
        created_at=_as_utc(record.created_at),
        status=VersionStatus(record.status),
        is_current=record.is_current,
    )


def _as_utc(moment: datetime) -> datetime:

    if moment.tzinfo is None:
        return moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc)


def _parse_asof_moment(spec: str) -> datetime:
    from contracts.version import parse_asof

    text = parse_asof(spec)
    try:
        moment = datetime.fromisoformat(text)
    except ValueError as exc:
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"asof 日期无法解析: {text}") from exc
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)

    if moment.hour == 0 and moment.minute == 0 and moment.second == 0:
        moment = moment.replace(hour=23, minute=59, second=59)
    return moment


def _safe_directory(root: Path, raw: str) -> Path:
    directory = Path(raw)
    resolved_root = root.resolve()
    resolved = directory.resolve()
    if (
        directory.is_symlink()
        or resolved == resolved_root
        or not resolved.is_relative_to(resolved_root)
    ):
        raise ConflictError("版本目录不在受管数据根目录内，拒绝删除")
    return directory


def _remove_directory(root: Path, raw: str) -> None:
    directory = _safe_directory(root, raw)
    if directory.exists():
        shutil.rmtree(directory)
