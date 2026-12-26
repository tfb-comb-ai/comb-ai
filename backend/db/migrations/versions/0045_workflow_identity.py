import sqlalchemy as sa
from alembic import op

revision = "0045_workflow_identity"
down_revision = "0044_credential_grants"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workflow",
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
    )
    op.create_index("ix_workflow_tenant", "workflow", ["tenant_id"])
    op.add_column(
        "workflow_run",
        sa.Column("tenant_id", sa.String(64), nullable=False, server_default="default"),
    )
    op.add_column(
        "workflow_run",
        sa.Column("actor_type", sa.String(16), nullable=False, server_default="user"),
    )
    op.add_column(
        "workflow_run", sa.Column("actor_role", sa.String(16), nullable=False, server_default="")
    )


def downgrade() -> None:

    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM workflow WHERE tenant_id <> 'default') THEN
                RAISE EXCEPTION '存在非 default 租户的工作流，降级会把它们并到一起';
            END IF;
        END $$;
    """)
    op.drop_column("workflow_run", "actor_role")
    op.drop_column("workflow_run", "actor_type")
    op.drop_column("workflow_run", "tenant_id")
    op.drop_index("ix_workflow_tenant", table_name="workflow")
    op.drop_column("workflow", "tenant_id")
