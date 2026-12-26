from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0022_debug_cache_single_copy"
down_revision: str | None = "0021_debug_rows_ordered"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column(
        "flow_debug_cache",
        sa.Column(
            "value_is_rows",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )

    op.execute("DELETE FROM flow_debug_cache")


def downgrade() -> None:
    op.drop_column("flow_debug_cache", "value_is_rows")
