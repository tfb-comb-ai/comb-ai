from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0017_artifact_origin"
down_revision: str | None = "0016_artifact_version_origin"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"
CHECK = "ck_artifact_version_source"


def _sources(*names: str) -> str:
    return "source IN (" + ", ".join(f"'{n}'" for n in names) + ")"


def upgrade() -> None:
    op.add_column("artifact", sa.Column("origin", postgresql.JSONB(), nullable=True), schema=SCHEMA)
    op.drop_constraint(CHECK, "artifact_version", schema=SCHEMA)
    op.create_check_constraint(
        CHECK,
        "artifact_version",
        _sources("assistant", "style", "rollback", "import"),
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.execute(f"UPDATE {SCHEMA}.artifact_version SET source = 'assistant' WHERE source = 'import'")
    op.drop_constraint(CHECK, "artifact_version", schema=SCHEMA)
    op.create_check_constraint(
        CHECK, "artifact_version", _sources("assistant", "style", "rollback"), schema=SCHEMA
    )
    op.drop_column("artifact", "origin", schema=SCHEMA)
