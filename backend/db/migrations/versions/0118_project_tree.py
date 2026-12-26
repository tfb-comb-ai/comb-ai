import json
from collections.abc import Sequence
from uuid import NAMESPACE_URL, uuid5

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0118_project_tree"
down_revision: str | None = "0117_project_git"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("resource_project", sa.Column("parent_id", sa.String(36)))
    op.add_column(
        "resource_project",
        sa.Column("directory", sa.String(384), nullable=False, server_default=""),
    )
    op.create_foreign_key(
        "fk_project_parent", "resource_project", "resource_project", ["parent_id"], ["id"]
    )

    if not op.get_context().as_sql:
        _backfill()
    op.alter_column("resource_project", "directory", server_default=None)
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


def _backfill() -> None:
    conn = op.get_bind()
    projects = sa.table(
        "resource_project",
        *[
            sa.column(name, type_)
            for name, type_ in [
                ("id", sa.String),
                ("tenant_id", sa.String),
                ("space_id", sa.String),
                ("name", sa.String),
                ("description", sa.Text),
                ("parent_id", sa.String),
                ("directory", sa.String),
                ("workspace_id", sa.String),
                ("revision", sa.Integer),
                ("resources", JSONB),
                ("history_resources", JSONB),
                ("created_by", sa.String),
            ]
        ],
    )
    for space in conn.execute(
        sa.text("SELECT id, tenant_id, name, owner_id FROM workspace")
    ).mappings():
        identifier = str(
            uuid5(
                NAMESPACE_URL,
                json.dumps(["resource-project-root", space["tenant_id"], space["id"]]),
            )
        )
        existing = list(
            conn.execute(sa.select(projects).where(projects.c.space_id == space["id"])).mappings()
        )
        prior_root = next((row for row in existing if row["id"] == identifier), None)
        if prior_root is None:
            assignments = [
                {**ref, "project_id": row["id"]} for row in existing for ref in row["resources"]
            ]
            conn.execute(
                projects.insert().values(
                    id=identifier,
                    tenant_id=space["tenant_id"],
                    space_id=space["id"],
                    name=space["name"],
                    description="",
                    parent_id=None,
                    directory="",
                    workspace_id=identifier,
                    revision=1,
                    resources=assignments,
                    history_resources=[],
                    created_by=space["owner_id"],
                )
            )
        else:
            conn.execute(
                projects.update()
                .where(projects.c.id == identifier)
                .values(
                    parent_id=None,
                    directory="",
                )
            )
        for row in existing:
            if row["id"] == identifier:
                continue
            conn.execute(
                projects.update()
                .where(projects.c.id == row["id"])
                .values(
                    parent_id=identifier,
                    directory=f"projects/legacy-{row['id']}/",
                )
            )


def downgrade() -> None:

    op.execute("""
        DO $project_tree_guard$
        BEGIN
            LOCK TABLE resource_project IN ACCESS EXCLUSIVE MODE;
            IF EXISTS (
                SELECT 1 FROM resource_project
                WHERE parent_id IS NOT NULL
                  AND directory <> 'projects/legacy-' || id || '/'
            ) THEN
                RAISE EXCEPTION '存在新项目目录，不能无损降级；请先备份并保留 0118 版本';
            END IF;
        END
        $project_tree_guard$;
    """)

    op.drop_index("uq_resource_project_directory", table_name="resource_project")
    op.drop_index("uq_resource_project_root", table_name="resource_project")
    op.drop_constraint("fk_project_parent", "resource_project", type_="foreignkey")
    op.drop_column("resource_project", "directory")
    op.drop_column("resource_project", "parent_id")
