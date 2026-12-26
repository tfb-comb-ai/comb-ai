import uuid

from sqlalchemy import Boolean, ForeignKey, Index, String, UniqueConstraint, false, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base


class SpaceConnection(Base):
    __tablename__ = "space_connection"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    space_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="CASCADE"), nullable=False
    )
    connection_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("data_connection.id", ondelete="CASCADE"), nullable=False
    )
    tables: Mapped[list[dict]] = mapped_column(JSONB, nullable=False)
    config_fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)

    all_tables: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    excluded: Mapped[list[dict]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    preview_all: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    __table_args__ = (
        UniqueConstraint("space_id", "connection_id", name="uq_space_connection"),
        Index("ix_space_connection_source", "connection_id"),
    )


class SpaceConnectionGrant(Base):
    __tablename__ = "space_connection_grant"

    registration_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("space_connection.id", ondelete="CASCADE"), primary_key=True
    )
    target_space_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )
    tables: Mapped[list[dict]] = mapped_column(JSONB, nullable=False)
    all_tables: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    excluded: Mapped[list[dict]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    preview_all: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )

    __table_args__ = (Index("ix_space_connection_grant_target", "target_space_id"),)
