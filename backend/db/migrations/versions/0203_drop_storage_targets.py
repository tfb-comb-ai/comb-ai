import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0203_drop_storage_targets"
down_revision = "0202_oauth_tenant_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("DELETE FROM version_reference WHERE kind = 'materialization'")
    op.drop_table("materialization_job")
    op.drop_table("storage_target")


def downgrade() -> None:
    op.create_table(
        "storage_target",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column("spec", postgresql.JSONB(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_storage_target_tenant_id", "storage_target", ["tenant_id"])
    op.create_table(
        "materialization_job",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column("target_id", sa.String(64), sa.ForeignKey("storage_target.id"), nullable=False),
        sa.Column("dataset_id", sa.String(64), sa.ForeignKey("table_asset.id"), nullable=False),
        sa.Column("version_id", sa.String(32), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("binding", postgresql.JSONB()),
        sa.Column("error", sa.Text()),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_materialization_job_tenant_id", "materialization_job", ["tenant_id"])
    op.create_index("ix_materialization_job_status", "materialization_job", ["status"])
