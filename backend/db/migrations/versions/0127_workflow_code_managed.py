from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0127_workflow_code_managed"
down_revision: str | None = "0126_projection_code_managed"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "workflow",
        sa.Column("code_managed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.drop_table("python_script_revision")
    op.drop_table("python_script")


def downgrade() -> None:
    op.create_table(
        "python_script",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("code", sa.Text(), nullable=False, server_default=""),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("timeout_seconds", sa.Float(), nullable=False, server_default="30"),
        sa.Column("memory_mb", sa.Integer(), nullable=False, server_default="256"),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("updated_by", sa.String(64), nullable=False, server_default=""),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "python_script_revision",
        sa.Column(
            "script_id",
            sa.String(64),
            sa.ForeignKey("python_script.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("version", sa.Integer(), primary_key=True),
        sa.Column("code", sa.Text(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("actor_id", sa.String(64), nullable=False, server_default=""),
    )
    op.drop_column("workflow", "code_managed")
