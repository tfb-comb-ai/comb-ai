from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0019_page_component"
down_revision: str | None = "0018_artifact_version_props"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"
_NOW = sa.text("now()")


def upgrade() -> None:
    op.create_table(
        "page_component",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("scope", sa.String(8), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("code", sa.String(32), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("description", sa.String(300), nullable=False),
        sa.Column("props", JSONB(), nullable=False),
        sa.Column("libs", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("runtime", sa.Text(), nullable=False),
        sa.Column("css", sa.Text(), nullable=False, server_default=""),
        sa.Column("example", sa.Text(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("session_id", sa.Uuid()),
        sa.Column("message_id", sa.Uuid()),
        sa.Column("call_id", sa.String(200)),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=_NOW),
        sa.CheckConstraint("scope IN ('tenant', 'user')", name="ck_page_component_scope"),
        sa.UniqueConstraint(
            "tenant_id", "scope", "owner_id", "code", "version", name="uq_page_component_version"
        ),
        sa.UniqueConstraint("tenant_id", "message_id", "call_id", name="uq_page_component_source"),
        schema=S,
    )


def downgrade() -> None:
    op.drop_table("page_component", schema=S)
