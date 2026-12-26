from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013_message_thinking"
down_revision: str | None = "0012_skill_kind"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("message", sa.Column("thinking", sa.String(40)), schema="assistant")


def downgrade() -> None:
    op.drop_column("message", "thinking", schema="assistant")
