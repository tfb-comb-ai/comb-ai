from alembic import op

revision = "0177_license_code_column"
down_revision = "0176_system_license"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("system_license", "token", new_column_name="license_code")


def downgrade() -> None:
    op.alter_column("system_license", "license_code", new_column_name="token")
