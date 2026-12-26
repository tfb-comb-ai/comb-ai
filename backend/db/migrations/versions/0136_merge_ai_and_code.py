from __future__ import annotations

from collections.abc import Sequence

revision: str = "0136_merge_ai_and_code"
down_revision: str | Sequence[str] | None = ("0135_tenant_code_store", "0134_ai_providers_models")
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
