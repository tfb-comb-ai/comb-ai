from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0124_drop_legacy_code_paths"
down_revision: str | None = "0123_code_environment_refresh"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_table("resource_project")
    op.drop_column("dataset_collection", "refresh_plan")


def downgrade() -> None:
    op.add_column("dataset_collection", sa.Column("refresh_plan", postgresql.JSONB()))
    op.create_table(
        "resource_project",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("tenant_id", sa.String(64), nullable=False),
        sa.Column(
            "space_id",
            sa.String(36),
            sa.ForeignKey("workspace.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "parent_id",
            sa.String(36),
            sa.ForeignKey("resource_project.id", name="fk_project_parent"),
        ),
        sa.Column("directory", sa.String(384), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("workspace_id", sa.String(36), nullable=False, unique=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("resources", postgresql.JSONB(), nullable=False),
        sa.Column("history_resources", postgresql.JSONB(), nullable=False),
        sa.Column("remote_url", sa.String(2048)),
        sa.Column("head", sa.String(40)),
        sa.Column("git_bundle", sa.LargeBinary()),
        sa.Column("created_by", sa.String(64), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_resource_project_space", "resource_project", ["tenant_id", "space_id"])
    op.create_index(
        "uq_resource_project_root",
        "resource_project",
        ["tenant_id", "space_id"],
        unique=True,
        postgresql_where=sa.text("parent_id IS NULL"),
    )
    op.create_index(
        "uq_resource_project_directory", "resource_project", ["space_id", "directory"], unique=True
    )
