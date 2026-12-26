import sqlalchemy as sa
from alembic import op

revision = "0222_metric_code"
down_revision = "0221_llm_content_guard"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("metric", sa.Column("code", sa.String(64), nullable=True))
    op.execute("UPDATE metric SET code = id")
    op.alter_column("metric", "code", nullable=False)
    op.execute(
        "CREATE UNIQUE INDEX uq_metric_code ON metric (tenant_id, coalesce(space_id, ''), code) "
        "WHERE deleted_at IS NULL"
    )


def downgrade() -> None:

    bad = op.get_bind().execute(sa.text("SELECT count(*) FROM metric WHERE code <> id")).scalar()
    if bad:
        raise RuntimeError(f"{bad} 条指标的编码和内部编号不同（按空间登记的同编码指标），不能降级")
    op.execute("DROP INDEX IF EXISTS uq_metric_code")
    op.drop_column("metric", "code")
