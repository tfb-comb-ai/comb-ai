import sqlalchemy as sa
from alembic import op

revision = "0151_import_seed_per_import"
down_revision = "0150_factory_import_seed_state"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE factory_import_seed SET import_id = 'legacy-' || left(md5(random()::text), 24)"
        " WHERE import_id IS NULL"
    )
    op.alter_column("factory_import_seed", "import_id", existing_type=sa.String(36), nullable=False)
    op.drop_constraint("factory_import_seed_pkey", "factory_import_seed", type_="primary")
    op.create_primary_key(
        "factory_import_seed_pkey",
        "factory_import_seed",
        ["repo_id", "kind", "code", "table_id", "import_id"],
    )


def downgrade() -> None:

    op.execute(
        "DELETE FROM factory_import_seed a USING factory_import_seed b"
        " WHERE a.repo_id = b.repo_id AND a.kind = b.kind AND a.code = b.code"
        " AND a.table_id = b.table_id AND a.created_at < b.created_at"
    )
    op.drop_constraint("factory_import_seed_pkey", "factory_import_seed", type_="primary")
    op.create_primary_key(
        "factory_import_seed_pkey", "factory_import_seed", ["repo_id", "kind", "code", "table_id"]
    )
    op.alter_column("factory_import_seed", "import_id", existing_type=sa.String(36), nullable=True)
