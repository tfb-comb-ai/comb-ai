import sqlalchemy as sa
from alembic import op

revision = "0103_system_branding"
down_revision = "0102_personal_collaboration"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_branding",
        sa.Column("id", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column("logo", sa.String(length=16), server_default="comb", nullable=False),
        sa.Column("custom_image", sa.LargeBinary(), nullable=True),
        sa.Column("custom_content_type", sa.String(length=32), nullable=True),
        sa.Column("custom_version", sa.String(length=16), nullable=True),
        sa.Column("updated_by", sa.String(length=64), server_default="", nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("id = 1", name="ck_system_branding_singleton"),
        sa.CheckConstraint(
            "logo IN ('comb', 'seal', 'valuation', 'custom')", name="ck_system_branding_logo"
        ),
        sa.CheckConstraint(
            "logo <> 'custom' OR custom_image IS NOT NULL", name="ck_system_branding_custom_image"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute("INSERT INTO system_branding (id, logo, updated_by) VALUES (1, 'comb', '')")


def downgrade() -> None:
    op.drop_table("system_branding")
