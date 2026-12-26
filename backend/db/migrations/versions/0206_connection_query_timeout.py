import sqlalchemy as sa
from alembic import op

revision = "0206_connection_query_timeout"
down_revision = "0205_ai_provider_api_format"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "data_connection",
        sa.Column("query_timeout", sa.Integer(), nullable=False, server_default="30"),
    )


def downgrade() -> None:
    op.drop_column("data_connection", "query_timeout")
