import sqlalchemy as sa
from alembic import op

revision = "0185_error_log_dedupe"
down_revision = "0184_metric_center"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("error_log", sa.Column("fingerprint", sa.String(40)))
    op.add_column("error_log", sa.Column("count", sa.Integer(), nullable=False, server_default="1"))
    op.add_column("error_log", sa.Column("last_seen_at", sa.DateTime(timezone=True)))
    op.execute("UPDATE error_log SET last_seen_at = occurred_at")

    op.alter_column("error_log", "last_seen_at", nullable=False, server_default=sa.text("now()"))
    op.create_index("ix_error_log_last_seen", "error_log", ["last_seen_at"])
    op.create_index("ix_error_log_fingerprint", "error_log", ["fingerprint", "occurred_at"])

    op.create_index(
        "ix_cube_log_errors",
        "cube_log",
        ["occurred_at"],
        postgresql_where=sa.text("level = 'error'"),
    )


def downgrade() -> None:
    op.drop_index("ix_cube_log_errors", "cube_log")
    op.drop_index("ix_error_log_fingerprint", "error_log")
    op.drop_index("ix_error_log_last_seen", "error_log")
    op.drop_column("error_log", "last_seen_at")
    op.drop_column("error_log", "count")
    op.drop_column("error_log", "fingerprint")
