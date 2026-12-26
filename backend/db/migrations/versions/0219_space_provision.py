import sqlalchemy as sa
from alembic import op

revision = "0219_space_provision"
down_revision = "0218_metric_domain_space"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_provision_policy",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("space_provision", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("user_provision_policy")
