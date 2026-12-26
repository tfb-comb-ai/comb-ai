import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0032_asset_catalog"
down_revision = "0031_flow_scratch"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("dataset", "data_connection", "semantic_model", "data_version"):
        op.add_column(
            table, sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default")
        )
        op.create_index(f"ix_{table}_tenant_id", table, ["tenant_id"])
    for name, size, default, nullable in (
        ("domain_id", 64, "valuation", False),
        ("folder_id", 64, None, True),
        ("owner_id", 64, None, True),
        ("created_by", 64, "system", False),
        ("updated_by", 64, "system", False),
    ):
        op.add_column(
            "dataset", sa.Column(name, sa.String(size), nullable=nullable, server_default=default)
        )
    op.add_column(
        "dataset",
        sa.Column(
            "tags", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
    )
    op.add_column(
        "dataset", sa.Column("revision", sa.Integer(), nullable=False, server_default="1")
    )
    op.create_table(
        "asset_directory",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("kind", sa.String(16), primary_key=True),
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("spec", postgresql.JSONB(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("asset_directory")
    for name in (
        "domain_id",
        "folder_id",
        "owner_id",
        "created_by",
        "updated_by",
        "tags",
        "revision",
    ):
        op.drop_column("dataset", name)
    for table in ("dataset", "data_connection", "semantic_model", "data_version"):
        op.drop_index(f"ix_{table}_tenant_id", table_name=table)
        op.drop_column(table, "tenant_id")
