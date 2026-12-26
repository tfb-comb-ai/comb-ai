from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014_error_log"
down_revision: str | None = "0013_message_thinking"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "error_log",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("level", sa.String(16), nullable=False),
        sa.Column("logger", sa.String(200), nullable=False, server_default=""),
        sa.Column("message", sa.Text(), nullable=False, server_default=""),
        sa.Column("request_id", sa.String(64), nullable=True),
        sa.Column("traceback", sa.Text(), nullable=False, server_default=""),
        schema="assistant",
    )
    op.create_index("ix_error_log_at", "error_log", ["occurred_at"], schema="assistant")


def downgrade() -> None:
    op.drop_table("error_log", schema="assistant")
