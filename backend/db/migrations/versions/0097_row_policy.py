import sqlalchemy as sa
from alembic import op

revision = "0097_row_policy"
down_revision = "0096_additional_locales"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "row_policy",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("dataset_id", sa.String(128), nullable=False),
        sa.Column("user_column", sa.String(128), nullable=False),
        sa.Column("user_match", sa.String(8), nullable=False, server_default="code"),
        sa.Column("value_column", sa.String(128), nullable=False),
        sa.Column("revision", sa.Integer, nullable=False, server_default="1"),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint("user_match IN ('code','email','name')", name="ck_row_policy_match"),
    )
    op.create_index("ix_row_policy_space", "row_policy", ["tenant_id", "space_id"])
    op.create_index("ix_row_policy_dataset", "row_policy", ["tenant_id", "dataset_id"])


def downgrade() -> None:
    op.drop_table("row_policy")
