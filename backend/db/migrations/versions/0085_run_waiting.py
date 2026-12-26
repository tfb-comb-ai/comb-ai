from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0085_run_waiting"
down_revision: str | None = "0084_model_audit"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RUN_OLD = "status IN ('queued','running','success','failed','cancelled')"
_RUN_NEW = "status IN ('queued','running','waiting','success','failed','cancelled')"
_NODE_OLD = "status IN ('running','success','failed','skipped','cancelled')"
_NODE_NEW = "status IN ('running','waiting','success','failed','skipped','cancelled')"


def upgrade() -> None:
    op.add_column("workflow_run", sa.Column("next_check_at", sa.DateTime(timezone=True)))
    op.add_column("workflow_run", sa.Column("checkpoint", sa.JSON()))
    op.drop_constraint("ck_workflow_run_status", "workflow_run", type_="check")
    op.create_check_constraint("ck_workflow_run_status", "workflow_run", _RUN_NEW)
    op.drop_constraint("ck_workflow_node_run_status", "workflow_node_run", type_="check")
    op.create_check_constraint("ck_workflow_node_run_status", "workflow_node_run", _NODE_NEW)


def downgrade() -> None:
    op.execute("UPDATE workflow_run SET status = 'failed' WHERE status = 'waiting'")
    op.execute("UPDATE workflow_node_run SET status = 'failed' WHERE status = 'waiting'")
    op.drop_constraint("ck_workflow_node_run_status", "workflow_node_run", type_="check")
    op.create_check_constraint("ck_workflow_node_run_status", "workflow_node_run", _NODE_OLD)
    op.drop_constraint("ck_workflow_run_status", "workflow_run", type_="check")
    op.create_check_constraint("ck_workflow_run_status", "workflow_run", _RUN_OLD)
    op.drop_column("workflow_run", "checkpoint")
    op.drop_column("workflow_run", "next_check_at")
