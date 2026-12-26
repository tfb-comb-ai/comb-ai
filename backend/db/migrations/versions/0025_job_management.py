from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0025_job_management"
down_revision: str | None = "0024_flow_job_control"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "export_job",
        sa.Column(
            "cancel_requested", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    op.drop_constraint("ck_landing_job_status", "landing_job", type_="check")
    op.create_check_constraint(
        "ck_landing_job_status",
        "landing_job",
        "status IN ('queued','running','success','failed','skipped','cancelled')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_landing_job_status", "landing_job", type_="check")
    op.create_check_constraint(
        "ck_landing_job_status",
        "landing_job",
        "status IN ('queued','running','success','failed','skipped')",
    )
    op.drop_column("export_job", "cancel_requested")
