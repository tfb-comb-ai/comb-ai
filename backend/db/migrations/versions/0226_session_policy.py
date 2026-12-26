import sqlalchemy as sa
from alembic import op

revision = "0226_session_policy"
down_revision = "0225_logs_keep_six_months"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_session_policy",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("session_idle_days", sa.Integer(), nullable=False, server_default="30"),
        sa.Column("session_max_days", sa.Integer(), nullable=True),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("id = 1", name="ck_system_session_policy_singleton"),
    )
    op.execute("INSERT INTO system_session_policy (id) VALUES (1)")


def downgrade() -> None:
    op.drop_table("system_session_policy")
