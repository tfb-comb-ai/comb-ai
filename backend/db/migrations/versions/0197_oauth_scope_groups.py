import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0197_oauth_scope_groups"
down_revision = "0196_directory_group"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("oauth_client", sa.Column("max_scopes", postgresql.JSONB(), nullable=True))
    op.add_column(
        "oauth_consent",
        sa.Column(
            "declined", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
    )


def downgrade() -> None:
    op.drop_column("oauth_consent", "declined")
    op.drop_column("oauth_client", "max_scopes")
