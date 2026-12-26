import sqlalchemy as sa
from alembic import op

revision = "0069_export_principal"
down_revision = "0068_semantic_release_identity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "export_job",
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
    )
    op.add_column(
        "export_job",
        sa.Column("actor_type", sa.String(16), nullable=False, server_default="user"),
    )
    op.add_column(
        "export_job",
        sa.Column("auth_version", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_export_job_tenant_id", "export_job", ["tenant_id"])
    op.drop_index("uq_export_job_idempotency", table_name="export_job")
    op.create_index(
        "uq_export_job_idempotency",
        "export_job",
        ["tenant_id", "actor_type", "requested_by", "idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_export_job_idempotency", table_name="export_job")
    op.create_index(
        "uq_export_job_idempotency",
        "export_job",
        ["idempotency_key"],
        unique=True,
        postgresql_where=sa.text("idempotency_key IS NOT NULL"),
    )
    op.drop_index("ix_export_job_tenant_id", table_name="export_job")
    op.drop_column("export_job", "auth_version")
    op.drop_column("export_job", "actor_type")
    op.drop_column("export_job", "tenant_id")
