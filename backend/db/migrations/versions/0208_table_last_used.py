import sqlalchemy as sa
from alembic import op

revision = "0208_table_last_used"
down_revision = "0207_connection_ssh_tls"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("table_asset", sa.Column("last_used_at", sa.DateTime(timezone=True)))
    op.add_column(
        "system_log_retention",
        sa.Column(
            "personal_table_rows_max", sa.BigInteger(), nullable=False, server_default="2000000"
        ),
    )
    op.add_column(
        "system_log_retention",
        sa.Column("personal_tables_max", sa.Integer(), nullable=False, server_default="100"),
    )


def downgrade() -> None:
    op.drop_column("system_log_retention", "personal_tables_max")
    op.drop_column("system_log_retention", "personal_table_rows_max")
    op.drop_column("table_asset", "last_used_at")
