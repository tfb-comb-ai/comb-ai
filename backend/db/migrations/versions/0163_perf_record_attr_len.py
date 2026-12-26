import sqlalchemy as sa
from alembic import op

revision = "0163_perf_record_attr_len"
down_revision = "0162_perf_record_no_fk"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for column in ("report_id", "tile_id"):
        op.alter_column("perf_record", column, type_=sa.String(128), existing_type=sa.String(64))


def downgrade() -> None:

    op.execute("DELETE FROM perf_record WHERE length(report_id) > 64 OR length(tile_id) > 64")
    for column in ("report_id", "tile_id"):
        op.alter_column("perf_record", column, type_=sa.String(64), existing_type=sa.String(128))
