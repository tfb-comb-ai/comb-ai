import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0155_code_apply"
down_revision = "0154_ai_model_thinking"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "code_apply",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("idempotency_key", sa.String(80), nullable=False),
        sa.Column("base_commit", sa.String(40), nullable=False),
        sa.Column("candidate_commit", sa.String(40)),
        sa.Column("environment_commit", sa.String(40)),
        sa.Column("resources", JSONB(), nullable=False, server_default="[]"),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("error", sa.Text(), nullable=False, server_default=""),
        sa.Column("deployment_id", sa.String(36)),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "state IN ('checked','queued','building','applied','failed','stale')",
            name="ck_code_apply_state",
        ),
    )
    op.create_index(
        "uq_code_apply_idempotency",
        "code_apply",
        ["repo_id", "created_by", "idempotency_key"],
        unique=True,
    )
    op.create_index("ix_code_apply_repo_state", "code_apply", ["repo_id", "state", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_code_apply_repo_state", table_name="code_apply")
    op.drop_index("uq_code_apply_idempotency", table_name="code_apply")
    op.drop_table("code_apply")
