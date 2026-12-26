from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0030_share_tables"
down_revision: str | None = "0029_share_hide_author"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.add_column(
        "share",
        sa.Column("table_ids", postgresql.JSONB(), nullable=False, server_default="[]"),
        schema=SCHEMA,
    )
    op.add_column(
        "share",
        sa.Column("author_table_scopes", postgresql.JSONB(), nullable=False, server_default="{}"),
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_column("share", "author_table_scopes", schema=SCHEMA)
    op.drop_column("share", "table_ids", schema=SCHEMA)
