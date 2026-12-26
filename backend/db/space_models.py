from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base

CODE_DEFAULT = "'s' || substr(md5(random()::text), 1, 10)"


class Space(Base):
    __tablename__ = "workspace"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)

    code: Mapped[str] = mapped_column(String(28), nullable=False, server_default=text(CODE_DEFAULT))
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    owner_id: Mapped[str] = mapped_column(String(64), nullable=False)
    archived: Mapped[bool] = mapped_column(default=False, server_default=text("false"))

    demo: Mapped[bool] = mapped_column(default=False, server_default=text("false"))
    revision: Mapped[int] = mapped_column(default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("kind IN ('personal', 'team')", name="ck_workspace_kind"),
        Index("ix_workspace_tenant_owner", "tenant_id", "owner_id"),
        Index(
            "uq_workspace_personal",
            "tenant_id",
            "owner_id",
            unique=True,
            postgresql_where=text("kind = 'personal'"),
        ),
        Index("uq_workspace_tenant_code", "tenant_id", "code", unique=True),
    )


class SpacePerson(Base):
    __tablename__ = "workspace_person"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)


class SpaceMember(Base):
    __tablename__ = "workspace_member"

    space_id: Mapped[str] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    actions: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)

    source: Mapped[str] = mapped_column(
        String(16), nullable=False, default="manual", server_default="manual"
    )

    __table_args__ = (Index("ix_workspace_member_user", "user_id", "space_id"),)
