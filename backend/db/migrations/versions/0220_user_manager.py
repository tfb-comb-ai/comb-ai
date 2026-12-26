import sqlalchemy as sa
from alembic import op

revision = "0220_user_manager"
down_revision = "0219_space_provision"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "app_user",
        sa.Column(
            "manager_id",
            sa.String(36),
            sa.ForeignKey("app_user.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.add_column("app_user", sa.Column("manager_external_id", sa.String(128), nullable=True))
    op.add_column(
        "app_user",
        sa.Column("manager_manual", sa.Boolean, nullable=False, server_default=sa.false()),
    )
    op.create_index("ix_app_user_manager_id", "app_user", ["manager_id"])


def downgrade() -> None:
    op.drop_index("ix_app_user_manager_id", table_name="app_user")
    op.drop_column("app_user", "manager_manual")
    op.drop_column("app_user", "manager_external_id")
    op.drop_column("app_user", "manager_id")
