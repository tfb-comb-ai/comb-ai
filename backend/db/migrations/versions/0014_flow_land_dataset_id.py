from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0014_flow_land_dataset_id"
down_revision: str | None = "0013_workflow_run_queue"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


_REWRITE = """
UPDATE workflow_version AS wv
SET graph = jsonb_set(
    wv.graph,
    '{nodes}',
    (
        SELECT jsonb_agg(
            CASE
                WHEN node->>'kind' = 'land' AND node->'config' ? '@OLD@'
                THEN jsonb_set(
                    node,
                    '{config}',
                    (node->'config') - '@OLD@'
                        || jsonb_build_object('@NEW@', node->'config'->'@OLD@')
                )
                ELSE node
            END
            ORDER BY ord
        )
        FROM jsonb_array_elements(wv.graph->'nodes') WITH ORDINALITY AS t(node, ord)
    )
)
WHERE EXISTS (
    SELECT 1
    FROM jsonb_array_elements(wv.graph->'nodes') AS n(node)
    WHERE node->>'kind' = 'land' AND node->'config' ? '@OLD@'
)
"""


def _rewrite(old: str, new: str) -> str:
    return _REWRITE.replace("@OLD@", old).replace("@NEW@", new)


def upgrade() -> None:
    op.execute(_rewrite("source_id", "dataset_id"))


def downgrade() -> None:
    op.execute(_rewrite("dataset_id", "source_id"))
