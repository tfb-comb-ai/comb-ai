from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0080_reset_report_library"
down_revision: str | None = "0079_workflow_run_user_agent"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('folder','graphic','perspective','dashboard','explore')"
_NEW = "kind IN ('folder','graphic','perspective')"


def upgrade() -> None:
    op.execute("DELETE FROM version_reference WHERE kind = 'report'")
    op.execute("DELETE FROM workspace_file")
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _NEW)


def downgrade() -> None:
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _OLD)
