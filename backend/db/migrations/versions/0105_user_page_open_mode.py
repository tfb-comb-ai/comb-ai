import sqlalchemy as sa
from alembic import op

revision = "0105_user_page_open_mode"
down_revision = "0104_brand_logo_shuzi"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "app_user",
        sa.Column("page_open_mode", sa.String(16), nullable=False, server_default="app_tabs"),
    )
    op.create_check_constraint(
        "ck_app_user_page_open_mode",
        "app_user",
        "page_open_mode IN ('app_tabs','browser_tabs')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_app_user_page_open_mode", "app_user", type_="check")
    op.drop_column("app_user", "page_open_mode")
