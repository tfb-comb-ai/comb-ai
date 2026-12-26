from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032_message_model_id"
down_revision: str | None = "0031_file_pinned"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.add_column("message", sa.Column("llm_model_id", sa.String(32)), schema=SCHEMA)


def downgrade() -> None:
    op.drop_column("message", "llm_model_id", schema=SCHEMA)
