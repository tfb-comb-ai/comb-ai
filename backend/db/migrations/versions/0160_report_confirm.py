import sqlalchemy as sa
from alembic import op

revision = "0160_report_confirm"
down_revision = "0159_repo_self_approval"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "code_repo",
        sa.Column(
            "always_confirm_reports", sa.Boolean(), nullable=False, server_default=sa.false()
        ),
    )


def downgrade() -> None:
    op.drop_column("code_repo", "always_confirm_reports")
