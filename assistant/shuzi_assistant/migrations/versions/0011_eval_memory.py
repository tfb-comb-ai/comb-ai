from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0011_eval_memory"
down_revision: str | None = "0010_memory"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "eval_run",
        sa.Column("memory", sa.Boolean(), nullable=False, server_default=sa.true()),
        schema="assistant",
    )


def downgrade() -> None:
    op.drop_column("eval_run", "memory", schema="assistant")
