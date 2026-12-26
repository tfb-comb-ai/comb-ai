from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0112_cube_release"
down_revision: str | None = "0111_cube_cluster_public_url"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "cube_release",
        sa.Column("version", sa.String(16), primary_key=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False, server_default=""),
        sa.Column("url", sa.String(255), nullable=False, server_default=""),
        sa.Column("cube_image", sa.String(255), nullable=True),
        sa.Column("cubestore_image", sa.String(255), nullable=True),
        sa.Column(
            "fetched_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.add_column(
        "cube_cluster", sa.Column("releases_fetched_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column(
        "cube_cluster", sa.Column("releases_error", sa.Text(), nullable=False, server_default="")
    )


def downgrade() -> None:
    op.drop_column("cube_cluster", "releases_error")
    op.drop_column("cube_cluster", "releases_fetched_at")
    op.drop_table("cube_release")
