import sqlalchemy as sa
from alembic import op

revision = "0211_metric_space"
down_revision = "0210_mcp_call_detail"
branch_labels = None
depends_on = None

STANDARD = sa.text("status IN ('certified', 'review')")


def upgrade() -> None:
    op.add_column(
        "metric",
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="SET NULL", name="fk_metric_space"),
        ),
    )
    op.execute(
        "UPDATE metric SET space_id = m.space_id FROM semantic_model m WHERE m.id = metric.model_id"
    )
    op.create_index("ix_metric_space_id", "metric", ["space_id"])
    op.drop_index("uq_metric_standard_name", table_name="metric")
    op.create_index(
        "uq_metric_standard_name",
        "metric",
        ["tenant_id", sa.text("coalesce(space_id, '')"), "name_key"],
        unique=True,
        postgresql_where=STANDARD,
    )


def downgrade() -> None:

    clash = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT tenant_id, name_key FROM metric WHERE status IN ('certified', 'review') "
                "GROUP BY tenant_id, name_key HAVING count(*) > 1 LIMIT 1"
            )
        )
        .first()
    )
    if clash:
        raise RuntimeError(
            f"不能降级：租户 {clash.tenant_id} 里不同空间认证了同名指标「{clash.name_key}」，"
            "先把其中一个降级 / 废弃或改名"
        )
    op.drop_index("uq_metric_standard_name", table_name="metric")
    op.create_index(
        "uq_metric_standard_name",
        "metric",
        ["tenant_id", "name_key"],
        unique=True,
        postgresql_where=STANDARD,
    )
    op.drop_index("ix_metric_space_id", table_name="metric")
    op.drop_column("metric", "space_id")
