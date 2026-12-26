from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models import Base


class CodeRepo(Base):
    __tablename__ = "code_repo"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    space_id: Mapped[str] = mapped_column(
        ForeignKey("workspace.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    default_branch: Mapped[str] = mapped_column(String(100), nullable=False, default="main")
    required_approvals: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    require_code_owner_review: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    allow_self_approval: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    always_confirm_reports: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CodeRef(Base):
    __tablename__ = "code_ref"

    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), primary_key=True
    )
    name: Mapped[str] = mapped_column(String(255), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    commit_sha: Mapped[str] = mapped_column(String(40), nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CodeChange(Base):
    __tablename__ = "code_change"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), nullable=False
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="open")
    branch: Mapped[str] = mapped_column(String(255), nullable=False)

    merge_parent: Mapped[str | None] = mapped_column(String(40))
    conflicts: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)

    contributors: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    merge_commit: Mapped[str | None] = mapped_column(String(40))
    merged_by: Mapped[str | None] = mapped_column(String(64))

    external_mr: Mapped[int | None] = mapped_column(Integer)
    external_url: Mapped[str | None] = mapped_column(String(500))
    external_pushed: Mapped[str | None] = mapped_column(String(40))
    merged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    origin: Mapped[str] = mapped_column(
        String(16), nullable=False, default="manual", server_default="manual"
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint(
            "status IN ('open', 'review', 'merged', 'closed')", name="ck_code_change_status"
        ),
        CheckConstraint("origin IN ('manual', 'draft')", name="ck_code_change_origin"),
        Index("ix_code_change_repo_status", "repo_id", "status"),
        Index(
            "uq_code_change_open_draft",
            "repo_id",
            "created_by",
            unique=True,
            postgresql_where=text("origin = 'draft' AND status IN ('open', 'review')"),
        ),
    )


class CodeChangeFile(Base):
    __tablename__ = "code_change_file"

    change_id: Mapped[str] = mapped_column(
        ForeignKey("code_change.id", ondelete="CASCADE"), primary_key=True
    )
    path: Mapped[str] = mapped_column(String(400), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    blob: Mapped[str | None] = mapped_column(String(40))
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CodeReviewRecord(Base):
    __tablename__ = "code_review"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    change_id: Mapped[str] = mapped_column(
        ForeignKey("code_change.id", ondelete="CASCADE"), nullable=False
    )
    reviewer_id: Mapped[str] = mapped_column(String(64), nullable=False)
    state: Mapped[str] = mapped_column(String(32), nullable=False)
    commit_sha: Mapped[str] = mapped_column(String(40), nullable=False)
    comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("state IN ('approved', 'changes_requested')", name="ck_code_review_state"),
        Index("ix_code_review_change", "change_id", "created_at"),
    )


class CodeEnvironment(Base):
    __tablename__ = "code_environment"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)

    auto_deploy: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    connections: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    uploads: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    row_policies: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    deployed_commit: Mapped[str | None] = mapped_column(String(40))
    deployment_id: Mapped[str | None] = mapped_column(String(36))

    approvers: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    separate_author: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    inherit: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=text("true")
    )

    change_id: Mapped[str | None] = mapped_column(String(36), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("uq_code_environment_name", "repo_id", "name", unique=True),)


class CodeDeployment(Base):
    __tablename__ = "code_deployment"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("code_environment.id", ondelete="CASCADE"), nullable=False
    )
    commit_sha: Mapped[str] = mapped_column(String(40), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False, default="deploy")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="queued")
    phase: Mapped[str] = mapped_column(String(32), nullable=False, default="compile")

    state: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    log: Mapped[list[dict]] = mapped_column(JSONB, nullable=False, default=list)
    error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    approved_by: Mapped[str | None] = mapped_column(String(64))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'queued', 'running', 'succeeded', 'failed', 'cancelled')",
            name="ck_code_deployment_status",
        ),
        CheckConstraint("kind IN ('deploy', 'refresh')", name="ck_code_deployment_kind"),
        Index("ix_code_deployment_env", "environment_id", "created_at"),
        Index(
            "uq_code_deployment_active",
            "environment_id",
            unique=True,
            postgresql_where=text("status IN ('queued', 'running')"),
        ),
    )


