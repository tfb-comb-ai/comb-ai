from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003_compaction"
down_revision: str | None = "0002_artifacts"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def upgrade() -> None:

    op.add_column("session", sa.Column("compacted_through", sa.Uuid()), schema=S)


def downgrade() -> None:
    op.drop_column("session", "compacted_through", schema=S)
