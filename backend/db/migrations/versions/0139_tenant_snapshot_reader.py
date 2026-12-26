from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0139_tenant_snapshot_reader"
down_revision: str | None = "0138_merge_ai_and_environment"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "tenant_snapshot_reader",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("role", sa.String(63), nullable=False, unique=True),
        sa.Column("data_source", sa.String(64), nullable=False, unique=True),
        sa.Column("password_enc", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )


def downgrade() -> None:
    op.drop_table("tenant_snapshot_reader")
