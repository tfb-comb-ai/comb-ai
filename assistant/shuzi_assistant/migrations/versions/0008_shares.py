from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0008_shares"
down_revision: str | None = "0007_feedback_evals"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def upgrade() -> None:
    op.create_table(
        "share",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("author_id", sa.String(64), nullable=False),
        sa.Column("author_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("title", sa.String(200), nullable=False, server_default=""),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.session.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("space_id", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("head_message_id", sa.Uuid()),
        sa.Column("artifact_id", sa.Uuid()),
        sa.Column("artifact_version", sa.Integer()),
        sa.Column("model_ids", postgresql.JSONB(), nullable=False, server_default="[]"),
        sa.Column("author_scopes", postgresql.JSONB(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("open_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_opened_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("kind IN ('conversation', 'artifact')", name="ck_share_kind"),
        schema=S,
    )
    op.create_index("ix_share_session", "share", ["session_id", "created_at"], schema=S)


def downgrade() -> None:
    op.drop_index("ix_share_session", table_name="share", schema=S)
    op.drop_table("share", schema=S)
