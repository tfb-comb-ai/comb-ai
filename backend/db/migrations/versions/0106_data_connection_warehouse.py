from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0106_data_connection_warehouse"
down_revision: str | None = "0105_user_page_open_mode"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('postgresql','clickhouse','mysql','duckdb','doris')"
_NEW = "kind IN ('postgresql','clickhouse','mysql','duckdb','doris','hive','spark','impala')"


def upgrade() -> None:
    op.drop_constraint("ck_data_connection_kind", "data_connection", type_="check")
    op.create_check_constraint("ck_data_connection_kind", "data_connection", _NEW)
    op.add_column(
        "data_connection",
        sa.Column("direct_query", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("data_connection", "direct_query")
    op.drop_constraint("ck_data_connection_kind", "data_connection", type_="check")
    op.create_check_constraint("ck_data_connection_kind", "data_connection", _OLD)
