from __future__ import annotations

from collections.abc import Sequence

revision: str = "0098_merge_collection_snapshots"
down_revision: str | Sequence[str] | None = ("0097_row_policy", "0087_trigger_type")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
