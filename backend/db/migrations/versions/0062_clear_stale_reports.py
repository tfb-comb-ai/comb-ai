from alembic import op

revision = "0062_clear_stale_reports"
down_revision = "0061_recycle_domains"
branch_labels = None
depends_on = None


def upgrade() -> None:

    op.execute("DELETE FROM workspace_file WHERE kind <> 'folder'")


def downgrade() -> None:

    raise RuntimeError("存量报表已按产品决定删除，无法回滚")
