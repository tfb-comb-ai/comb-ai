import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0164_code_copy"
down_revision = "0163_perf_record_attr_len"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "factory_import_seed",
        sa.Column("copy_from", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.create_table(
        "code_copy",
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(16), primary_key=True),
        sa.Column("code", sa.String(128), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("source_code", sa.String(128), nullable=False),
        sa.Column("source_commit", sa.String(64), nullable=False),
        sa.Column("apply_id", sa.String(36), nullable=False),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_table("code_copy")
    op.drop_column("factory_import_seed", "copy_from")
