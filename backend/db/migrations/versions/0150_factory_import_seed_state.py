import sqlalchemy as sa
from alembic import op

revision = "0150_factory_import_seed_state"
down_revision = "0149_factory_import_seed"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("factory_import_seed", sa.Column("import_id", sa.String(36)))
    op.add_column(
        "factory_import_seed",
        sa.Column("staged", sa.Boolean, nullable=False, server_default=sa.false()),
    )
    op.add_column("factory_import_seed", sa.Column("used_at", sa.DateTime(timezone=True)))
    op.add_column("factory_import_seed", sa.Column("used_version", sa.String(32)))


def downgrade() -> None:
    for column in ("used_version", "used_at", "staged", "import_id"):
        op.drop_column("factory_import_seed", column)
