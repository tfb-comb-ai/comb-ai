import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0160_perf_analysis"
down_revision = "0160_report_confirm"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "perf_analysis_job",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("request", JSONB(), nullable=False),
        sa.Column("space_id", sa.String(36), nullable=False),
        sa.Column("model_id", sa.String(128), nullable=False),
        sa.Column("sql", sa.Text(), nullable=False),
        sa.Column("params", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("stages", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("status", sa.String(16), nullable=False, server_default=sa.text("'queued'")),
        sa.Column("result", JSONB(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "expires_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now() + interval '1 hour'"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('queued','running','done','failed')", name="ck_perf_analysis_job_status"
        ),
    )
    op.create_index(
        "ix_perf_analysis_job_status_created", "perf_analysis_job", ["status", "created_at"]
    )
    op.create_index(
        "ix_perf_analysis_job_actor_status", "perf_analysis_job", ["actor_id", "status"]
    )
    op.create_index("ix_perf_analysis_job_expires", "perf_analysis_job", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_perf_analysis_job_expires", table_name="perf_analysis_job")
    op.drop_index("ix_perf_analysis_job_actor_status", table_name="perf_analysis_job")
    op.drop_index("ix_perf_analysis_job_status_created", table_name="perf_analysis_job")
    op.drop_table("perf_analysis_job")
