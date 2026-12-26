from alembic import op

revision = "0076_table_asset_physical_only"
down_revision = "0075_release_timezone"
branch_labels = None
depends_on = None


def upgrade() -> None:

    op.drop_constraint("ck_dataset_kind", "table_asset", type_="check")
    for column in ("kind", "hierarchy", "relations", "segments"):
        op.drop_column("table_asset", column)


def downgrade() -> None:
    raise RuntimeError("表资产的旧语义配置已移除，降级须从迁移前备份恢复")
