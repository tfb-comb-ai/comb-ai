from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_artifacts"
down_revision: str | None = "0001_sessions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

S = "assistant"


def upgrade() -> None:
    op.create_table(
        "artifact",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.session.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("latest_version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('report', 'html', 'svg', 'mermaid')", name="ck_artifact_kind"),
        schema=S,
    )
    op.create_index("ix_artifact_session", "artifact", ["session_id", "updated_at"], schema=S)
    op.create_table(
        "artifact_version",
        sa.Column(
            "artifact_id",
            sa.Uuid(),
            sa.ForeignKey(f"{S}.artifact.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema=S,
    )


def downgrade() -> None:
    op.drop_table("artifact_version", schema=S)
    op.drop_table("artifact", schema=S)
