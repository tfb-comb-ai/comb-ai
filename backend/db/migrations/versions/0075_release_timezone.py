import sqlalchemy as sa
from alembic import op

revision = "0075_release_timezone"
down_revision = "0074_system_timezone"
branch_labels = None
depends_on = None


def upgrade() -> None:

    op.add_column(
        "semantic_model_release", sa.Column("timezone", sa.String(length=64), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("semantic_model_release", "timezone")
