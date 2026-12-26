import sqlalchemy as sa
from alembic import op

revision = "0072_remove_legacy_semantics"
down_revision = "0071_metric_revision_tenant"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DELETE FROM metric_revision")
    op.execute("DELETE FROM metric")
    op.drop_table("semantic_view")
    op.drop_constraint("ck_metric_value_type", "metric", type_="check")
    for column in (
        "kind",
        "column_name",
        "filters",
        "formula",
        "native_measure",
        "dataset_id",
        "default_dimensions",
        "display_scale",
        "value_type",
        "value_scale",
    ):
        op.drop_column("metric", column)
    for column in ("tenant_id", "model_id", "view_name", "member", "release_id"):
        op.alter_column("metric", column, existing_type=sa.String(), nullable=False)


def downgrade() -> None:
    raise RuntimeError("旧公式指标和独立 View 已按替换方案永久删除")
