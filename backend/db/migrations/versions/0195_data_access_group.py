import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0195_data_access_group"
down_revision = "0194_sso_pending_claim"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "row_policy",
        sa.Column(
            "unrestricted_members",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.create_table(
        "data_access_group",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "members", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column(
            "views", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")
        ),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("space_id", "name", name="uq_data_access_group_name"),
    )
    op.create_index("ix_data_access_group_space", "data_access_group", ["tenant_id", "space_id"])


def downgrade() -> None:
    op.drop_index("ix_data_access_group_space", table_name="data_access_group")
    op.drop_table("data_access_group")
    op.drop_column("row_policy", "unrestricted_members")
