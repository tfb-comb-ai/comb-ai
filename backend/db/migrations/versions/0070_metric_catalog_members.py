import sqlalchemy as sa
from alembic import op

revision = "0070_metric_catalog_members"
down_revision = "0069_export_principal"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DELETE FROM metric_revision")
    op.execute("DELETE FROM metric")
    op.add_column("metric", sa.Column("tenant_id", sa.String(64)))
    op.add_column("metric", sa.Column("model_id", sa.String(128)))
    op.add_column("metric", sa.Column("view_name", sa.String(128)))
    op.add_column("metric", sa.Column("member", sa.String(256)))
    op.add_column("metric", sa.Column("release_id", sa.String(64)))
    op.create_index("ix_metric_tenant_id", "metric", ["tenant_id"])
    op.create_index("ix_metric_model_id", "metric", ["model_id"])
    op.create_index("ix_metric_release_id", "metric", ["release_id"])


def downgrade() -> None:
    op.drop_index("ix_metric_release_id", table_name="metric")
    op.drop_index("ix_metric_model_id", table_name="metric")
    op.drop_index("ix_metric_tenant_id", table_name="metric")
    op.drop_column("metric", "release_id")
    op.drop_column("metric", "member")
    op.drop_column("metric", "view_name")
    op.drop_column("metric", "model_id")
    op.drop_column("metric", "tenant_id")
