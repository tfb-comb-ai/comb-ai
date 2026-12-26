import sqlalchemy as sa
from alembic import op

revision = "0056_table_asset_origin"
down_revision = "0055_user_identities_and_tokens"
branch_labels = None
depends_on = None

_OLD_KIND = "kind IN ('preview','publish')"
_NEW_KIND = "kind IN ('preview','publish','materialize')"


def upgrade() -> None:
    op.add_column(
        "table_asset",
        sa.Column("origin", sa.String(16), nullable=False, server_default="shared"),
    )
    op.add_column("table_asset", sa.Column("owner_dataset_id", sa.String(128), nullable=True))

    op.drop_constraint("ck_collection_job_kind", "collection_job", type_="check")
    op.create_check_constraint("ck_collection_job_kind", "collection_job", _NEW_KIND)


def downgrade() -> None:
    op.drop_constraint("ck_collection_job_kind", "collection_job", type_="check")
    op.create_check_constraint("ck_collection_job_kind", "collection_job", _OLD_KIND)

    op.drop_column("table_asset", "owner_dataset_id")
    op.drop_column("table_asset", "origin")
