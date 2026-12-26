import sqlalchemy as sa
from alembic import op

revision = "0170_user_directory_source"
down_revision = "0169_resource_switches"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("app_user", sa.Column("source_provider_id", sa.String(64), nullable=True))
    op.add_column("app_user", sa.Column("external_id", sa.String(128), nullable=True))
    op.create_index(
        "uq_app_user_external",
        "app_user",
        ["tenant_id", "source_provider_id", "external_id"],
        unique=True,
        postgresql_where=sa.text("external_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_app_user_external", table_name="app_user")
    op.drop_column("app_user", "external_id")
    op.drop_column("app_user", "source_provider_id")
