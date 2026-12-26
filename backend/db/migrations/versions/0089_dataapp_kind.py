from collections.abc import Sequence

from alembic import op

revision: str = "0089_dataapp_kind"
down_revision: str | None = "0088_ai_provider"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('folder','graphic','perspective','chart','dashboard')"
_NEW = "kind IN ('folder','graphic','perspective','chart','dashboard','dataapp')"


def upgrade() -> None:
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _NEW)


def downgrade() -> None:
    op.execute("DELETE FROM workspace_file WHERE kind = 'dataapp'")
    op.drop_constraint("workspace_file_kind_check", "workspace_file", type_="check")
    op.create_check_constraint("workspace_file_kind_check", "workspace_file", _OLD)
