import sqlalchemy as sa
from alembic import op

revision = "0100_folder_authorization"
down_revision = "0099_space_authorization"
branch_labels = None
depends_on = None

TABLE = "workspace_resource_grant"
OLD_KEY = ["space_id", "kind", "resource_id", "subject_type", "subject_id"]


def upgrade() -> None:
    op.add_column(TABLE, sa.Column("effect", sa.String(8), nullable=False, server_default="allow"))
    op.add_column(
        TABLE,
        sa.Column("apply_to", sa.String(24), nullable=False, server_default="self_and_descendants"),
    )
    op.drop_constraint(f"{TABLE}_pkey", TABLE, type_="primary")
    op.create_primary_key(f"{TABLE}_pkey", TABLE, [*OLD_KEY, "effect", "apply_to"])
    op.create_check_constraint("ck_workspace_grant_effect", TABLE, "effect IN ('allow','deny')")
    op.create_check_constraint(
        "ck_workspace_grant_scope",
        TABLE,
        "apply_to IN ('self','self_and_descendants','descendants')",
    )
    op.create_check_constraint(
        "ck_workspace_grant_descendants", TABLE, "kind = 'folder' OR apply_to <> 'descendants'"
    )


def downgrade() -> None:

    op.execute("""DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM workspace_resource_grant
                   WHERE effect <> 'allow' OR apply_to <> 'self_and_descendants') THEN
            RAISE EXCEPTION '存在新版授权规则，不能无损降级文件夹权限';
        END IF;
    END $$""")
    for name in (
        "ck_workspace_grant_descendants",
        "ck_workspace_grant_scope",
        "ck_workspace_grant_effect",
    ):
        op.drop_constraint(name, TABLE, type_="check")
    op.drop_constraint(f"{TABLE}_pkey", TABLE, type_="primary")
    op.create_primary_key(f"{TABLE}_pkey", TABLE, OLD_KEY)
    op.drop_column(TABLE, "apply_to")
    op.drop_column(TABLE, "effect")
