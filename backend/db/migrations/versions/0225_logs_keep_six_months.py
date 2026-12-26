import sqlalchemy as sa
from alembic import op

revision = "0225_logs_keep_six_months"
down_revision = "0224_query_log_channel"
branch_labels = None
depends_on = None

MIN_DAYS = 180
COLUMNS = {"cube_log_days": 7, "perf_record_days": 7, "task_run_days": 90, "mcp_log_days": 30}


def upgrade() -> None:
    for column in COLUMNS:
        op.alter_column("system_log_retention", column, server_default=str(MIN_DAYS))
    for column in (*COLUMNS, "query_log_days"):
        op.execute(
            sa.text(
                f"UPDATE system_log_retention SET {column} = :days WHERE {column} < :days"
            ).bindparams(days=MIN_DAYS)
        )


def downgrade() -> None:

    for column, old in COLUMNS.items():
        op.alter_column("system_log_retention", column, server_default=str(old))
