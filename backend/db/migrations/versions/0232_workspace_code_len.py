import sqlalchemy as sa
from alembic import op

revision = "0232_workspace_code_len"
down_revision = "0231_oauth_device_code"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column(
        "workspace",
        "code",
        type_=sa.String(28),
        existing_type=sa.String(12),
        existing_nullable=False,
    )


def downgrade() -> None:
    if not op.get_context().as_sql:
        long = op.get_bind().scalar(
            sa.text("SELECT count(*) FROM workspace WHERE length(code) > 12")
        )
        if long:
            raise RuntimeError(
                f"有 {long} 个空间的编码超过 12 位，不能降级：截短会让表资产编码的前缀对不上"
            )
    op.alter_column(
        "workspace",
        "code",
        type_=sa.String(12),
        existing_type=sa.String(28),
        existing_nullable=False,
    )
