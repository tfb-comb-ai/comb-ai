import sqlalchemy as sa
from alembic import op

revision = "0060_recycle_assets"
down_revision = "0059_collection_binding"
branch_labels = None
depends_on = None
TABLES = (
    "data_version",
    "data_connection",
    "table_asset",
    "dataset_collection",
    "semantic_model",
    "workflow",
    "python_script",
    "semantic_view",
    "metric",
    "capability_provider",
    "variable_group",
    "variable",
)


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "recycle_entry",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("resource_id", sa.String(128), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("space_id", sa.String(36)),
        sa.Column("owner_id", sa.String(64)),
        sa.Column("deleted_by", sa.String(64), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("error", sa.Text, nullable=False, server_default=""),
    )
    from sqlalchemy.dialects.postgresql import JSONB

    op.create_table(
        "recycle_file_purge",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("paths", JSONB, nullable=False),
        sa.Column("error", sa.Text, nullable=False, server_default=""),
    )
    op.create_index("ix_recycle_entry_tenant_id", "recycle_entry", ["tenant_id"])
    op.create_index("ix_recycle_entry_expires_at", "recycle_entry", ["expires_at"])
    op.create_unique_constraint(
        "uq_recycle_resource", "recycle_entry", ["tenant_id", "kind", "resource_id"]
    )


def downgrade() -> None:
    op.drop_table("recycle_file_purge")
    op.drop_table("recycle_entry")
    for table in TABLES:
        op.drop_column(table, "deleted_at")
