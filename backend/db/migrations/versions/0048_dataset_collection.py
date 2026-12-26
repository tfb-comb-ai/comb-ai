import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0048_dataset_collection"
down_revision = "0047_dataset_to_table_asset"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "dataset_collection",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default", index=True),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("draft", JSONB, nullable=False),
        sa.Column("draft_revision", sa.Integer, nullable=False, server_default="0"),
        sa.Column("published_revision", sa.Integer, nullable=True),
        sa.Column("published_draft", JSONB, nullable=True),
        sa.Column("created_by", sa.String(64), nullable=False, server_default="system"),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default="system"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("dataset_collection")
