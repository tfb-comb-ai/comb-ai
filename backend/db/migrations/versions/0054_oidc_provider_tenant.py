import sqlalchemy as sa
from alembic import op

revision = "0054_oidc_provider_tenant"
down_revision = "0053_collection_job"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "oidc_provider",
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
    )
    op.create_index("ix_oidc_provider_tenant_id", "oidc_provider", ["tenant_id"])


def downgrade() -> None:
    op.drop_index("ix_oidc_provider_tenant_id", table_name="oidc_provider")
    op.drop_column("oidc_provider", "tenant_id")
