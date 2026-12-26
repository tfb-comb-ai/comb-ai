import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0073_outbound_policy"
down_revision = "0072_remove_legacy_semantics"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_outbound_policy",
        sa.Column("id", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column(
            "site_rules",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "ip_rules",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("updated_by", sa.String(length=64), server_default="", nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("id = 1", name="ck_system_outbound_policy_singleton"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute(
        "INSERT INTO system_outbound_policy (id, site_rules, ip_rules, updated_by) "
        "VALUES (1, '[]'::jsonb, '[]'::jsonb, '')"
    )


def downgrade() -> None:
    op.drop_table("system_outbound_policy")
