from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0132_environment_approval"
down_revision: str | None = "0131_code_upstream"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD = "status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')"
NEW = "status IN ('pending', 'queued', 'running', 'succeeded', 'failed', 'cancelled')"


def upgrade() -> None:
    op.add_column(
        "code_environment",
        sa.Column("approvers", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
    )
    op.add_column(
        "code_environment",
        sa.Column("separate_author", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("code_deployment", sa.Column("approved_by", sa.String(64)))
    op.add_column("code_deployment", sa.Column("approved_at", sa.DateTime(timezone=True)))
    op.drop_constraint("ck_code_deployment_status", "code_deployment", type_="check")
    op.create_check_constraint("ck_code_deployment_status", "code_deployment", NEW)


def downgrade() -> None:
    op.execute("UPDATE code_deployment SET status = 'cancelled' WHERE status = 'pending'")
    op.drop_constraint("ck_code_deployment_status", "code_deployment", type_="check")
    op.create_check_constraint("ck_code_deployment_status", "code_deployment", OLD)
    op.drop_column("code_deployment", "approved_at")
    op.drop_column("code_deployment", "approved_by")
    op.drop_column("code_environment", "separate_author")
    op.drop_column("code_environment", "approvers")
