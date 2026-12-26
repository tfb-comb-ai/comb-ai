import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0213_data_access_override"
down_revision = "0212_connection_code"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "data_access_override",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("user_id", sa.String(64), nullable=False),
        sa.Column("model", sa.String(128), nullable=False),
        sa.Column("view", sa.String(128), nullable=False),
        sa.Column("field_mode", sa.String(16), nullable=False, server_default="all"),
        sa.Column(
            "fields", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column(
            "masked", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("denied", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint(
            "space_id", "user_id", "model", "view", name="uq_data_access_override_target"
        ),
    )
    op.create_index(
        "ix_data_access_override_space", "data_access_override", ["tenant_id", "space_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_data_access_override_space", table_name="data_access_override")
    op.drop_table("data_access_override")
