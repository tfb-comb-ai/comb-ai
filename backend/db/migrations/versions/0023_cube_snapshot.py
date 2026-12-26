import sqlalchemy as sa
from alembic import op

revision = "0023_cube_snapshot"
down_revision = "0022_debug_cache_single_copy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "cube_snapshot_publication",
        sa.Column("source_id", sa.String(128), primary_key=True),
        sa.Column("version_id", sa.String(32), primary_key=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("cube_snapshot_publication")
