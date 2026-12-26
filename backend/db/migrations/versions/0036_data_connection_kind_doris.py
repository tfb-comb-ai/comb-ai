from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0036_data_connection_kind_doris"
down_revision: str | None = "0035_drop_flow_scratch"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "kind IN ('postgresql','clickhouse','mysql','duckdb')"
_NEW = "kind IN ('postgresql','clickhouse','mysql','duckdb','doris')"


def upgrade() -> None:
    op.drop_constraint("ck_data_connection_kind", "data_connection", type_="check")
    op.create_check_constraint("ck_data_connection_kind", "data_connection", _NEW)


def downgrade() -> None:
    op.drop_constraint("ck_data_connection_kind", "data_connection", type_="check")
    op.create_check_constraint("ck_data_connection_kind", "data_connection", _OLD)
