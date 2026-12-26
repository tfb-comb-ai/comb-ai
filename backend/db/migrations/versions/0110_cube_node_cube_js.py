from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0110_cube_node_cube_js"
down_revision: str | None = "0109_cube_cluster"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cube_node", sa.Column("cube_js_hash", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("cube_node", "cube_js_hash")
