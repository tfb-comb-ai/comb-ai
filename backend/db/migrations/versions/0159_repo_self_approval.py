from alembic import op

revision = "0159_repo_self_approval"
down_revision = "0158_code_stash"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        UPDATE code_repo r
           SET allow_self_approval = true
         WHERE r.allow_self_approval = false
           AND r.created_at < '2026-10-20'
           AND NOT EXISTS (
               SELECT 1 FROM audit_log l
                WHERE l.action = 'code.settings.update' AND l.resource = r.id
           )
        """
    )


def downgrade() -> None:
    pass
