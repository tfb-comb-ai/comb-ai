from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0121_code_deployment"
down_revision: str | None = "0120_code_repository"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _now(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now())


def upgrade() -> None:
    op.add_column("collection_job", sa.Column("deployment_id", sa.String(36)))
    op.create_index("ix_collection_job_deployment_id", "collection_job", ["deployment_id"])
    op.drop_constraint("ck_collection_snapshot_status", "collection_snapshot", type_="check")
    op.create_check_constraint(
        "ck_collection_snapshot_status",
        "collection_snapshot",
        "status IN ('building','staged','ready','failed','cancelled')",
    )
    op.create_table(
        "code_environment",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("auto_deploy", sa.Boolean(), nullable=False),
        sa.Column("connections", postgresql.JSONB(), nullable=False),
        sa.Column("uploads", postgresql.JSONB(), nullable=False),
        sa.Column("row_policies", postgresql.JSONB(), nullable=False),
        sa.Column("deployed_commit", sa.String(40)),
        sa.Column("deployment_id", sa.String(36)),
        sa.Column("revision", sa.Integer(), nullable=False),
        _now("created_at"),
        _now("updated_at"),
    )
    op.create_index(
        "uq_code_environment_name", "code_environment", ["repo_id", "name"], unique=True
    )
    op.create_table(
        "code_deployment",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "environment_id",
            sa.String(36),
            sa.ForeignKey("code_environment.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("commit_sha", sa.String(40), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("phase", sa.String(32), nullable=False),
        sa.Column("state", postgresql.JSONB(), nullable=False),
        sa.Column("log", postgresql.JSONB(), nullable=False),
        sa.Column("error", sa.Text(), nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        _now("created_at"),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')",
            name="ck_code_deployment_status",
        ),
        sa.CheckConstraint("kind IN ('deploy', 'refresh')", name="ck_code_deployment_kind"),
    )
    op.create_index("ix_code_deployment_env", "code_deployment", ["environment_id", "created_at"])
    op.create_index(
        "uq_code_deployment_active",
        "code_deployment",
        ["environment_id"],
        unique=True,
        postgresql_where=sa.text("status IN ('queued', 'running')"),
    )


def downgrade() -> None:
    op.drop_index("uq_code_deployment_active", table_name="code_deployment")
    op.drop_index("ix_code_deployment_env", table_name="code_deployment")
    op.drop_table("code_deployment")
    op.drop_index("uq_code_environment_name", table_name="code_environment")
    op.drop_table("code_environment")

    op.execute("UPDATE collection_snapshot SET status = 'failed' WHERE status = 'staged'")
    op.drop_constraint("ck_collection_snapshot_status", "collection_snapshot", type_="check")
    op.create_check_constraint(
        "ck_collection_snapshot_status",
        "collection_snapshot",
        "status IN ('building','ready','failed','cancelled')",
    )
    op.drop_index("ix_collection_job_deployment_id", table_name="collection_job")
    op.drop_column("collection_job", "deployment_id")
