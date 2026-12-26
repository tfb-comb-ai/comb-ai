import sqlalchemy as sa
from alembic import op

revision = "0173_report_audit_action"
down_revision = "0172_oidc_auto_provision"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        sa.text(
            "UPDATE workspace_role SET actions = actions || '[\"reports.audit\"]'::jsonb "
            "WHERE system = 'report_admin' AND NOT actions ? 'reports.audit'"
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            "UPDATE workspace_role SET actions = actions - 'reports.audit' "
            "WHERE system = 'report_admin'"
        )
    )
