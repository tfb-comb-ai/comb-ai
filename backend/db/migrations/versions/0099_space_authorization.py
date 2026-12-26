import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import SchemaItem

revision = "0099_space_authorization"
down_revision = "0098_merge_collection_snapshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for kind in ("role", "group"):
        columns: list[SchemaItem] = [
            sa.Column(
                "space_id",
                sa.String(36),
                sa.ForeignKey("workspace.id", ondelete="CASCADE"),
                primary_key=True,
            ),
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("name", sa.String(200), nullable=False),
            sa.Column("description", sa.String(2000), nullable=False, server_default=""),
            sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
            sa.UniqueConstraint("space_id", "name", name=f"uq_workspace_{kind}_name"),
        ]
        if kind == "role":
            columns.append(
                sa.Column(
                    "actions",
                    postgresql.JSONB(),
                    nullable=False,
                    server_default=sa.text("'[]'::jsonb"),
                )
            )
        op.create_table(f"workspace_{kind}", *columns)
    op.create_table(
        "workspace_member_role",
        sa.Column("space_id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.Column("role_id", sa.String(36), primary_key=True),
        sa.ForeignKeyConstraint(
            ["space_id", "user_id"],
            ["workspace_member.space_id", "workspace_member.user_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["space_id", "role_id"],
            ["workspace_role.space_id", "workspace_role.id"],
            ondelete="CASCADE",
        ),
    )
    op.create_table(
        "workspace_group_role",
        sa.Column("space_id", sa.String(36), primary_key=True),
        sa.Column("group_id", sa.String(36), primary_key=True),
        sa.Column("role_id", sa.String(36), primary_key=True),
        sa.ForeignKeyConstraint(
            ["space_id", "group_id"],
            ["workspace_group.space_id", "workspace_group.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["space_id", "role_id"],
            ["workspace_role.space_id", "workspace_role.id"],
            ondelete="CASCADE",
        ),
    )
    op.create_table(
        "workspace_group_member",
        sa.Column("space_id", sa.String(36), primary_key=True),
        sa.Column("group_id", sa.String(36), primary_key=True),
        sa.Column("user_id", sa.String(64), primary_key=True),
        sa.ForeignKeyConstraint(
            ["space_id", "group_id"],
            ["workspace_group.space_id", "workspace_group.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["space_id", "user_id"],
            ["workspace_member.space_id", "workspace_member.user_id"],
            ondelete="CASCADE",
        ),
    )
    op.create_index(
        "ix_workspace_group_member_user", "workspace_group_member", ["space_id", "user_id"]
    )
    op.create_table(
        "workspace_resource_policy",
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(24), primary_key=True),
        sa.Column("resource_id", sa.String(128), primary_key=True),
        sa.Column("inherit", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
    )
    op.create_table(
        "workspace_resource_grant",
        sa.Column("space_id", sa.String(36), primary_key=True),
        sa.Column("kind", sa.String(24), primary_key=True),
        sa.Column("resource_id", sa.String(128), primary_key=True),
        sa.Column("subject_type", sa.String(16), primary_key=True),
        sa.Column("subject_id", sa.String(64), primary_key=True),
        sa.Column(
            "actions", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.ForeignKeyConstraint(
            ["space_id", "kind", "resource_id"],
            [
                "workspace_resource_policy.space_id",
                "workspace_resource_policy.kind",
                "workspace_resource_policy.resource_id",
            ],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint("subject_type IN ('user','group')", name="ck_workspace_grant_subject"),
    )
    op.create_index(
        "ix_workspace_resource_grant_subject",
        "workspace_resource_grant",
        ["space_id", "subject_type", "subject_id"],
    )


def downgrade() -> None:
    for table in (
        "workspace_resource_grant",
        "workspace_resource_policy",
        "workspace_group_member",
        "workspace_group_role",
        "workspace_member_role",
        "workspace_group",
        "workspace_role",
    ):
        op.drop_table(table)
