from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0088_ai_provider"
down_revision: str | None = "0087_cube_ops"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "system_ai_provider",
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("base_url", sa.String(500), nullable=False),
        sa.Column("model", sa.String(200), nullable=False),
        sa.Column("api_key_enc", sa.String(2000), nullable=False),
        sa.Column("max_steps", sa.Integer(), nullable=False, server_default="6"),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("id = 1", name="ck_system_ai_provider_singleton"),
    )


def downgrade() -> None:
    op.drop_table("system_ai_provider")
