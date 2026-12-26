import sqlalchemy as sa
from alembic import op

revision = "0093_credential_identity_final"
down_revision = "0092_credential_identity_add"
branch_labels = None
depends_on = None

_BACKFILL = (
    "UPDATE {table} t SET credential_id = c.id "
    "FROM flow_credential c WHERE t.credential_id IS NULL "
    "AND c.tenant_id = t.tenant_id AND c.name = t.name"
)


def upgrade() -> None:
    op.execute("UPDATE flow_credential SET code = name WHERE code IS NULL")
    for table in ("credential_version", "credential_grant"):
        op.execute(_BACKFILL.format(table=table))

    op.drop_constraint(
        "credential_grant_tenant_id_name_fkey", "credential_grant", type_="foreignkey"
    )
    op.drop_constraint("credential_grant_pkey", "credential_grant", type_="primary")
    op.drop_constraint(
        "fk_credential_version_tenant_name", "credential_version", type_="foreignkey"
    )
    op.drop_constraint("uq_credential_version", "credential_version", type_="unique")
    op.drop_index("ix_credential_version_name_at", table_name="credential_version")
    op.drop_constraint("flow_credential_pkey", "flow_credential", type_="primary")

    op.alter_column("flow_credential", "id", server_default=None)
    op.create_primary_key("flow_credential_pkey", "flow_credential", ["id"])
    op.alter_column("flow_credential", "code", nullable=False)
    op.alter_column("flow_credential", "name", type_=sa.String(200))
    op.execute(
        "CREATE UNIQUE INDEX uq_flow_credential_code "
        "ON flow_credential (tenant_id, code, coalesce(space_id, ''))"
    )

    for table in ("credential_version", "credential_grant"):
        op.alter_column(table, "credential_id", nullable=False)
        op.create_foreign_key(
            f"fk_{table}_credential",
            table,
            "flow_credential",
            ["credential_id"],
            ["id"],
            ondelete="CASCADE",
        )
        op.drop_column(table, "name")
    op.create_unique_constraint(
        "uq_credential_version", "credential_version", ["credential_id", "version"]
    )
    op.create_index(
        "ix_credential_version_cred_at", "credential_version", ["credential_id", "created_at"]
    )
    op.create_primary_key(
        "credential_grant_pkey", "credential_grant", ["credential_id", "space_id"]
    )


def downgrade() -> None:
    clash = (
        op.get_bind()
        .execute(
            sa.text(
                "SELECT code FROM flow_credential "
                "GROUP BY tenant_id, code HAVING count(*) > 1 LIMIT 1"
            )
        )
        .scalar()
    )
    if clash is not None:
        raise RuntimeError(
            f"凭证编号「{clash}」在多个空间里重复，回到按名字唯一的旧结构前要先改成互不相同"
        )

    for table in ("credential_version", "credential_grant"):
        op.add_column(table, sa.Column("name", sa.String(64), nullable=True))
        op.execute(
            f"UPDATE {table} t SET name = c.code FROM flow_credential c "  # noqa: S608
            "WHERE c.id = t.credential_id"
        )
        op.alter_column(table, "name", nullable=False)
        op.drop_constraint(f"fk_{table}_credential", table, type_="foreignkey")
        op.alter_column(table, "credential_id", nullable=True)
    op.drop_constraint("credential_grant_pkey", "credential_grant", type_="primary")
    op.drop_index("ix_credential_version_cred_at", table_name="credential_version")
    op.drop_constraint("uq_credential_version", "credential_version", type_="unique")

    op.execute("DROP INDEX uq_flow_credential_code")
    op.drop_constraint("flow_credential_pkey", "flow_credential", type_="primary")
    op.execute("UPDATE flow_credential SET name = code")
    op.alter_column("flow_credential", "name", type_=sa.String(64))
    op.alter_column("flow_credential", "code", nullable=True)
    op.alter_column("flow_credential", "id", server_default=sa.text("gen_random_uuid()::text"))
    op.create_primary_key("flow_credential_pkey", "flow_credential", ["tenant_id", "name"])

    op.create_primary_key(
        "credential_grant_pkey", "credential_grant", ["tenant_id", "name", "space_id"]
    )
    op.create_foreign_key(
        "credential_grant_tenant_id_name_fkey",
        "credential_grant",
        "flow_credential",
        ["tenant_id", "name"],
        ["tenant_id", "name"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_credential_version_tenant_name",
        "credential_version",
        "flow_credential",
        ["tenant_id", "name"],
        ["tenant_id", "name"],
        ondelete="CASCADE",
    )
    op.create_unique_constraint(
        "uq_credential_version", "credential_version", ["tenant_id", "name", "version"]
    )
    op.create_index(
        "ix_credential_version_name_at", "credential_version", ["tenant_id", "name", "created_at"]
    )
