import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0167_dataset_schedule"
down_revision = "0166_code_apply_review"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "dataset_schedule",
        sa.Column("collection_id", sa.String(128), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("cron", sa.String(100), nullable=False),
        sa.Column("tables", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("set_by", sa.String(64), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_table("dataset_schedule")
