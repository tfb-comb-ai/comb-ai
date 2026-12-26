import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0040_variables"
down_revision = "0039_credential_versions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "variable_group",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("owner_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text, nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("scope IN ('system','personal')", name="ck_variable_group_scope"),
        sa.UniqueConstraint(
            "tenant_id", "scope", "owner_id", "name", name="uq_variable_group_name"
        ),
    )
    op.create_index("ix_variable_group_owner", "variable_group", ["tenant_id", "scope", "owner_id"])

    op.create_table(
        "variable",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "group_id",
            sa.String(36),
            sa.ForeignKey("variable_group.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("label_zh", sa.String(200), nullable=False, server_default=""),
        sa.Column("label_en", sa.String(200), nullable=False, server_default=""),
        sa.Column("description", sa.Text, nullable=False, server_default=""),
        sa.Column("type", sa.String(16), nullable=False, server_default="text"),
        sa.Column("value", sa.Text, nullable=False, server_default=""),
        sa.Column("max_length", sa.Integer, nullable=True),
        sa.Column(
            "choices", postgresql.JSONB, nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("group_id", "name", name="uq_variable_name"),
    )
    op.create_index("ix_variable_group", "variable", ["group_id"])


def downgrade() -> None:
    op.drop_index("ix_variable_group", table_name="variable")
    op.drop_table("variable")
    op.drop_index("ix_variable_group_owner", table_name="variable_group")
    op.drop_table("variable_group")
