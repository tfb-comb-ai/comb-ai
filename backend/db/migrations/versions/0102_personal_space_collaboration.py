import sqlalchemy as sa
from alembic import op

revision = "0102_personal_collaboration"
down_revision = "0101_workflow_folder"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "workspace_report_share", sa.Column("recipient_user_id", sa.String(64), nullable=True)
    )

    op.execute("""UPDATE workspace_report_share AS share_grant
        SET recipient_user_id = target.owner_id
        FROM workspace AS target
        WHERE share_grant.target_space_id = target.id AND target.kind = 'personal'""")


def downgrade() -> None:

    op.execute("""DO $$ BEGIN
        IF EXISTS (
            SELECT 1 FROM workspace_report_share AS share_grant
            JOIN workspace AS target ON target.id = share_grant.target_space_id
            WHERE share_grant.recipient_user_id IS NOT NULL
              AND (target.kind <> 'personal' OR share_grant.recipient_user_id <> target.owner_id)
        ) THEN
            RAISE EXCEPTION 'Cannot downgrade report sharing with an incompatible recipient';
        END IF;
    END $$""")
    op.drop_column("workspace_report_share", "recipient_user_id")
