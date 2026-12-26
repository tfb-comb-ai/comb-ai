from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011_debug_cache_label"
down_revision: str | None = "0010_flow_credential"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:

    op.add_column(
        "flow_debug_cache",
        sa.Column("label", sa.String(length=200), nullable=False, server_default=""),
    )

    op.execute("DELETE FROM flow_debug_cache")


def downgrade() -> None:

    op.drop_column("flow_debug_cache", "label")
