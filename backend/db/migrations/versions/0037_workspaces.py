import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0037_workspaces"
down_revision = "0036_data_connection_kind_doris"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "workspace",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False),
        sa.Column("archived", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("kind IN ('personal', 'team')", name="ck_workspace_kind"),
    )
    op.create_index("ix_workspace_tenant_owner", "workspace", ["tenant_id", "owner_id"])
    op.create_index(
        "uq_workspace_personal",
        "workspace",
        ["tenant_id", "owner_id"],
        unique=True,
        postgresql_where=sa.text("kind = 'personal'"),
    )
    op.create_table(
        "workspace_person",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("display_name", sa.String(200), nullable=False),
    )
    op.create_table(
        "workspace_member",
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("actions", postgresql.JSONB(), nullable=False),
    )
    op.create_index("ix_workspace_member_user", "workspace_member", ["user_id", "space_id"])
    op.create_table(
        "workspace_domain",
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(200), nullable=False),
        sa.UniqueConstraint("space_id", "name", name="uq_workspace_domain_name"),
    )


def downgrade() -> None:
    op.drop_table("workspace_domain")
    op.drop_table("workspace_member")
    op.drop_table("workspace_person")
    op.drop_table("workspace")
