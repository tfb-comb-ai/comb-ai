from alembic import op

revision = "0096_additional_locales"
down_revision = "0095_export_localizations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_app_user_locale", "app_user", type_="check")
    op.create_check_constraint(
        "ck_app_user_locale",
        "app_user",
        "locale IS NULL OR locale IN ('zh-CN','en','ja','ko','fr','de','es','pt-BR')",
    )


def downgrade() -> None:

    op.execute("UPDATE app_user SET locale = NULL WHERE locale NOT IN ('zh-CN','en')")
    op.drop_constraint("ck_app_user_locale", "app_user", type_="check")
    op.create_check_constraint(
        "ck_app_user_locale", "app_user", "locale IS NULL OR locale IN ('zh-CN','en')"
    )
