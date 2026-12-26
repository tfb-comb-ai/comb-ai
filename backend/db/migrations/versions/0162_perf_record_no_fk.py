from alembic import op

revision = "0162_perf_record_no_fk"
down_revision = "0161_perf_monitoring"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("fk_perf_record_space", "perf_record", type_="foreignkey")


def downgrade() -> None:

    op.execute("DELETE FROM perf_record WHERE space_id NOT IN (SELECT id FROM workspace)")
    op.create_foreign_key(
        "fk_perf_record_space",
        "perf_record",
        "workspace",
        ["space_id"],
        ["id"],
        ondelete="CASCADE",
    )
