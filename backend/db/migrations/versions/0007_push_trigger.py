from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "0007_push_trigger"
down_revision: str | None = "0006_metric"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD = "status IN ('running','success','failed','skipped')"
_TRIGGER_OLD = "trigger_type IN ('schedule','manual','resync')"
_TRIGGER_NEW = "trigger_type IN ('schedule','manual','resync','push')"


def upgrade() -> None:

    op.drop_constraint("ck_sync_run_trigger", "sync_run", type_="check")
    op.create_check_constraint("ck_sync_run_trigger", "sync_run", _TRIGGER_NEW)


def downgrade() -> None:
    op.execute("DELETE FROM sync_run WHERE trigger_type = 'push'")
    op.drop_constraint("ck_sync_run_trigger", "sync_run", type_="check")
    op.create_check_constraint("ck_sync_run_trigger", "sync_run", _TRIGGER_OLD)
