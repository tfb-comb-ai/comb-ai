from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0144_code_change_origin"
down_revision = "0143_space_preset_roles"
branch_labels = None
depends_on = None

BACKFILL = sa.text(
    """
    UPDATE code_change SET origin = 'draft'
    WHERE id IN (
        SELECT DISTINCT ON (c.repo_id, c.created_by) c.id
        FROM code_change c
        WHERE c.status = 'open'
          AND NOT EXISTS (
              SELECT 1 FROM code_change d
              WHERE d.repo_id = c.repo_id AND d.created_by = c.created_by
                AND d.origin = 'draft' AND d.status IN ('open', 'review')
          )
        ORDER BY c.repo_id, c.created_by, c.updated_at DESC, c.created_at DESC
    )
    """
)


def backfill(execute: Callable[..., Any]) -> None:

    execute(BACKFILL)


def upgrade() -> None:
    op.add_column(
        "code_change",
        sa.Column("origin", sa.String(16), nullable=False, server_default="manual"),
    )
    op.create_check_constraint(
        "ck_code_change_origin", "code_change", "origin IN ('manual', 'draft')"
    )
    op.create_index(
        "uq_code_change_open_draft",
        "code_change",
        ["repo_id", "created_by"],
        unique=True,
        postgresql_where=sa.text("origin = 'draft' AND status IN ('open', 'review')"),
    )
    backfill(op.execute)


def downgrade() -> None:
    op.drop_index("uq_code_change_open_draft", table_name="code_change")
    op.drop_constraint("ck_code_change_origin", "code_change", type_="check")
    op.drop_column("code_change", "origin")
