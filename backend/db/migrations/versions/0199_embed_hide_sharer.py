import sqlalchemy as sa
from alembic import op

revision = "0199_embed_hide_sharer"
down_revision = "0198_user_token_scopes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "report_embed_share",
        sa.Column("hide_sharer", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.execute("UPDATE report_embed_share SET hide_sharer = TRUE WHERE mode = 'sharer'")


def downgrade() -> None:
    op.drop_column("report_embed_share", "hide_sharer")
