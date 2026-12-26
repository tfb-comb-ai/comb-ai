from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_connection"
down_revision: str | None = "0005_modes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def upgrade() -> None:
    op.create_table(
        "connection",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("target_url_enc", sa.Text()),
        sa.Column("target_label", sa.Text(), nullable=False, server_default=""),
        sa.Column("state", sa.String(16), nullable=False, server_default="idle"),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("migrated_at", sa.DateTime(timezone=True)),
        sa.Column("last_error", sa.Text()),
        sa.CheckConstraint("id = 1", name="ck_connection_singleton"),
        schema=S,
    )


def downgrade() -> None:
    op.drop_table("connection", schema=S)
