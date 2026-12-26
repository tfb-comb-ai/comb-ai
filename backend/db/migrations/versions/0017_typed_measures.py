from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0017_typed_measures"
down_revision: str | None = "0016_landing_job"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


_COLUMN = r"(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z0-9_]+)"
_SINGLE_AGG = r"^(sum|avg|min|max)\s*\(\s*" + _COLUMN + r"\s*\)$"

_CONVERT = f"""
UPDATE metric SET
    kind = lower(substring(btrim(formula) from '^([A-Za-z_]+)\\s*\\(')),
    column_name = btrim(
        substring(btrim(formula) from '^[A-Za-z_]+\\s*\\(\\s*{_COLUMN}\\s*\\)$')
    ),
    formula = ''
WHERE btrim(formula) ~* '{_SINGLE_AGG}'
"""

_CONVERT_COUNT = """
UPDATE metric SET kind = 'count', column_name = '', formula = ''
WHERE btrim(formula) ~* '^count\\s*\\(\\s*\\*\\s*\\)$'
"""

_CONVERT_DISTINCT = f"""
UPDATE metric SET
    kind = 'count_distinct',
    column_name = btrim(
        substring(btrim(formula) from '^count\\s*\\(\\s*distinct\\s+{_COLUMN}\\s*\\)$')
    ),
    formula = ''
WHERE btrim(formula) ~* '^count\\s*\\(\\s*distinct\\s+{_COLUMN}\\s*\\)$'
"""


def upgrade() -> None:
    op.add_column(
        "metric",
        sa.Column("kind", sa.String(length=20), nullable=False, server_default=sa.text("'number'")),
    )
    op.add_column(
        "metric",
        sa.Column("column_name", sa.String(length=128), nullable=False, server_default=""),
    )
    op.add_column(
        "metric",
        sa.Column(
            "filters",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.execute(_CONVERT)
    op.execute(_CONVERT_COUNT)
    op.execute(_CONVERT_DISTINCT)

    op.alter_column("metric", "formula", server_default="")


def downgrade() -> None:

    conn = op.get_bind()
    blocked = (
        conn.execute(sa.text("SELECT id FROM metric WHERE jsonb_array_length(filters) > 0"))
        .scalars()
        .all()
    )
    if blocked:
        raise RuntimeError(
            "这些指标带筛选条件，旧模型表达不了，降级会静默改掉它们的口径："
            + "、".join(blocked)
            + "。先去指标页把条件去掉再降级。"
        )

    op.execute(
        """
        UPDATE metric SET formula = upper(kind) || '(' || column_name || ')'
        WHERE kind IN ('sum','avg','min','max') AND column_name <> ''
        """
    )
    op.execute(
        """
        UPDATE metric SET formula = 'COUNT(DISTINCT ' || column_name || ')'
        WHERE kind = 'count_distinct' AND column_name <> ''
        """
    )
    op.execute("UPDATE metric SET formula = 'COUNT(*)' WHERE kind = 'count'")
    op.drop_column("metric", "filters")
    op.drop_column("metric", "column_name")
    op.drop_column("metric", "kind")
