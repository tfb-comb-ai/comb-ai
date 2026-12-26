from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0135_tenant_code_store"
down_revision: str | None = "0134_upstream_provider"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "tenant_code_store",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("url", sa.String(500), nullable=False, server_default=""),
        sa.Column("secret_enc", sa.Text(), nullable=False, server_default=""),
        sa.Column("previous_url", sa.String(500)),
        sa.Column("previous_secret_enc", sa.Text(), nullable=False, server_default=""),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("tenant_code_store")
