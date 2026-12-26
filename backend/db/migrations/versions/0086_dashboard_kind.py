from collections.abc import Sequence

from alembic import op

revision: str = "0086_dashboard_kind"
down_revision: str | None = "0085_run_waiting"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('folder','graphic','perspective','chart')"
_NEW = "kind IN ('folder','graphic','perspective','chart','dashboard')"


def upgrade() -> None:
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _NEW)


def downgrade() -> None:
    op.execute("DELETE FROM workspace_file WHERE kind = 'dashboard'")
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _OLD)
