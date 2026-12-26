import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0059_collection_binding"
down_revision = "0058_merge_reports_materialize"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name, kind in [
        ("definition", JSONB),
        ("definition_revision", sa.Integer),
        ("input_versions", JSONB),
    ]:
        op.add_column("collection_job", sa.Column(name, kind(), nullable=True))
    op.create_table(
        "collection_revision",
        sa.Column("collection_id", sa.String(128), primary_key=True),
        sa.Column("revision", sa.Integer, primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("definition", JSONB, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.execute(
        "INSERT INTO collection_revision (collection_id, revision, tenant_id, definition) "
        "SELECT id, published_revision, tenant_id, published_draft FROM dataset_collection "
        "WHERE published_revision IS NOT NULL AND published_draft IS NOT NULL"
    )
    op.create_table(
        "collection_output",
        sa.Column("job_id", sa.String(36), primary_key=True),
        sa.Column("collection_id", sa.String(128), nullable=False, index=True),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column("table_id", sa.String(128), nullable=False),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column("asset_id", sa.String(64), nullable=False),
        sa.Column("version_id", sa.String(32), nullable=False),
        sa.Column("definition", JSONB, nullable=False),
        sa.Column("inputs", JSONB, nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_table(
        "collection_reference",
        sa.Column("collection_id", sa.String(128), primary_key=True),
        sa.Column("revision", sa.Integer, primary_key=True),
        sa.Column("owner_id", sa.String(128), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
    )


def downgrade() -> None:
    for table in ["collection_reference", "collection_output", "collection_revision"]:
        op.drop_table(table)
    for name in ["input_versions", "definition_revision", "definition"]:
        op.drop_column("collection_job", name)
