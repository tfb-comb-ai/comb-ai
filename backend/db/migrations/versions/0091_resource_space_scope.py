import sqlalchemy as sa
from alembic import op

revision = "0091_resource_space_scope"
down_revision = "0090_semantic_model_space"
branch_labels = None
depends_on = None

_OLD = "scope IN ('system','personal')"
_NEW = "scope IN ('system','personal','space')"


def upgrade() -> None:
    for table, fk, index in (
        ("data_connection", "fk_data_connection_space", "ix_data_connection_space"),
        ("flow_credential", "fk_flow_credential_space", "ix_flow_credential_space"),
    ):
        op.add_column(table, sa.Column("space_id", sa.String(36), nullable=True))
        op.create_foreign_key(fk, table, "workspace", ["space_id"], ["id"], ondelete="SET NULL")
        op.create_index(index, table, ["space_id"])
    op.drop_constraint("ck_variable_group_scope", "variable_group", type_="check")
    op.create_check_constraint("ck_variable_group_scope", "variable_group", _NEW)


def downgrade() -> None:
    op.execute("DELETE FROM variable_group WHERE scope = 'space'")
    op.drop_constraint("ck_variable_group_scope", "variable_group", type_="check")
    op.create_check_constraint("ck_variable_group_scope", "variable_group", _OLD)
    for table, fk, index in (
        ("flow_credential", "fk_flow_credential_space", "ix_flow_credential_space"),
        ("data_connection", "fk_data_connection_space", "ix_data_connection_space"),
    ):
        op.drop_index(index, table_name=table)
        op.drop_constraint(fk, table, type_="foreignkey")
        op.drop_column(table, "space_id")
