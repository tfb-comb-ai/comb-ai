import sqlalchemy as sa
from alembic import op

revision = "0051_collection_upload"
down_revision = "0050_rename_table_asset_indexes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "collection_upload",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default", index=True),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("file", sa.LargeBinary, nullable=False),
        sa.Column("file_name", sa.String(255), nullable=False, server_default=""),
        sa.Column("created_by", sa.String(64), nullable=False, server_default="system"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("collection_upload")
