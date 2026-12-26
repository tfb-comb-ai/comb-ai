from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0123_code_environment_refresh"
down_revision: str | None = "0122_cube_job_log"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("code_environment", sa.Column("refresh_cron", sa.String(100)))
    op.add_column("code_environment", sa.Column("refresh_owner", postgresql.JSONB()))


def downgrade() -> None:
    op.drop_column("code_environment", "refresh_owner")
    op.drop_column("code_environment", "refresh_cron")
