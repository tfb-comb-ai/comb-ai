import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0158_code_stash"
down_revision = "0157_report_model_idx"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "code_stash",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("code", sa.String(128), nullable=False),
        sa.Column("definition", JSONB(), nullable=False),
        sa.Column("base", JSONB(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(
        "uq_code_stash_owner", "code_stash", ["repo_id", "user_id", "kind", "code"], unique=True
    )


def downgrade() -> None:
    op.drop_index("uq_code_stash_owner", table_name="code_stash")
    op.drop_table("code_stash")
