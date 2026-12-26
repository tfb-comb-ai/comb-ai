from alembic import op

revision = "0104_brand_logo_shuzi"
down_revision = "0103_system_branding"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("ck_system_branding_logo", "system_branding", type_="check")

    op.execute("UPDATE system_branding SET logo = 'shuzi' WHERE logo = 'valuation'")
    op.create_check_constraint(
        "ck_system_branding_logo", "system_branding", "logo IN ('comb', 'seal', 'shuzi', 'custom')"
    )


def downgrade() -> None:
    op.drop_constraint("ck_system_branding_logo", "system_branding", type_="check")
    op.execute("UPDATE system_branding SET logo = 'valuation' WHERE logo = 'shuzi'")
    op.create_check_constraint(
        "ck_system_branding_logo",
        "system_branding",
        "logo IN ('comb', 'seal', 'valuation', 'custom')",
    )
