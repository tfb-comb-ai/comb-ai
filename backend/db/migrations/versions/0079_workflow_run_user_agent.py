import sqlalchemy as sa
from alembic import op

revision = "0079_workflow_run_user_agent"
down_revision = "0078_workflow_run_request_ip"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("workflow_run", sa.Column("request_user_agent", sa.String(512), nullable=True))


def downgrade() -> None:
    op.drop_column("workflow_run", "request_user_agent")
