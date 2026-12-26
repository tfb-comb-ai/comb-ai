from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0119_cube_release_params"
down_revision: str | None = "0118_project_tree"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("cube_release", sa.Column("env_names", JSONB))
    op.add_column(
        "cube_release",
        sa.Column("env_defaults", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
    )
    op.add_column("cube_release", sa.Column("params_checked_at", sa.DateTime(timezone=True)))
    op.add_column(
        "cube_release", sa.Column("params_error", sa.Text, nullable=False, server_default="")
    )


def downgrade() -> None:
    for column in ("params_error", "params_checked_at", "env_defaults", "env_names"):
        op.drop_column("cube_release", column)
