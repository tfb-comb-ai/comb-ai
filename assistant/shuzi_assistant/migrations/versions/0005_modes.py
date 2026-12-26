from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0005_modes"
down_revision: str | None = "0004_config"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def _at(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), nullable=False)


def upgrade() -> None:
    op.add_column("message", sa.Column("mode", sa.String(40)), schema=S)
    op.create_table(
        "mode",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("key", sa.String(40), primary_key=True),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("description", sa.String(200), nullable=False, server_default=""),
        sa.Column("prompt", sa.Text(), nullable=False, server_default=""),
        sa.Column("tools", JSONB()),
        sa.Column("default_model", sa.String(32)),
        sa.Column("examples", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("builtin", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("updated_by", sa.String(64), nullable=False),
        _at("updated_at"),
        schema=S,
    )
    op.create_table(
        "model_setting",
        sa.Column("tenant_id", sa.String(64), primary_key=True),
        sa.Column("model_id", sa.String(32), primary_key=True),
        sa.Column("instructions", sa.Text(), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        _at("updated_at"),
        schema=S,
    )


def downgrade() -> None:
    op.drop_table("model_setting", schema=S)
    op.drop_table("mode", schema=S)
    op.drop_column("message", "mode", schema=S)
