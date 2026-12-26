from datetime import datetime
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base


class SpaceRole(Base):
    __tablename__ = "workspace_role"
    space_id: Mapped[str] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        String(2000), nullable=False, default="", server_default=""
    )
    actions: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    revision: Mapped[int] = mapped_column(default=1, server_default="1")

    system: Mapped[str | None] = mapped_column(String(32), nullable=True)
    __table_args__ = (
        UniqueConstraint("space_id", "name", name="uq_workspace_role_name"),
        Index(
            "uq_workspace_role_system",
            "space_id",
            "system",
            unique=True,
            postgresql_where=text("system IS NOT NULL"),
        ),
    )


class SpaceMemberRole(Base):
    __tablename__ = "workspace_member_role"
    space_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    role_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(
            ["space_id", "user_id"],
            ["workspace_member.space_id", "workspace_member.user_id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["space_id", "role_id"],
            ["workspace_role.space_id", "workspace_role.id"],
            ondelete="CASCADE",
        ),
    )


class DirectoryGroup(Base):
    __tablename__ = "directory_group"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    provider_id: Mapped[str] = mapped_column(String(64), nullable=False)
    external_id: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(256), nullable=False, default="")
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")

    members_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        UniqueConstraint("tenant_id", "provider_id", "external_id", name="uq_directory_group"),
    )


class DirectoryGroupMember(Base):
    __tablename__ = "directory_group_member"
    group_id: Mapped[str] = mapped_column(
        ForeignKey("directory_group.id", ondelete="CASCADE"), primary_key=True
    )
    member_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    __table_args__ = (Index("ix_directory_group_member", "member_id"),)


class SpaceGroup(Base):
    __tablename__ = "workspace_group"
    space_id: Mapped[str] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        String(2000), nullable=False, default="", server_default=""
    )
    revision: Mapped[int] = mapped_column(default=1, server_default="1")

    directory_group_id: Mapped[str | None] = mapped_column(
        ForeignKey("directory_group.id", ondelete="SET NULL")
    )
    __table_args__ = (UniqueConstraint("space_id", "name", name="uq_workspace_group_name"),)


class SpaceGroupRole(Base):
    __tablename__ = "workspace_group_role"
    space_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    group_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    role_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    __table_args__ = (
        ForeignKeyConstraint(
            ["space_id", "group_id"],
            ["workspace_group.space_id", "workspace_group.id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["space_id", "role_id"],
            ["workspace_role.space_id", "workspace_role.id"],
            ondelete="CASCADE",
        ),
    )


class SpaceGroupMember(Base):
    __tablename__ = "workspace_group_member"
    space_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    group_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)

    source: Mapped[str] = mapped_column(
        String(16), nullable=False, default="manual", server_default="manual"
    )
    __table_args__ = (
        ForeignKeyConstraint(
            ["space_id", "group_id"],
            ["workspace_group.space_id", "workspace_group.id"],
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["space_id", "user_id"],
            ["workspace_member.space_id", "workspace_member.user_id"],
            ondelete="CASCADE",
        ),
        Index("ix_workspace_group_member_user", "space_id", "user_id"),
    )


class ResourcePolicy(Base):
    __tablename__ = "workspace_resource_policy"
    space_id: Mapped[str] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(24), primary_key=True)
    resource_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    inherit: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    disabled_actions: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    revision: Mapped[int] = mapped_column(default=1, server_default="1")


class ResourceGrant(Base):
    __tablename__ = "workspace_resource_grant"
    space_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    kind: Mapped[str] = mapped_column(String(24), primary_key=True)
    resource_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    subject_type: Mapped[str] = mapped_column(String(16), primary_key=True)
    subject_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    effect: Mapped[str] = mapped_column(
        String(8), primary_key=True, default="allow", server_default="allow"
    )
    apply_to: Mapped[str] = mapped_column(
        String(24),
        primary_key=True,
        default="self_and_descendants",
        server_default="self_and_descendants",
    )
    actions: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    __table_args__ = (
        ForeignKeyConstraint(
            ["space_id", "kind", "resource_id"],
            [
                "workspace_resource_policy.space_id",
                "workspace_resource_policy.kind",
                "workspace_resource_policy.resource_id",
            ],
            ondelete="CASCADE",
        ),
        CheckConstraint("subject_type IN ('user','group')", name="ck_workspace_grant_subject"),
        CheckConstraint("effect IN ('allow','deny')", name="ck_workspace_grant_effect"),
        CheckConstraint(
            "apply_to IN ('self','self_and_descendants','descendants')",
            name="ck_workspace_grant_scope",
        ),
        CheckConstraint(
            "kind = 'folder' OR apply_to <> 'descendants'", name="ck_workspace_grant_descendants"
        ),
        Index("ix_workspace_resource_grant_subject", "space_id", "subject_type", "subject_id"),
    )
