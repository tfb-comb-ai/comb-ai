import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0234_doubao_result"
down_revision = "0233_notice"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "doubao_result",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("request", JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_doubao_result_user_id", "doubao_result", ["user_id"])
    op.add_column("oauth_grant", sa.Column("external_subject", sa.String(128), nullable=True))
    op.create_index("ix_oauth_grant_external_subject", "oauth_grant", ["external_subject"])


def downgrade() -> None:
    op.drop_index("ix_oauth_grant_external_subject", table_name="oauth_grant")
    op.drop_column("oauth_grant", "external_subject")
    op.drop_table("doubao_result")
