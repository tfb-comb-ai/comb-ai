import sqlalchemy as sa
from alembic import op

revision = "0217_metric_attrs"
down_revision = "0216_table_knowledge"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("metric", sa.Column("name_en", sa.String(200), nullable=False, server_default=""))
    op.add_column(
        "metric", sa.Column("featured", sa.Boolean, nullable=False, server_default=sa.false())
    )
    op.add_column(
        "metric",
        sa.Column("compare_type", sa.String(16), nullable=False, server_default="normal"),
    )
    op.add_column(
        "metric",
        sa.Column(
            "base_metric_id",
            sa.String(64),
            sa.ForeignKey("metric.id", ondelete="SET NULL"),
        ),
    )
    op.add_column("metric", sa.Column("value_type", sa.String(16)))
    op.add_column(
        "metric", sa.Column("code_managed", sa.Boolean, nullable=False, server_default=sa.false())
    )
    op.create_check_constraint(
        "ck_metric_featured", "metric", "NOT featured OR status IN ('certified', 'review')"
    )
    op.create_check_constraint(
        "ck_metric_compare_type", "metric", "compare_type IN ('normal', 'yoy', 'mom')"
    )
    op.create_check_constraint(
        "ck_metric_value_type",
        "metric",
        "value_type IS NULL OR value_type IN ('number', 'percent')",
    )
    op.drop_constraint("ck_metric_rev_action", "metric_revision", type_="check")
    op.create_check_constraint(
        "ck_metric_rev_action",
        "metric_revision",
        "action IN ('create','update','delete','status','featured')",
    )
    op.create_index(
        "ix_metric_featured", "metric", ["tenant_id"], postgresql_where=sa.text("featured")
    )


def downgrade() -> None:
    op.execute("DELETE FROM metric_revision WHERE action = 'featured'")
    op.drop_constraint("ck_metric_rev_action", "metric_revision", type_="check")
    op.create_check_constraint(
        "ck_metric_rev_action", "metric_revision", "action IN ('create','update','delete','status')"
    )
    op.drop_index("ix_metric_featured", table_name="metric")
    for name in ("ck_metric_value_type", "ck_metric_compare_type", "ck_metric_featured"):
        op.drop_constraint(name, "metric", type_="check")
    for column in (
        "code_managed",
        "value_type",
        "base_metric_id",
        "compare_type",
        "featured",
        "name_en",
    ):
        op.drop_column("metric", column)
