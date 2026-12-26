from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015_attachments"
down_revision: str | None = "0014_error_log"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "attachment",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey("assistant.session.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("media_type", sa.String(200), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("source", sa.String(16), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("text", sa.Text()),
        sa.Column("thumbnail", sa.Text()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('image', 'document', 'binary')", name="ck_attachment_kind"),
        sa.CheckConstraint("source IN ('upload', 'generated')", name="ck_attachment_source"),
        schema="assistant",
    )
    op.create_index(
        "ix_attachment_session", "attachment", ["session_id", "created_at"], schema="assistant"
    )


def downgrade() -> None:
    op.drop_index("ix_attachment_session", table_name="attachment", schema="assistant")
    op.drop_table("attachment", schema="assistant")
