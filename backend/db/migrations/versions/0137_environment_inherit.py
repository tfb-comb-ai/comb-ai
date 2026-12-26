from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0137_environment_inherit"
down_revision: str | None = "0136_projection_environment"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "code_environment",
        sa.Column("inherit", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.add_column("code_environment", sa.Column("change_id", sa.String(36)))
    op.create_index("ix_code_environment_change_id", "code_environment", ["change_id"])
    _name_index(environment=True)


def _name_index(*, environment: bool) -> None:
    op.drop_index("uq_workspace_file_live_name", table_name="workspace_file")
    op.create_index(
        "uq_workspace_file_live_name",
        "workspace_file",
        [
            "space_id",
            sa.text("coalesce(parent_id, '')"),
            "name",
            *([sa.text("coalesce(environment_id, '')")] if environment else []),
        ],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )


def downgrade() -> None:
    _name_index(environment=False)
    op.drop_index("ix_code_environment_change_id", table_name="code_environment")
    op.drop_column("code_environment", "change_id")
    op.drop_column("code_environment", "inherit")
