from collections.abc import Sequence

from alembic import op

revision: str = "0018_artifact_version_props"
down_revision: str | None = "0017_artifact_origin"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"
CHECK = "ck_artifact_version_source"


def _sources(*names: str) -> str:
    return "source IN (" + ", ".join(f"'{n}'" for n in names) + ")"


def upgrade() -> None:
    op.drop_constraint(CHECK, "artifact_version", schema=SCHEMA)
    op.create_check_constraint(
        CHECK,
        "artifact_version",
        _sources("assistant", "style", "rollback", "import", "props"),
        schema=SCHEMA,
    )


def downgrade() -> None:
    op.execute(f"UPDATE {SCHEMA}.artifact_version SET source = 'assistant' WHERE source = 'props'")
    op.drop_constraint(CHECK, "artifact_version", schema=SCHEMA)
    op.create_check_constraint(
        CHECK,
        "artifact_version",
        _sources("assistant", "style", "rollback", "import"),
        schema=SCHEMA,
    )
