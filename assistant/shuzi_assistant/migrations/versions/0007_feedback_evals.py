from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0007_feedback_evals"
down_revision: str | None = "0006_connection"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"
REASONS = "('wrong_number', 'wrong_definition', 'misunderstood', 'slow', 'other')"


def upgrade() -> None:
    op.create_table(
        "feedback",
        sa.Column(
            "message_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.message.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.session.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("rating", sa.String(8), nullable=False),
        sa.Column("reason", sa.String(24)),
        sa.Column("comment", sa.Text(), nullable=False, server_default=""),
        sa.Column("prompt_version", sa.String(64)),
        sa.Column("llm_model", sa.String(200)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("rating IN ('up', 'down')", name="ck_feedback_rating"),
        sa.CheckConstraint(f"reason IS NULL OR reason IN {REASONS}", name="ck_feedback_reason"),
        schema=S,
    )
    op.create_index(
        "ix_feedback_tenant_recent",
        "feedback",
        ["tenant_id", sa.text("created_at DESC")],
        schema=S,
    )
    op.create_table(
        "eval_case",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("expects", sa.String(8), nullable=False),
        sa.Column("query", postgresql.JSONB()),
        sa.Column("phrases", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("expected_preview", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("expected_at", sa.DateTime(timezone=True)),
        sa.Column("expected_by", sa.String(64)),
        sa.Column("source_message_id", sa.Uuid()),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("expects IN ('answer', 'ask', 'missing')", name="ck_eval_case_expects"),
        sa.CheckConstraint("expects <> 'answer' OR query IS NOT NULL", name="ck_eval_case_query"),
        schema=S,
    )
    op.create_index("ix_eval_case_tenant", "eval_case", ["tenant_id", "created_at"], schema=S)
    op.create_table(
        "eval_run",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("status", sa.String(8), nullable=False),
        sa.Column("started_by", sa.String(64), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.Column("prompt_version", sa.String(64)),
        sa.Column("total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("passed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("not_scored", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("results", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("error", sa.Text()),
        sa.CheckConstraint("status IN ('running', 'done', 'failed')", name="ck_eval_run_status"),
        schema=S,
    )
    op.create_index("ix_eval_run_tenant", "eval_run", ["tenant_id", "started_at"], schema=S)


def downgrade() -> None:
    op.drop_table("eval_run", schema=S)
    op.drop_table("eval_case", schema=S)
    op.drop_table("feedback", schema=S)
