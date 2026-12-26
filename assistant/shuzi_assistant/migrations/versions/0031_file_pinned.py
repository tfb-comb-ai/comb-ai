from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0031_file_pinned"
down_revision: str | None = "0030_share_tables"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.add_column("artifact", sa.Column("pinned_at", sa.DateTime(timezone=True)), schema=SCHEMA)


def downgrade() -> None:
    op.drop_column("artifact", "pinned_at", schema=SCHEMA)
