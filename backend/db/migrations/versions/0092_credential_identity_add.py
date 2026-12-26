import sqlalchemy as sa
from alembic import op

revision = "0092_credential_identity_add"
down_revision = "0091_resource_space_scope"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "flow_credential",
        sa.Column(
            "id", sa.String(36), nullable=False, server_default=sa.text("gen_random_uuid()::text")
        ),
    )
    op.add_column("flow_credential", sa.Column("code", sa.String(64), nullable=True))
    op.execute("UPDATE flow_credential SET code = name")
    for table in ("credential_version", "credential_grant"):
        op.add_column(table, sa.Column("credential_id", sa.String(36), nullable=True))
        op.execute(
            f"UPDATE {table} t SET credential_id = c.id "  # noqa: S608
            "FROM flow_credential c WHERE c.tenant_id = t.tenant_id AND c.name = t.name"
        )


def downgrade() -> None:
    for table in ("credential_grant", "credential_version"):
        op.drop_column(table, "credential_id")
    op.drop_column("flow_credential", "code")
    op.drop_column("flow_credential", "id")
