import sqlalchemy as sa
from alembic import op

revision = "0224_query_log_channel"
down_revision = "0223_builder_connection_upkeep"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("query_log", sa.Column("channel", sa.String(16), nullable=True))
    op.create_index("ix_query_log_model_at", "query_log", ["model_id", "occurred_at"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_query_log_model_at", table_name="query_log")
    op.drop_column("query_log", "channel")
