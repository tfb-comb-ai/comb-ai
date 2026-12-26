from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021_artifact_version_edit"
down_revision: str | None = "0020_page_template"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"
CHECK = "ck_artifact_version_source"
BEFORE = ("assistant", "style", "rollback", "import", "props")


def _sources(*names: str) -> str:
    return "source IN (" + ", ".join(f"'{n}'" for n in names) + ")"


def upgrade() -> None:
    op.add_column(
        "artifact_version", sa.Column("edit_id", sa.String(64), nullable=True), schema=SCHEMA
    )
    op.drop_constraint(CHECK, "artifact_version", schema=SCHEMA)
    op.create_check_constraint(CHECK, "artifact_version", _sources(*BEFORE, "edit"), schema=SCHEMA)


def downgrade() -> None:
    op.execute(f"UPDATE {SCHEMA}.artifact_version SET source = 'assistant' WHERE source = 'edit'")
    op.drop_constraint(CHECK, "artifact_version", schema=SCHEMA)
    op.create_check_constraint(CHECK, "artifact_version", _sources(*BEFORE), schema=SCHEMA)
    op.drop_column("artifact_version", "edit_id", schema=SCHEMA)
