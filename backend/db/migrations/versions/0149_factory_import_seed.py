import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0149_factory_import_seed"
down_revision = "0148_scope_all_existing"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "factory_import_seed",
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(16), primary_key=True),
        sa.Column("code", sa.String(128), primary_key=True),
        sa.Column("table_id", sa.String(128), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("columns", JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("rows", sa.BigInteger, nullable=False, server_default="0"),
        sa.Column("file", sa.LargeBinary, nullable=False),
        sa.Column("job_id", sa.String(36)),
        sa.Column("created_by", sa.String(64), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_table("factory_import_seed")
