import sqlalchemy as sa
from alembic import op

revision = "0145_code_presence"
down_revision = "0144_code_change_origin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "code_presence",
        sa.Column(
            "repo_id",
            sa.String(36),
            sa.ForeignKey("code_repo.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("resource_kind", sa.String(16), primary_key=True),
        sa.Column("resource_code", sa.String(128), primary_key=True),
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "last_seen_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_code_presence_resource",
        "code_presence",
        ["repo_id", "resource_kind", "resource_code", "last_seen_at"],
    )


def downgrade() -> None:
    op.drop_index("ix_code_presence_resource", table_name="code_presence")
    op.drop_table("code_presence")
