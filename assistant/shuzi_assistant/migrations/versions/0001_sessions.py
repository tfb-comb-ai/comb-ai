from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

from shuzi_assistant.search_index import ensure_search_indexes

revision: str = "0001_sessions"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def upgrade() -> None:
    op.create_table(
        "session",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column("title_source", sa.String(8), nullable=False, server_default="auto"),
        sa.Column("space_id", sa.String(64)),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
        sa.Column("summary", sa.Text()),
        sa.Column("head_message_id", sa.Uuid()),
        sa.Column("busy_until", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_message_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("title_source IN ('auto', 'user')", name="ck_session_title_source"),
        schema=S,
    )
    op.create_index(
        "ix_session_owner_recent",
        "session",
        ["tenant_id", "user_id", "last_message_at"],
        schema=S,
    )
    op.create_table(
        "message",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.session.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("parent_id", sa.Uuid(), sa.ForeignKey(f"{S}.message.id", ondelete="SET NULL")),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("parts", JSONB(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="complete"),
        sa.Column("search_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("llm_model", sa.String(200)),
        sa.Column("usage", JSONB()),
        sa.Column("prompt_version", sa.String(64)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('complete', 'interrupted', 'error')", name="ck_message_status"
        ),
        schema=S,
    )
    op.create_index("ix_message_session", "message", ["session_id", "created_at"], schema=S)
    op.create_table(
        "query_run",
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.session.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("query_id", sa.String(200), primary_key=True),
        sa.Column("message_id", sa.Uuid()),
        sa.Column("request", JSONB(), nullable=False),
        sa.Column("columns", JSONB(), nullable=False),
        sa.Column("row_count", sa.Integer(), nullable=False),
        sa.Column("truncated", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("llm_text", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "executed_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        schema=S,
    )
    ensure_search_indexes(op.get_bind())


def downgrade() -> None:
    op.drop_table("query_run", schema=S)
    op.drop_table("message", schema=S)
    op.drop_table("session", schema=S)
