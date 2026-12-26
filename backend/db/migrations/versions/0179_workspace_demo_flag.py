import sqlalchemy as sa
from alembic import op

revision = "0179_workspace_demo_flag"
down_revision = "0178_drop_business_domain"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workspace",
        sa.Column("demo", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("workspace", "demo")
