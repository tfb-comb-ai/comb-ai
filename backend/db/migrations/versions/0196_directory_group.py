import sqlalchemy as sa
from alembic import op

revision = "0196_directory_group"
down_revision = "0195_data_access_group"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "directory_group",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("provider_id", sa.String(64), nullable=False),
        sa.Column("external_id", sa.String(128), nullable=False),
        sa.Column("name", sa.String(256), nullable=False, server_default=""),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("members_synced_at", sa.DateTime(timezone=True)),
        sa.UniqueConstraint("tenant_id", "provider_id", "external_id", name="uq_directory_group"),
    )
    op.create_table(
        "directory_group_member",
        sa.Column(
            "group_id",
            sa.String(36),
            sa.ForeignKey("directory_group.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("member_id", sa.String(128), primary_key=True),
    )
    op.create_index("ix_directory_group_member", "directory_group_member", ["member_id"])
    op.add_column(
        "workspace_group",
        sa.Column(
            "directory_group_id",
            sa.String(36),
            sa.ForeignKey("directory_group.id", ondelete="SET NULL"),
        ),
    )
    for table in ("workspace_group_member", "workspace_member"):
        op.add_column(
            table, sa.Column("source", sa.String(16), nullable=False, server_default="manual")
        )


def downgrade() -> None:
    for table in ("workspace_group_member", "workspace_member"):
        op.drop_column(table, "source")
    op.drop_column("workspace_group", "directory_group_id")
    op.drop_index("ix_directory_group_member", table_name="directory_group_member")
    op.drop_table("directory_group_member")
    op.drop_table("directory_group")
