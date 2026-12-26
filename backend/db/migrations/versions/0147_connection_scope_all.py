import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0147_connection_scope_all"
down_revision = "0146_preset_role_text"
branch_labels = None
depends_on = None

TABLES = ("space_connection", "space_connection_grant")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(
            table,
            sa.Column("all_tables", sa.Boolean(), nullable=False, server_default=sa.false()),
        )
        op.add_column(
            table,
            sa.Column(
                "excluded",
                postgresql.JSONB(),
                nullable=False,
                server_default=sa.text("'[]'::jsonb"),
            ),
        )
        op.add_column(
            table,
            sa.Column("preview_all", sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade() -> None:
    for table in TABLES:
        op.drop_column(table, "preview_all")
        op.drop_column(table, "excluded")
        op.drop_column(table, "all_tables")
