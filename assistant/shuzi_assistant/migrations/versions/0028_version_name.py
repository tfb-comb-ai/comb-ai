from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0028_version_name"
down_revision: str | None = "0027_office_notify"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"


def upgrade() -> None:
    op.add_column(
        "artifact_version", sa.Column("name", sa.String(80), nullable=True), schema=SCHEMA
    )
    op.add_column(
        "artifact_version",
        sa.Column("remark", sa.String(200), nullable=False, server_default=""),
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.drop_column("artifact_version", "remark", schema=SCHEMA)
    op.drop_column("artifact_version", "name", schema=SCHEMA)
