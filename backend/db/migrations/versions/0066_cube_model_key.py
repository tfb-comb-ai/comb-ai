import sqlalchemy as sa
from alembic import op

revision = "0066_cube_model_key"
down_revision = "0065_cube_snapshot_tables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("cube_model_artifact", sa.Column("model_key", sa.String(64), nullable=True))
    op.execute("UPDATE cube_model_artifact SET model_key = id")
    op.alter_column("cube_model_artifact", "model_key", nullable=False)
    op.create_index("ix_cube_model_artifact_model_key", "cube_model_artifact", ["model_key"])


def downgrade() -> None:
    op.drop_index("ix_cube_model_artifact_model_key", table_name="cube_model_artifact")
    op.drop_column("cube_model_artifact", "model_key")
