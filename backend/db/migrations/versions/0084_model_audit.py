import sqlalchemy as sa
from alembic import op

revision = "0084_model_audit"
down_revision = "0083_debug_cache_frame"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("semantic_model", sa.Column("created_by", sa.String(64), nullable=True))
    op.add_column("semantic_model", sa.Column("updated_by", sa.String(64), nullable=True))
    op.add_column(
        "semantic_model", sa.Column("created_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("semantic_model", "created_at")
    op.drop_column("semantic_model", "updated_by")
    op.drop_column("semantic_model", "created_by")
