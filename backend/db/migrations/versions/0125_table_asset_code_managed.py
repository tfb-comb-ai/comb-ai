from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0125_table_asset_code_managed"
down_revision: str | None = "0124_drop_legacy_code_paths"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    for column in ("code_managed", "uploads_allowed"):
        op.add_column(
            "table_asset",
            sa.Column(column, sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade() -> None:
    for column in ("code_managed", "uploads_allowed"):
        op.drop_column("table_asset", column)
