import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0180_identity_keys"
down_revision = "0179_workspace_demo_flag"
branch_labels = None
depends_on = None

EMPTY = sa.text("'{}'::jsonb")


def upgrade() -> None:
    op.create_table(
        "identity_key",
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("id", sa.String(32), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("is_default", sa.Boolean, nullable=False, server_default=sa.text("false")),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.PrimaryKeyConstraint("tenant_id", "id"),
    )

    op.create_index(
        "uq_identity_key_default",
        "identity_key",
        ["tenant_id"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )

    op.add_column(
        "oidc_provider", sa.Column("key_map", JSONB(), nullable=False, server_default=EMPTY)
    )
    op.add_column("user_identity", sa.Column("keys", JSONB(), nullable=False, server_default=EMPTY))
    op.add_column(
        "app_user", sa.Column("manual_keys", JSONB(), nullable=False, server_default=EMPTY)
    )

    op.drop_constraint("ck_row_policy_match", "row_policy", type_="check")
    op.alter_column(
        "row_policy",
        "user_match",
        existing_type=sa.String(8),
        type_=sa.String(64),
        existing_nullable=False,
        existing_server_default="code",
    )


def downgrade() -> None:

    in_use = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT count(*) FROM row_policy WHERE user_match NOT IN ('code','email','name')"
            )
        )
        .scalar_one()
    )
    if in_use:
        raise RuntimeError(
            f"有 {in_use} 条行权限规则在用自定义权限键，回退会改变谁能看到哪些行；"
            "请先把这些规则改成 code / email / name 再回退"
        )
    op.alter_column(
        "row_policy",
        "user_match",
        existing_type=sa.String(64),
        type_=sa.String(8),
        existing_nullable=False,
        existing_server_default="code",
    )
    op.create_check_constraint(
        "ck_row_policy_match", "row_policy", "user_match IN ('code','email','name')"
    )

    op.drop_column("app_user", "manual_keys")
    op.drop_column("user_identity", "keys")
    op.drop_column("oidc_provider", "key_map")
    op.drop_index("uq_identity_key_default", table_name="identity_key")
    op.drop_table("identity_key")
