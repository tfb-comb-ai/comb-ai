from __future__ import annotations

from alembic import op

revision = "0228_connection_kinds"


down_revision = "0227a_workspace_code_len"
branch_labels = None
depends_on = None

_OLD = "kind IN ('postgresql','clickhouse','mysql','duckdb','doris','hive','spark','impala')"
_NEW = (
    "kind IN ('postgresql','mysql','oracle','sqlserver','kingbase','tidb','clickhouse',"
    "'doris','starrocks','duckdb','hive','spark','impala')"
)


def _replace(condition: str) -> None:
    op.drop_constraint("ck_data_connection_kind", "data_connection", type_="check")
    op.create_check_constraint("ck_data_connection_kind", "data_connection", condition)


def upgrade() -> None:
    _replace(_NEW)


def downgrade() -> None:
    _replace(_OLD)
