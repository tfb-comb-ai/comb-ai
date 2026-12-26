from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0116_cube_local_deployment"
down_revision: str | None = "0115_jdbc_bootstrap"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "cube_node",
        sa.Column("deployment_mode", sa.String(16), nullable=False, server_default="pipeline"),
    )
    op.add_column(
        "cube_rolling_job",
        sa.Column("automatic", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("cube_rolling_job", "automatic")
    op.drop_column("cube_node", "deployment_mode")
