import sqlalchemy as sa
from alembic import op

revision = "0074_system_timezone"
down_revision = "0073_outbound_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "system_timezone",
        sa.Column("id", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column("timezone", sa.String(length=64), server_default="Asia/Shanghai", nullable=False),
        sa.Column("updated_by", sa.String(length=64), server_default="", nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("id = 1", name="ck_system_timezone_singleton"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute(
        "INSERT INTO system_timezone (id, timezone, updated_by) VALUES (1, 'Asia/Shanghai', '')"
    )


def downgrade() -> None:
    op.drop_table("system_timezone")
