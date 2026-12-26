from __future__ import annotations

from collections.abc import Sequence

revision: str = "0113_merge_sql_cube"
down_revision: str | Sequence[str] | None = ("0109_sql_history_source", "0112_cube_release")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
