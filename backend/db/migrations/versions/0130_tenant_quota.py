from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0130_tenant_quota"
down_revision: str | None = "0129_tenant_key"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "tenant_quota",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("max_repo_files", sa.Integer()),
        sa.Column("max_repo_bytes", sa.BigInteger()),
        sa.Column("max_open_changes", sa.Integer()),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("tenant_quota")
