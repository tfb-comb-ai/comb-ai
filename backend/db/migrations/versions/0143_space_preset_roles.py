import json
from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0143_space_preset_roles"
down_revision = "0142_ai_tenant_policy"
branch_labels = None
depends_on = None

_VIEWER = ["reports.view", "reports.use", "models.use", "code.view"]
_EDITOR = [
    *_VIEWER,
    "reports.create",
    "reports.edit",
    "reports.copy",
    "folders.create",
    "code.edit",
]
_ADMIN = [
    *_EDITOR,
    "reports.delete",
    "reports.publish",
    "reports.share",
    "reports.manage",
    "folders.edit",
    "folders.delete",
    "folders.manage",
    "code.review",
]
PRESETS = [
    (
        "report_viewer",
        "报表查看人员",
        "看已发布的报表、自己查数、用 AI 助手出分析并分享；不能改报表，也不能下载数据",
        _VIEWER,
    ),
    (
        "report_editor",
        "报表编辑员",
        "在变更里改报表并提交审核；评审要有“评审”级，自己批不了自己的变更",
        _EDITOR,
    ),
    ("report_admin", "报表管理员", "评审、合并、部署报表，决定共享给谁、允不允许另存副本", _ADMIN),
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


def backfill(execute: Callable[..., Any]) -> None:

    rows = [
        {"system": key, "name": name, "description": text, "actions": actions}
        for key, name, text, actions in PRESETS
    ]

    execute(BACKFILL.bindparams(presets=json.dumps(rows, ensure_ascii=False)))


def upgrade() -> None:
    op.add_column("workspace_role", sa.Column("system", sa.String(32), nullable=True))
    op.create_index(
        "uq_workspace_role_system",
        "workspace_role",
        ["space_id", "system"],
        unique=True,
        postgresql_where=sa.text("system IS NOT NULL"),
    )
    backfill(op.execute)


def downgrade() -> None:

    op.execute(
        "DELETE FROM workspace_member_role WHERE (space_id, role_id) IN "
        "(SELECT space_id, id FROM workspace_role WHERE system IS NOT NULL)"
    )
    op.execute("DELETE FROM workspace_role WHERE system IS NOT NULL")
    op.drop_index("uq_workspace_role_system", table_name="workspace_role")
    op.drop_column("workspace_role", "system")