class CodeRemote(Base):
    __tablename__ = "code_remote"

    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), primary_key=True
    )
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)
    url: Mapped[str] = mapped_column(String(500), nullable=False)
    username: Mapped[str] = mapped_column(String(100), nullable=False)
    credential: Mapped[str] = mapped_column(String(64), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    pushed: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    hook_token_enc: Mapped[str] = mapped_column(Text, nullable=False, default="")
    owner: Mapped[dict | None] = mapped_column(JSONB)
    fetched_sha: Mapped[str | None] = mapped_column(String(40))
    broken_sha: Mapped[str | None] = mapped_column(String(40))
    broken_issues: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)

    provider: Mapped[str] = mapped_column(
        String(16), nullable=False, default="gitlab", server_default="gitlab"
    )
    api_url: Mapped[str | None] = mapped_column(String(500))
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        CheckConstraint("mode IN ('mirror', 'upstream')", name="ck_code_remote_mode"),
        CheckConstraint(
            "provider IN ('gitlab', 'github', 'gitee')", name="ck_code_remote_provider"
        ),
    )


class TenantKey(Base):
    __tablename__ = "tenant_key"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    wrapped: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TenantCodeStore(Base):
    __tablename__ = "tenant_code_store"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    url: Mapped[str] = mapped_column(String(500), nullable=False, default="", server_default="")
    secret_enc: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    previous_url: Mapped[str | None] = mapped_column(String(500))
    previous_secret_enc: Mapped[str] = mapped_column(
        Text, nullable=False, default="", server_default=""
    )
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TenantQuota(Base):
    __tablename__ = "tenant_quota"

    tenant_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    max_repo_files: Mapped[int | None] = mapped_column(Integer)
    max_repo_bytes: Mapped[int | None] = mapped_column(BigInteger)
    max_open_changes: Mapped[int | None] = mapped_column(Integer)
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CodeStash(Base):
    __tablename__ = "code_stash"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    code: Mapped[str] = mapped_column(String(128), nullable=False)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    base: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index("uq_code_stash_owner", "repo_id", "user_id", "kind", "code", unique=True),
    )


class CodeCopy(Base):
    __tablename__ = "code_copy"

    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    code: Mapped[str] = mapped_column(String(128), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    source_code: Mapped[str] = mapped_column(String(128), nullable=False)
    source_commit: Mapped[str] = mapped_column(String(64), nullable=False)
    apply_id: Mapped[str] = mapped_column(String(36), nullable=False)
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class CodePresence(Base):
    __tablename__ = "code_presence"

    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), primary_key=True
    )
    resource_kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    resource_code: Mapped[str] = mapped_column(String(128), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index(
            "ix_code_presence_resource", "repo_id", "resource_kind", "resource_code", "last_seen_at"
        ),
    )


class CodeApply(Base):
    __tablename__ = "code_apply"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), nullable=False
    )
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(80), nullable=False)
    base_commit: Mapped[str] = mapped_column(String(40), nullable=False)
    candidate_commit: Mapped[str | None] = mapped_column(String(40))
    environment_commit: Mapped[str | None] = mapped_column(String(40))

    resources: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    state: Mapped[str] = mapped_column(String(16), nullable=False)
    error: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")

    deployment_id: Mapped[str | None] = mapped_column(String(36))

    requester: Mapped[dict | None] = mapped_column(JSONB)

    request: Mapped[dict | None] = mapped_column(JSONB)
    approved_by: Mapped[str | None] = mapped_column(String(64))
    result_id: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint(
            "state IN ('checked','queued','building','applied','failed','stale',"
            "'pending_review','approved','returned','withdrawn')",
            name="ck_code_apply_state",
        ),
        Index(
            "uq_code_apply_idempotency",
            "repo_id",
            "created_by",
            "idempotency_key",
            unique=True,
        ),
        Index("ix_code_apply_repo_state", "repo_id", "state", "created_at"),
        Index(
            "uq_code_apply_deployment",
            "deployment_id",
            unique=True,
            postgresql_where=text("deployment_id IS NOT NULL"),
        ),
    )


class FactoryImportSeed(Base):
    __tablename__ = "factory_import_seed"

    repo_id: Mapped[str] = mapped_column(
        ForeignKey("code_repo.id", ondelete="CASCADE"), primary_key=True
    )

    kind: Mapped[str] = mapped_column(String(16), primary_key=True)
    code: Mapped[str] = mapped_column(String(128), primary_key=True)

    table_id: Mapped[str] = mapped_column(String(128), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)

    fingerprint: Mapped[str] = mapped_column(String(64), nullable=False)

    columns: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    rows: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    file: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    job_id: Mapped[str | None] = mapped_column(String(36))
    created_by: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    import_id: Mapped[str] = mapped_column(String(36), primary_key=True)

    staged: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )

    copy_from: Mapped[dict[str, Any] | None] = mapped_column(JSONB)

    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    used_version: Mapped[str | None] = mapped_column(String(32))
