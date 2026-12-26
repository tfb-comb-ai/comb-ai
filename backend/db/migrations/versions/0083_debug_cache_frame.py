from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0083_debug_cache_frame"
down_revision: str | None = "0082_merge_chart_and_notes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("flow_debug_cache", sa.Column("frame", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("flow_debug_cache", "frame")
