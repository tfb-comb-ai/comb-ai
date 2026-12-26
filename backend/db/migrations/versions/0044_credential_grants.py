import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0044_credential_grants"
down_revision = "0043_credential_tenants"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "flow_credential",
        sa.Column(
            "allowed_hosts",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column("workflow", sa.Column("space_id", sa.String(36), nullable=True))
    op.create_foreign_key(
        "fk_workflow_space", "workflow", "workspace", ["space_id"], ["id"], ondelete="SET NULL"
    )
    op.create_table(
        "credential_grant",
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("space_id", sa.String(36), nullable=False),
        sa.Column("actor_id", sa.String(64), nullable=False, server_default=""),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.PrimaryKeyConstraint("tenant_id", "name", "space_id"),
        sa.ForeignKeyConstraint(
            ["tenant_id", "name"],
            ["flow_credential.tenant_id", "flow_credential.name"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["space_id"], ["workspace.id"], ondelete="CASCADE"),
    )
    op.create_index("ix_credential_grant_space", "credential_grant", ["space_id"])


def downgrade() -> None:
    op.drop_index("ix_credential_grant_space", table_name="credential_grant")
    op.drop_table("credential_grant")
    op.drop_constraint("fk_workflow_space", "workflow", type_="foreignkey")
    op.drop_column("workflow", "space_id")
    op.drop_column("flow_credential", "allowed_hosts")
