import sqlalchemy as sa
from alembic import op

revision = "0212_connection_code"
down_revision = "0211_metric_space"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "data_connection",
        sa.Column("code", sa.String(64), nullable=False, server_default=""),
    )
    op.execute("UPDATE data_connection SET code = id")
    op.execute(
        """
        CREATE FUNCTION data_connection_default_code() RETURNS trigger AS $$
        BEGIN
          IF NEW.code IS NULL OR NEW.code = '' THEN NEW.code := NEW.id; END IF;
          RETURN NEW;
        END $$ LANGUAGE plpgsql
        """
    )
    op.execute(
        "CREATE TRIGGER data_connection_default_code BEFORE INSERT ON data_connection "
        "FOR EACH ROW EXECUTE FUNCTION data_connection_default_code()"
    )
    op.create_index(
        "uq_data_connection_code",
        "data_connection",
        ["tenant_id", sa.text("coalesce(space_id, '')"), "code"],
        unique=True,
    )


def downgrade() -> None:

    renamed = (
        op.get_bind()
        .execute(sa.text("SELECT id, code FROM data_connection WHERE id <> code LIMIT 1"))
        .first()
    )
    if renamed:
        raise RuntimeError(
            f"不能降级：连接 {renamed.id} 的编码是「{renamed.code}」（和别的空间同编码），"
            "先删掉或换编码，让每条连接的编号都等于编码"
        )
    op.execute("DROP TRIGGER data_connection_default_code ON data_connection")
    op.execute("DROP FUNCTION data_connection_default_code()")
    op.drop_index("uq_data_connection_code", table_name="data_connection")
    op.drop_column("data_connection", "code")
