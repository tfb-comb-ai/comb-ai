import sqlalchemy as sa
from alembic import op

revision = "0061_recycle_domains"
down_revision = "0060_recycle_assets"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workspace_domain", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("workspace_domain", "deleted_at")
