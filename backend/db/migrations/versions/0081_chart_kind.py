from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0081_chart_kind"
down_revision: str | None = "0080_reset_report_library"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('folder','graphic','perspective')"
_NEW = "kind IN ('folder','graphic','perspective','chart')"


def upgrade() -> None:
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _NEW)


def downgrade() -> None:
    op.execute("DELETE FROM workspace_file WHERE kind = 'chart'")
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _OLD)
