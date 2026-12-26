import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0198_user_token_scopes"
down_revision = "0197_oauth_scope_groups"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("user_token", sa.Column("scopes", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("user_token", "scopes")
