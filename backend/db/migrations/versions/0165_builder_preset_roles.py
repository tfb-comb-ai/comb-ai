import json

import sqlalchemy as sa
from alembic import op

revision = "0165_builder_preset_roles"
down_revision = "0164_code_copy"
branch_labels = None
depends_on = None

_BUILDER = [
    "reports.view", "reports.use", "reports.create", "reports.edit", "reports.delete",
    "reports.publish", "reports.share", "reports.copy", "reports.export", "reports.manage",
    "folders.view", "folders.create", "folders.edit", "folders.delete", "folders.manage",
    "models.view", "models.use", "models.preview", "models.create", "models.edit",
    "models.delete", "models.publish", "models.copy", "models.export", "models.manage",
    "datasets.view", "datasets.use", "datasets.preview", "datasets.create", "datasets.edit",
    "datasets.delete", "datasets.run", "datasets.publish", "datasets.schedule",
    "datasets.export", "datasets.manage",
    "tables.view", "tables.use", "tables.preview", "tables.create", "tables.edit",
    "tables.delete", "tables.export", "tables.manage",
    "connections.view", "connections.use", "code.edit",
]  # fmt: skip
PRESETS = [
    {
        "system": "data_analyst",
        "name": "数据分析师",
        "description": "从数据集、模型到报表都能做：预览和运行数据集、上线、设置定时刷新；"
        "不能管理空间成员和权限",
        "actions": _BUILDER,
    },
    {
        "system": "data_engineer",
        "name": "数仓开发",
        "description": "管数据集和表资产：预览和运行数据集、上线、设置定时刷新，也能改模型和报表；"
        "不能管理空间成员和权限",
        "actions": _BUILDER,
    },
]

BACKFILL = sa.text(
    """
    INSERT INTO workspace_role (space_id, id, name, description, actions, revision, system)
    SELECT w.id, gen_random_uuid()::text, p.name, p.description, p.actions, 1, p.system
    FROM workspace w
    CROSS JOIN (
        SELECT * FROM jsonb_to_recordset(CAST(:presets AS jsonb))
            AS x(system text, name text, description text, actions jsonb)
    ) AS p
    ON CONFLICT DO NOTHING
    """
)


def upgrade() -> None:

    op.execute(BACKFILL.bindparams(presets=json.dumps(PRESETS, ensure_ascii=False)))


def downgrade() -> None:
    systems = "('data_analyst', 'data_engineer')"
    op.execute(
        "DELETE FROM workspace_member_role WHERE (space_id, role_id) IN "
        f"(SELECT space_id, id FROM workspace_role WHERE system IN {systems})"
    )
    op.execute(f"DELETE FROM workspace_role WHERE system IN {systems}")
