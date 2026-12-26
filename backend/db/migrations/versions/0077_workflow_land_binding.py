import sqlalchemy as sa
from alembic import op

revision = "0077_workflow_land_binding"
down_revision = "0076_table_asset_physical_only"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workflow_land_binding",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column(
            "workflow_id",
            sa.String(64),
            sa.ForeignKey("workflow.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("node_id", sa.String(64), primary_key=True),
        sa.Column("dataset_id", sa.String(64), nullable=False),
        sa.Column("asset_created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("workflow_land_binding")
