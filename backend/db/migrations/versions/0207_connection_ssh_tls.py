import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0207_connection_ssh_tls"
down_revision = "0206_connection_query_timeout"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("data_connection", sa.Column("ssh", JSONB(), nullable=True))
    op.add_column("data_connection", sa.Column("tls", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("data_connection", "tls")
    op.drop_column("data_connection", "ssh")
