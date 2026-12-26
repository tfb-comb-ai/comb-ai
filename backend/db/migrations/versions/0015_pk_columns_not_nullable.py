from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0015_pk_columns_not_nullable"
down_revision: str | None = "0014_flow_land_dataset_id"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FIX = """
UPDATE dataset AS d
SET columns = (
    SELECT jsonb_agg(
        CASE
            WHEN col->>'column' IN (SELECT jsonb_array_elements_text(d.primary_key))
            THEN jsonb_set(col, '{nullable}', 'false'::jsonb)
            ELSE col
        END
        ORDER BY ord
    )
    FROM jsonb_array_elements(d.columns) WITH ORDINALITY AS t(col, ord)
)
WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements(d.columns) AS c(col)
    WHERE col->>'column' IN (SELECT jsonb_array_elements_text(d.primary_key))
      AND COALESCE((col->>'nullable')::boolean, true)
)
"""


def upgrade() -> None:
    op.execute(_FIX)


def downgrade() -> None: ...
