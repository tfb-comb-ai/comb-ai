from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0022_office"
down_revision: str | None = "0021_artifact_version_edit"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "assistant"
CHECK = "ck_artifact_kind"
BEFORE = ("report", "html", "svg", "mermaid")


def _kinds(*names: str) -> str:
    return "kind IN (" + ", ".join(f"'{n}'" for n in names) + ")"


def upgrade() -> None:
    op.drop_constraint(CHECK, "artifact", schema=SCHEMA)
    op.create_check_constraint(CHECK, "artifact", _kinds(*BEFORE, "office"), schema=SCHEMA)
    op.create_table(
        "office_blob",
        sa.Column(
            "artifact_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.artifact.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("sha256", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False),
        sa.Column(
            "session_id",
            sa.Uuid(),
            sa.ForeignKey(f"{SCHEMA}.session.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        schema=SCHEMA,
    )
    op.create_index("ix_office_blob_session", "office_blob", ["session_id"], schema=SCHEMA)


def downgrade() -> None:
    op.drop_index("ix_office_blob_session", table_name="office_blob", schema=SCHEMA)
    op.drop_table("office_blob", schema=SCHEMA)
    op.execute(f"DELETE FROM {SCHEMA}.artifact WHERE kind = 'office'")
    op.drop_constraint(CHECK, "artifact", schema=SCHEMA)
    op.create_check_constraint(CHECK, "artifact", _kinds(*BEFORE), schema=SCHEMA)
