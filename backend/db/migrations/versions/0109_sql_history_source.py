from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0109_sql_history_source"
down_revision: str | None = "0108_semantic_server"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("sql_query_history", sa.Column("source_kind", sa.String(16), nullable=True))
    op.add_column("sql_query_history", sa.Column("connection_id", sa.String(64), nullable=True))
    op.create_check_constraint(
        "ck_sql_history_source_kind",
        "sql_query_history",
        "source_kind IS NULL OR source_kind IN ('platform','connection')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_sql_history_source_kind", "sql_query_history", type_="check")
    op.drop_column("sql_query_history", "connection_id")
    op.drop_column("sql_query_history", "source_kind")
