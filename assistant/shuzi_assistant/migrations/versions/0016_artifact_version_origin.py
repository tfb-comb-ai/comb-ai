from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016_artifact_version_origin"
down_revision: str | None = "0015_attachments"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE, SCHEMA = "artifact_version", "assistant"


def upgrade() -> None:
    op.add_column(
        TABLE,
        sa.Column("source", sa.String(16), nullable=False, server_default="assistant"),
        schema=SCHEMA,
    )
    op.add_column(TABLE, sa.Column("message_id", sa.Uuid(), nullable=True), schema=SCHEMA)
    op.add_column(
        TABLE, sa.Column("note", sa.String(200), nullable=False, server_default=""), schema=SCHEMA
    )
    op.add_column(
        TABLE,
        sa.Column("marked", sa.Boolean(), nullable=False, server_default=sa.false()),
        schema=SCHEMA,
    )
    op.create_check_constraint(
        "ck_artifact_version_source",
        TABLE,
        "source IN ('assistant', 'style', 'rollback')",
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_constraint("ck_artifact_version_source", TABLE, schema=SCHEMA)
    for column in ("marked", "note", "message_id", "source"):
        op.drop_column(TABLE, column, schema=SCHEMA)
