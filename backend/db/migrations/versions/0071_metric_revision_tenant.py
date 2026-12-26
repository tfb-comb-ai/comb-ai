import sqlalchemy as sa
from alembic import op

revision = "0071_metric_revision_tenant"
down_revision = "0070_metric_catalog_members"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("metric_revision", sa.Column("tenant_id", sa.String(64)))
    op.create_index("ix_metric_revision_tenant_id", "metric_revision", ["tenant_id"])


def downgrade() -> None:
    op.drop_index("ix_metric_revision_tenant_id", table_name="metric_revision")
    op.drop_column("metric_revision", "tenant_id")
