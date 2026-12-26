import sqlalchemy as sa
from alembic import op

revision = "0201_oauth_grant_device"
down_revision = "0200_mcp_people_info"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("oauth_code", "oauth_grant"):
        op.add_column(table, sa.Column("authorized_ip", sa.String(64)))
        op.add_column(table, sa.Column("authorized_agent", sa.String(300)))


def downgrade() -> None:
    for table in ("oauth_code", "oauth_grant"):
        op.drop_column(table, "authorized_agent")
        op.drop_column(table, "authorized_ip")
