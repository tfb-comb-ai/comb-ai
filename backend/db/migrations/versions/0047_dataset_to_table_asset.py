from alembic import op

revision = "0047_dataset_to_table_asset"
down_revision = "0046_dataset_space"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.rename_table("dataset", "table_asset")


def downgrade() -> None:
    op.rename_table("table_asset", "dataset")
