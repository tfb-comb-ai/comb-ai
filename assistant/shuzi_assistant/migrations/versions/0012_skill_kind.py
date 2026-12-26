from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012_skill_kind"
down_revision: str | None = "0011_eval_memory"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "skill",
        sa.Column("kind", sa.String(16), nullable=False, server_default="skill"),
        schema="assistant",
    )
    op.create_check_constraint(
        "ck_skill_kind", "skill", "kind IN ('skill', 'template')", schema="assistant"
    )


def downgrade() -> None:
    op.drop_constraint("ck_skill_kind", "skill", schema="assistant")
    op.drop_column("skill", "kind", schema="assistant")
