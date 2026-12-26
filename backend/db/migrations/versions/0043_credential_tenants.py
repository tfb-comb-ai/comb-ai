import sqlalchemy as sa
from alembic import op

revision = "0043_credential_tenants"
down_revision = "0042_error_handlers"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("flow_credential", "credential_version"):
        op.add_column(
            table, sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default")
        )
    op.drop_constraint("credential_version_name_fkey", "credential_version", type_="foreignkey")
    op.drop_constraint("flow_credential_pkey", "flow_credential", type_="primary")
    op.create_primary_key("flow_credential_pkey", "flow_credential", ["tenant_id", "name"])
    op.create_foreign_key(
        "fk_credential_version_tenant_name",
        "credential_version",
        "flow_credential",
        ["tenant_id", "name"],
        ["tenant_id", "name"],
        ondelete="CASCADE",
    )
    op.drop_constraint("uq_credential_version", "credential_version", type_="unique")
    op.create_unique_constraint(
        "uq_credential_version", "credential_version", ["tenant_id", "name", "version"]
    )
    op.drop_index("ix_credential_version_name_at", table_name="credential_version")
    op.create_index(
        "ix_credential_version_name_at", "credential_version", ["tenant_id", "name", "created_at"]
    )


def downgrade() -> None:

    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM flow_credential WHERE tenant_id <> 'default')
            THEN RAISE EXCEPTION 'Cannot downgrade credentials containing non-default tenants';
            END IF;
        END $$;
    """)
    op.drop_constraint(
        "fk_credential_version_tenant_name", "credential_version", type_="foreignkey"
    )
    op.drop_constraint("flow_credential_pkey", "flow_credential", type_="primary")
    op.create_primary_key("flow_credential_pkey", "flow_credential", ["name"])
    op.create_foreign_key(
        "credential_version_name_fkey",
        "credential_version",
        "flow_credential",
        ["name"],
        ["name"],
        ondelete="CASCADE",
    )
    op.drop_constraint("uq_credential_version", "credential_version", type_="unique")
    op.create_unique_constraint("uq_credential_version", "credential_version", ["name", "version"])
    op.drop_index("ix_credential_version_name_at", table_name="credential_version")
    op.create_index("ix_credential_version_name_at", "credential_version", ["name", "created_at"])
    for table in ("credential_version", "flow_credential"):
        op.drop_column(table, "tenant_id")
