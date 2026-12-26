from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0026_office_presence"
down_revision: str | None = "0025_artifact_saved_to"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.create_table(
        "office_presence",
        sa.Column(
            "artifact_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.artifact.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("client_id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False),
        sa.Column("display_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("kind", sa.String(16), nullable=False, server_default="user"),
        sa.Column("position", postgresql.JSONB(), nullable=True),
        sa.Column("seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("kind IN ('user', 'assistant')", name="ck_office_presence_kind"),
        schema=SCHEMA,
    )
    op.add_column(
        "artifact_version", sa.Column("actor_name", sa.String(200), nullable=True), schema=SCHEMA
    )
    op.add_column(
        "artifact_version", sa.Column("present", postgresql.JSONB(), nullable=True), schema=SCHEMA
    )
    op.add_column("session", sa.Column("origin", sa.String(16), nullable=True), schema=SCHEMA)


def downgrade() -> None:
    op.drop_column("session", "origin", schema=SCHEMA)
    op.drop_column("artifact_version", "present", schema=SCHEMA)
    op.drop_column("artifact_version", "actor_name", schema=SCHEMA)
    op.drop_table("office_presence", schema=SCHEMA)
