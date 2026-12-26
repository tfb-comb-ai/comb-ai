from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import context, op

revision: str = "0087_trigger_type"
down_revision: str | None = "0086_collection_snapshots"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("collection_snapshot", "collection_job")


def upgrade() -> None:

    if context.is_offline_mode():
        return
    inspector = sa.inspect(op.get_bind())
    for table in _TABLES:
        columns = {c["name"] for c in inspector.get_columns(table)}
        if "trigger" in columns and "trigger_type" not in columns:
            op.alter_column(table, "trigger", new_column_name="trigger_type")


def downgrade() -> None:

    pass
