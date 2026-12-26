import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0227_analytics"
down_revision = "0226_session_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_analytics",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("config", JSONB(), nullable=False, server_default="{}"),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("id = 1", name="ck_system_analytics_singleton"),
    )


def downgrade() -> None:
    op.drop_table("system_analytics")
