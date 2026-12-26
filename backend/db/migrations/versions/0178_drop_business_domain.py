import sqlalchemy as sa
from alembic import op

revision = "0178_drop_business_domain"
down_revision = "0177_license_code_column"
branch_labels = None
depends_on = None

_DEFINITIONS = (
    ("dataset_collection", "draft"),
    ("dataset_collection", "published_draft"),
    ("collection_revision", "definition"),
    ("collection_job", "definition"),
)
_ACTIONS = (("workspace_member", "actions"), ("workspace_role", "actions"))


def upgrade() -> None:
    op.drop_column("table_asset", "domain_id")
    op.drop_column("metric", "domain")
    op.execute("DELETE FROM recycle_entry WHERE kind = 'domain'")
    op.drop_table("workspace_domain")
    op.execute("DELETE FROM asset_directory WHERE kind = 'domain'")
    op.execute(
        "UPDATE asset_directory SET spec = spec - 'domain_id' "
        "WHERE kind = 'folder' AND spec ? 'domain_id'"
    )
    for table, column in _ACTIONS:
        op.execute(
            f"UPDATE {table} SET {column} = {column} - 'domains.manage' "
            f"WHERE {column} ? 'domains.manage'"
        )
    for table, column in _DEFINITIONS:
        op.execute(
            f"UPDATE {table} SET {column} = {column} - 'domain_id' "
            f"WHERE {column} IS NOT NULL AND {column} ? 'domain_id'"
        )


def downgrade() -> None:

    op.create_table(
        "workspace_domain",
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("space_id", "name", name="uq_workspace_domain_name"),
    )
    op.add_column(
        "metric",
        sa.Column("domain", sa.String(64), nullable=False, server_default=""),
    )
    op.add_column(
        "table_asset",
        sa.Column("domain_id", sa.String(64), nullable=False, server_default="valuation"),
    )
