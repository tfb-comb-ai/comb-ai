import sqlalchemy as sa
from alembic import op

revision = "0240_signup_limits"
down_revision = "0239_signup_llm_quota"
branch_labels = None
depends_on = None

ACTIVE = sa.text("status IN ('queued', 'running')")


def upgrade() -> None:
    op.add_column(
        "system_signup",
        sa.Column(
            "llm_total_daily_tokens", sa.Integer(), nullable=False, server_default="10000000"
        ),
    )
    op.create_index(
        "ix_landing_job_active_actor", "landing_job", ["actor_id"], postgresql_where=ACTIVE
    )
    op.create_index(
        "ix_collection_job_active_actor", "collection_job", ["actor_id"], postgresql_where=ACTIVE
    )


def downgrade() -> None:
    op.drop_index("ix_collection_job_active_actor", table_name="collection_job")
    op.drop_index("ix_landing_job_active_actor", table_name="landing_job")
    op.drop_column("system_signup", "llm_total_daily_tokens")
