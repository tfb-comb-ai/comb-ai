from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0120_code_repository"
down_revision: str | None = "0119_cube_release_params"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _now(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def upgrade() -> None:
    op.create_table(
        "code_repo",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("default_branch", sa.String(100), nullable=False),
        sa.Column("required_approvals", sa.Integer(), nullable=False),
        sa.Column("require_code_owner_review", sa.Boolean(), nullable=False),
        sa.Column("allow_self_approval", sa.Boolean(), nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        _now("created_at"),
        _now("updated_at"),
    )
    op.create_table(
        "code_ref",
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("name", sa.String(255), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("commit_sha", sa.String(40), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        _now("updated_at"),
    )
    op.create_table(
        "code_change",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("branch", sa.String(255), nullable=False),
        sa.Column("merge_parent", sa.String(40)),
        sa.Column("conflicts", postgresql.JSONB(), nullable=False),
        sa.Column("contributors", postgresql.JSONB(), nullable=False),
        sa.Column("merge_commit", sa.String(40)),
        sa.Column("merged_by", sa.String(64)),
        sa.Column("merged_at", sa.DateTime(timezone=True)),
        sa.Column("created_by", sa.String(64), nullable=False),
        _now("created_at"),
        _now("updated_at"),
        sa.CheckConstraint(
            "status IN ('open', 'review', 'merged', 'closed')", name="ck_code_change_status"
        ),
    )
    op.create_index("ix_code_change_repo_status", "code_change", ["repo_id", "status"])
    op.create_table(
        "code_change_file",
        sa.Column(
            "change_id",
            sa.String(36),
            sa.ForeignKey("code_change.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("path", sa.String(400), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("blob", sa.String(40)),
        sa.Column("updated_by", sa.String(64), nullable=False),
        _now("updated_at"),
    )
    op.create_table(
        "code_review",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "change_id",
            sa.String(36),
            sa.ForeignKey("code_change.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("reviewer_id", sa.String(64), nullable=False),
        sa.Column("state", sa.String(32), nullable=False),
        sa.Column("commit_sha", sa.String(40), nullable=False),
        sa.Column("comment", sa.Text(), nullable=False),
        _now("created_at"),
        sa.CheckConstraint(
            "state IN ('approved', 'changes_requested')", name="ck_code_review_state"
        ),
    )
    op.create_index("ix_code_review_change", "code_review", ["change_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_code_review_change", table_name="code_review")
    op.drop_table("code_review")
    op.drop_table("code_change_file")
    op.drop_index("ix_code_change_repo_status", table_name="code_change")
    op.drop_table("code_change")
    op.drop_table("code_ref")
    op.drop_table("code_repo")
