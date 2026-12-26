from datetime import datetime
from pathlib import Path
from typing import Any

from sqlalchemy import DateTime, String, Text, UniqueConstraint, event, inspect, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, ORMExecuteState, Session, mapped_column, with_loader_criteria

from contracts.errors import ConflictError
from db.models import Base, CubeSnapshotPublication, DataVersion, Recyclable, TableAsset


class RecycleEntry(Base):
    __tablename__ = "recycle_entry"
    __table_args__ = (
        UniqueConstraint("tenant_id", "kind", "resource_id", name="uq_recycle_resource"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    resource_id: Mapped[str] = mapped_column(String(128))
    name: Mapped[str] = mapped_column(String(200))
    space_id: Mapped[str | None] = mapped_column(String(36))
    owner_id: Mapped[str | None] = mapped_column(String(64))
    deleted_by: Mapped[str] = mapped_column(String(64))
    deleted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    error: Mapped[str] = mapped_column(Text, default="")


@event.listens_for(Session, "do_orm_execute")
def hide_recycled(state: ORMExecuteState) -> None:
    if (
        (state.is_select or state.is_update or state.is_delete)
        and not state.session.info.get("include_recycled")
        and not state.execution_options.get("include_recycled")
    ):
        state.statement = state.statement.options(
            with_loader_criteria(
                Recyclable, lambda cls: cls.deleted_at.is_(None), include_aliases=True
            )
        )


@event.listens_for(Session, "before_flush")
def reserve_recycled_ids(session: Session, flush_context: object, instances: object) -> None:
    if not session.info.get("include_recycled"):
        for obj in session.dirty:
            if isinstance(obj, Recyclable) and obj.deleted_at is None:
                dirty: Any = obj
                mapper = inspect(type(obj))
                assert mapper is not None
                query = (
                    select(dirty.__table__.c.deleted_at)
                    .where(*(column == getattr(obj, column.key) for column in mapper.primary_key))
                    .with_for_update()
                )
                if session.scalar(query) is not None:
                    raise ConflictError("资产已移入回收站，请先恢复再编辑")
    for obj in session.new:
        if isinstance(obj, TableAsset) and session.scalar(
            select(CubeSnapshotPublication.source_id)
            .where(CubeSnapshotPublication.source_id == obj.id)
            .limit(1)
        ):
            raise ConflictError("旧查询副本正在清理，请稍后再使用此编码")
        if isinstance(obj, (TableAsset, DataVersion)):
            for paths in session.scalars(select(RecycleFilePurge.paths)):
                if any(
                    (isinstance(obj, TableAsset) and Path(path).parent.name == obj.id)
                    or (isinstance(obj, DataVersion) and path == obj.path)
                    for path in paths
                ):
                    raise ConflictError("此数据路径正在清理，请稍后重试或使用其他编码")
    for obj in session.new:
        if isinstance(obj, Recyclable) and getattr(obj, "id", None):
            target: Any = obj
            table = target.__table__
            mapper = inspect(type(obj))
            assert mapper is not None
            keys = mapper.primary_key
            if session.scalar(
                select(table.c.id).where(
                    *(column == getattr(obj, column.key) for column in keys),
                    table.c.deleted_at.is_not(None),
                )
            ):
                raise ConflictError("此编码仍在回收站中，请先恢复或彻底删除，再使用该编码")


class RecycleFilePurge(Base):
    __tablename__ = "recycle_file_purge"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    paths: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    error: Mapped[str] = mapped_column(Text, default="")
