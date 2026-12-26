from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0134_upstream_provider"
down_revision: str | None = "0133_change_preview_build"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "code_remote",
        sa.Column("provider", sa.String(16), nullable=False, server_default="gitlab"),
    )
    op.add_column("code_remote", sa.Column("api_url", sa.String(500)))
    op.create_check_constraint(
        "ck_code_remote_provider", "code_remote", "provider IN ('gitlab', 'github', 'gitee')"
    )


def downgrade() -> None:
    op.drop_constraint("ck_code_remote_provider", "code_remote", type_="check")
    op.drop_column("code_remote", "api_url")
    op.drop_column("code_remote", "provider")
