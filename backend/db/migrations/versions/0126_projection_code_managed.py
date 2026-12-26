from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0126_projection_code_managed"
down_revision: str | None = "0125_table_asset_code_managed"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("dataset_collection", "semantic_model", "workspace_file")


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column("code_managed", sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade() -> None:
    for table in _TABLES:
        op.drop_column(table, "code_managed")
