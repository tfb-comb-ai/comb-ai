from __future__ import annotations

from collections.abc import Collection
from datetime import datetime, timedelta, timezone

from sqlalchemy import ColumnElement, and_, delete, exists, or_, select, text, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.errors import ConflictError
from db.models import DataVersion, ExportJobRecord, SemanticModel
from db.recycle_models import RecycleEntry
from db.report_models import LibraryEntry
from db.session import side_transaction
from db.version_references import VersionReference

_OWNERS = {
    "publication": SemanticModel.__table__,
    "report": LibraryEntry.__table__,
    "recycle": RecycleEntry.__table__,
}


def lock_versions(session: Session, source_ids: list[str]) -> None:
    for source_id in sorted(set(source_ids)):
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"version-gc:{source_id}"},
        )


def writer_idle(session: Session, source_id: str) -> bool:

    return bool(
        session.execute(
            text("SELECT pg_try_advisory_xact_lock(hashtext(:key))"),
            {"key": f"dataset:{source_id}"},
        ).scalar()
    )


def acquire(
    session: Session,
    snapshots: list[tuple[str, str]],
    *,
    kind: str,
    owner_id: str,
    ttl_seconds: int | None = None,
) -> None:
    lock_versions(session, [source for source, _ in snapshots])
    expires = (
        None if ttl_seconds is None else datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
    )
    for source_id, version_id in sorted(set(snapshots)):
        status = session.execute(
            select(DataVersion.status).where(
                DataVersion.source_id == source_id, DataVersion.version_id == version_id
            )
        ).scalar_one_or_none()
        if status != "ready":
            raise ConflictError(f"版本 {source_id}/{version_id} 不可用，无法获取引用")
        session.execute(
            insert(VersionReference)
            .values(
                source_id=source_id,
                version_id=version_id,
                kind=kind,
                owner_id=owner_id,
                expires_at=expires,
            )
            .on_conflict_do_update(
                index_elements=["source_id", "version_id", "kind", "owner_id"],
                set_={"expires_at": expires},
            )
        )


_RENEW_EVERY = timedelta(hours=1)


RECYCLE_IGNORED = ("query", "report")


def renew(
    session: Session,
    snapshots: list[tuple[str, str]],
    *,
    kind: str,
    owner_id: str,
    ttl_seconds: int,
) -> None:

    pairs = sorted(set(snapshots))
    if not pairs:
        return
    until = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds) - _RENEW_EVERY
    held = session.execute(
        select(VersionReference.source_id, VersionReference.version_id)
        .join(
            DataVersion,
            and_(
                DataVersion.source_id == VersionReference.source_id,
                DataVersion.version_id == VersionReference.version_id,
            ),
        )
        .where(
            VersionReference.kind == kind,
            VersionReference.owner_id == owner_id,
            VersionReference.expires_at >= until,
            DataVersion.status == "ready",
            tuple_(VersionReference.source_id, VersionReference.version_id).in_(pairs),
        )
    ).all()
    if len(set(held)) == len(pairs):
        return
    with side_transaction(session) as own:
        acquire(own, pairs, kind=kind, owner_id=owner_id, ttl_seconds=ttl_seconds)


def release(session: Session, *, kind: str, owner_id: str) -> None:
    session.execute(
        delete(VersionReference).where(
            VersionReference.kind == kind, VersionReference.owner_id == owner_id
        )
    )


def protected(
    session: Session, source_id: str, *, now: datetime, ignore: Collection[str] = ()
) -> set[str]:

    where = _active(source_id, now)
    if ignore:
        where = (*where, VersionReference.kind.not_in(list(ignore)))
    return set(session.scalars(select(VersionReference.version_id).where(*where)))


def _active(source_id: str, now: datetime) -> tuple[ColumnElement[bool], ...]:
    active_export = select(ExportJobRecord.id).where(
        ExportJobRecord.status.in_(["pending", "running"])
    )
    return (
        VersionReference.source_id == source_id,
        or_(VersionReference.expires_at.is_(None), VersionReference.expires_at > now),
        or_(VersionReference.kind != "export", VersionReference.owner_id.in_(active_export)),
    )


def release_orphans(session: Session, source_id: str) -> int:

    released = 0
    for kind, owners in _OWNERS.items():
        result = session.execute(
            delete(VersionReference).where(
                VersionReference.source_id == source_id,
                VersionReference.kind == kind,
                ~exists().where(owners.c.id == VersionReference.owner_id),
            )
        )
        released += getattr(result, "rowcount", 0) or 0
    return released


def holders(
    session: Session,
    source_id: str,
    *,
    now: datetime,
    version_id: str | None = None,
    ignore: Collection[str] = (),
    released_by: Collection[str] = (),
) -> list[str]:

    conditions = _active(source_id, now)
    if ignore:
        conditions = (*conditions, VersionReference.kind.not_in(list(ignore)))
    if released_by:
        conditions = (*conditions, VersionReference.owner_id.not_in(list(released_by)))
    query = select(VersionReference.kind, VersionReference.owner_id).where(*conditions)
    if version_id is not None:
        query = query.where(VersionReference.version_id == version_id)
    found: list[str] = []
    for kind, owner in session.execute(query.distinct()).all():
        if kind == "publication":
            row = session.execute(
                select(SemanticModel.__table__.c.draft, SemanticModel.__table__.c.deleted_at).where(
                    SemanticModel.__table__.c.id == owner
                )
            ).first()
            name = (row.draft or {}).get("name", owner) if row else owner
            found.append(
                f"语义模型「{name}」的发布"
                + ("（在回收站里，彻底删除后释放）" if row and row.deleted_at else "")
            )
        elif kind == "report":
            name = session.execute(
                select(LibraryEntry.__table__.c.name).where(LibraryEntry.__table__.c.id == owner)
            ).scalar()
            found.append(f"报表「{name or owner}」")
        elif kind == "recycle":
            name = session.execute(
                select(RecycleEntry.__table__.c.name).where(RecycleEntry.__table__.c.id == owner)
            ).scalar()
            found.append(f"回收站里的「{name or owner}」（彻底删除或恢复后释放）")
        elif kind == "export":
            found.append(f"正在进行的导出任务 {owner}")
        elif kind == "query":
            found.append("进行中的查询（到期后自动释放）")
        elif kind == "collection_job":
            found.append(f"数据集任务 {owner}")
        else:
            found.append(f"{kind} {owner}")
    unique = list(dict.fromkeys(found))
    return unique[:5] + ([f"等共 {len(unique)} 处"] if len(unique) > 5 else [])
