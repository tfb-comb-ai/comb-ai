from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0133_change_preview_build"
down_revision: str | None = "0132_environment_approval"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

STATUS_OLD = "status IN ('building','staged','ready','failed','cancelled')"
STATUS_NEW = "status IN ('building','staged','preview','ready','failed','cancelled')"
TRIGGER_OLD = "trigger_type IN ('publish','manual','schedule')"
TRIGGER_NEW = "trigger_type IN ('publish','manual','schedule','change')"


def upgrade() -> None:
    op.add_column("collection_job", sa.Column("change_id", sa.String(36)))
    op.create_index("ix_collection_job_change_id", "collection_job", ["change_id"])
    op.drop_constraint("ck_collection_snapshot_status", "collection_snapshot", type_="check")
    op.create_check_constraint("ck_collection_snapshot_status", "collection_snapshot", STATUS_NEW)
    op.drop_constraint("ck_collection_snapshot_trigger", "collection_snapshot", type_="check")
    op.create_check_constraint("ck_collection_snapshot_trigger", "collection_snapshot", TRIGGER_NEW)


def downgrade() -> None:
    op.execute("UPDATE collection_snapshot SET status = 'cancelled' WHERE status = 'preview'")
    op.execute(
        "UPDATE collection_snapshot SET trigger_type = 'manual' WHERE trigger_type = 'change'"
    )
    op.drop_constraint("ck_collection_snapshot_trigger", "collection_snapshot", type_="check")
    op.create_check_constraint("ck_collection_snapshot_trigger", "collection_snapshot", TRIGGER_OLD)
    op.drop_constraint("ck_collection_snapshot_status", "collection_snapshot", type_="check")
    op.create_check_constraint("ck_collection_snapshot_status", "collection_snapshot", STATUS_OLD)
    op.drop_index("ix_collection_job_change_id", "collection_job")
    op.drop_column("collection_job", "change_id")
