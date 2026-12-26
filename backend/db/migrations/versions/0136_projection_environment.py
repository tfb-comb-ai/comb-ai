from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0136_projection_environment"
down_revision: str | None = "0135_tenant_code_store"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("dataset_collection", "semantic_model", "table_asset", "workflow", "workspace_file")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("environment_id", sa.String(36)))
        op.create_index(f"ix_{table}_environment_id", table, ["environment_id"])


def downgrade() -> None:
    for table in TABLES:
        op.drop_index(f"ix_{table}_environment_id", table_name=table)
        op.drop_column(table, "environment_id")
