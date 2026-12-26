from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0029_share_hide_author"
down_revision: str | None = "0028_version_name"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.add_column(
        "share",
        sa.Column("hide_author", sa.Boolean(), nullable=False, server_default=sa.false()),
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_column("share", "hide_author", schema=SCHEMA)
