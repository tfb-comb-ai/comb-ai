import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0216_table_knowledge"
down_revision = "0215_auth_attempt"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "table_asset", sa.Column("knowledge", sa.Text, nullable=False, server_default=sa.text("''"))
    )
    op.add_column(
        "table_asset",
        sa.Column("value_labels", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
    )


def downgrade() -> None:
    op.drop_column("table_asset", "value_labels")
    op.drop_column("table_asset", "knowledge")
