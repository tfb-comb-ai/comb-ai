from alembic import op

revision = "0050_rename_table_asset_indexes"
down_revision = "0049_compat_collections"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER INDEX ix_dataset_tenant_id RENAME TO ix_table_asset_tenant_id")
    op.execute("ALTER TABLE table_asset RENAME CONSTRAINT dataset_pkey TO table_asset_pkey")
    op.execute(
        "ALTER TABLE table_asset RENAME CONSTRAINT fk_dataset_space TO table_asset_space_id_fkey"
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE table_asset RENAME CONSTRAINT table_asset_space_id_fkey TO fk_dataset_space"
    )
    op.execute("ALTER TABLE table_asset RENAME CONSTRAINT table_asset_pkey TO dataset_pkey")
    op.execute("ALTER INDEX ix_table_asset_tenant_id RENAME TO ix_dataset_tenant_id")
