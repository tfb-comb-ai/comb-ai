from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0111_cube_cluster_public_url"
down_revision: str | None = "0110_cube_node_cube_js"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cube_cluster", sa.Column("public_api_url", sa.String(255), nullable=True))


def downgrade() -> None:
    op.drop_column("cube_cluster", "public_api_url")
