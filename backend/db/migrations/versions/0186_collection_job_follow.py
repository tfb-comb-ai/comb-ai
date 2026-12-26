import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0186_collection_job_follow"
down_revision = "0185_error_log_dedupe"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("collection_job", sa.Column("follow", JSONB()))
    op.create_index(
        "ix_collection_job_following",
        "collection_job",
        ["collection_id"],
        postgresql_where=sa.text("status = 'running' AND follow IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_collection_job_following", "collection_job")
    op.drop_column("collection_job", "follow")
