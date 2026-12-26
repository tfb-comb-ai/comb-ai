import json
import re

import sqlalchemy as sa
from alembic import op

revision = "0049_compat_collections"
down_revision = "0048_dataset_collection"
branch_labels = None
depends_on = None

_IDENTIFIER = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def upgrade() -> None:
    op.alter_column("dataset_collection", "id", type_=sa.String(128))

    if op.get_context().as_sql:
        return

    connection = op.get_bind()
    rows = connection.execute(
        sa.text("SELECT id, name, description, space_id, domain_id, tenant_id FROM table_asset")
    ).fetchall()

    bad_ids = [row.id for row in rows if not _IDENTIFIER.fullmatch(row.id)]
    if bad_ids:
        raise RuntimeError(f"以下表资产 id 不是合法的标识符，不能生成兼容集合的表入口: {bad_ids}")

    for row in rows:
        draft = {
            "id": f"ds_{row.id}",
            "name": row.name,
            "description": row.description or "",
            "space_id": row.space_id,
            "domain_id": row.domain_id,
            "folder_id": None,
            "tags": [],
            "tables": [
                {
                    "id": row.id,
                    "name": row.name,
                    "description": "",
                    "source": {"kind": "table_asset", "table_asset_id": row.id},
                }
            ],
        }
        connection.execute(
            sa.text(
                "INSERT INTO dataset_collection "
                "(id, tenant_id, space_id, draft, draft_revision, "
                " published_revision, published_draft, created_by, updated_by) "
                "VALUES (:id, :tenant, :space, :draft, 1, 1, :draft, 'system', 'system') "
                "ON CONFLICT (id) DO NOTHING"
            ),
            {
                "id": f"ds_{row.id}",
                "tenant": row.tenant_id,
                "space": row.space_id,
                "draft": json.dumps(draft, ensure_ascii=False),
            },
        )


def downgrade() -> None:

    op.get_bind().execute(
        sa.text("DELETE FROM dataset_collection WHERE id LIKE 'ds!_%' ESCAPE '!'")
    )
    op.alter_column("dataset_collection", "id", type_=sa.String(64))
