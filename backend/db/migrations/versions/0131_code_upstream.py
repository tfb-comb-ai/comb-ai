from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0131_code_upstream"
down_revision: str | None = "0130_tenant_quota"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "code_remote", sa.Column("hook_token_enc", sa.Text(), nullable=False, server_default="")
    )
    op.add_column("code_remote", sa.Column("owner", JSONB()))
    op.add_column("code_remote", sa.Column("fetched_sha", sa.String(40)))
    op.add_column("code_remote", sa.Column("broken_sha", sa.String(40)))
    op.add_column(
        "code_remote",
        sa.Column("broken_issues", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
    )
    op.add_column("code_change", sa.Column("external_mr", sa.Integer()))
    op.add_column("code_change", sa.Column("external_url", sa.String(500)))
    op.add_column("code_change", sa.Column("external_pushed", sa.String(40)))


def downgrade() -> None:
    for column in ("external_pushed", "external_url", "external_mr"):
        op.drop_column("code_change", column)
    for column in ("broken_issues", "broken_sha", "fetched_sha", "owner", "hook_token_enc"):
        op.drop_column("code_remote", column)
