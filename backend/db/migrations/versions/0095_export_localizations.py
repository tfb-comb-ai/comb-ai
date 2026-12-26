import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0095_export_localizations"
down_revision = "0094_localizations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("export_job", sa.Column("locale", sa.String(16), nullable=True))
    op.add_column(
        "export_job",
        sa.Column(
            "headers", postgresql.JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
    )


def downgrade() -> None:
    op.drop_column("export_job", "headers")
    op.drop_column("export_job", "locale")
