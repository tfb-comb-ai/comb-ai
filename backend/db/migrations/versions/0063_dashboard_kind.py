from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0063_dashboard_kind"
down_revision: str | None = "0062_clear_stale_reports"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('folder','graphic','perspective')"
_NEW = "kind IN ('folder','graphic','perspective','dashboard')"


def upgrade() -> None:
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _NEW)


def downgrade() -> None:
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _OLD)
