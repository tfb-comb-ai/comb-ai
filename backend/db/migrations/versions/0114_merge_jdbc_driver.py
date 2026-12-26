from __future__ import annotations

from collections.abc import Sequence

revision: str = "0114_merge_jdbc_driver"
down_revision: str | Sequence[str] | None = ("0113_jdbc_driver", "0113_merge_sql_cube")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
