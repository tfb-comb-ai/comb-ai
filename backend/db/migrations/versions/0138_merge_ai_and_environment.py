from __future__ import annotations

from collections.abc import Sequence

revision: str = "0138_merge_ai_and_environment"
down_revision: str | Sequence[str] | None = ("0137_environment_inherit", "0136_merge_ai_and_code")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
