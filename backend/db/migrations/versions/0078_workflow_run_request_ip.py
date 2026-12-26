import sqlalchemy as sa
from alembic import op

revision = "0078_workflow_run_request_ip"
down_revision = "0077_workflow_land_binding"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("workflow_run", sa.Column("request_ip", sa.String(45), nullable=True))


def downgrade() -> None:
    op.drop_column("workflow_run", "request_ip")
