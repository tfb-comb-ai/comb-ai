from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0148_scope_all_existing"
down_revision = "0147_connection_scope_all"
branch_labels = None
depends_on = None

FORWARD = sa.text(
    "UPDATE space_connection SET all_tables = true, excluded = '[]'::jsonb, preview_all = true "
    "WHERE all_tables = false"
)
BACKWARD = sa.text(
    "UPDATE space_connection SET all_tables = false, excluded = '[]'::jsonb, preview_all = false "
    "WHERE all_tables = true AND jsonb_array_length(tables) > 0"
)


def convert(execute: Callable[..., Any], *, forward: bool = True) -> None:

    execute(FORWARD if forward else BACKWARD)


def upgrade() -> None:
    convert(op.execute)


def downgrade() -> None:
    convert(op.execute, forward=False)
