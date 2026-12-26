from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0021_debug_rows_ordered"
down_revision: str | None = "0020_cube_core"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:

    op.alter_column(
        "flow_debug_cache",
        "rows",
        existing_type=postgresql.JSONB(),
        type_=sa.JSON(),
        existing_nullable=True,
        postgresql_using="rows::text::json",
    )


def downgrade() -> None:
    op.alter_column(
        "flow_debug_cache",
        "rows",
        existing_type=sa.JSON(),
        type_=postgresql.JSONB(),
        existing_nullable=True,
        postgresql_using="rows::text::jsonb",
    )
