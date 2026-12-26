from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision: str = "0027_debug_response_shape"
down_revision: str | None = "0026_semantic_model_canvas"
branch_labels: str | None = None
depends_on: str | None = None


def upgrade() -> None:
    op.add_column("flow_debug_cache", sa.Column("shape", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("flow_debug_cache", "shape")
