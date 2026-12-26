import json
from collections.abc import Callable
from typing import Any

import sqlalchemy as sa
from alembic import op

revision = "0189_role_redraw"
down_revision = "0188_task_alerts"
branch_labels = None
depends_on = None

OLD_VIEWER = ["reports.view", "reports.use", "models.use", "code.view"]
OLD_EDITOR = [
    *OLD_VIEWER, "reports.create", "reports.edit", "reports.copy", "folders.create", "code.edit",
]  # fmt: skip
NEW_VIEWER = [
    "reports.view", "reports.use", "reports.create", "reports.edit", "reports.copy",
    "folders.create", "models.use", "code.edit",
]  # fmt: skip
OLD_BUILDER = [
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
    "connections.view", "connections.use", "code.edit", "rowpolicy.manage", "rowpolicy.bind",
    "portal.edit", "alerts.edit",
]  # fmt: skip
SPACE_ADMIN = [
    "access.manage", "alerts.edit", "code.admin", "code.edit", "code.review", "code.view",
    "connections.create", "connections.delete", "connections.edit", "connections.manage",
    "connections.preview", "connections.share", "connections.use", "connections.view",
    "credentials.create", "credentials.delete", "credentials.edit", "credentials.manage",
    "credentials.reveal", "credentials.share", "credentials.use", "credentials.view",
    "datasets.create", "datasets.delete", "datasets.edit", "datasets.export", "datasets.manage",
    "datasets.preview", "datasets.publish", "datasets.run", "datasets.schedule", "datasets.use",
    "datasets.view", "folders.create", "folders.delete", "folders.edit", "folders.manage",
    "folders.view", "groups.manage", "members.manage", "models.copy", "models.create",
    "models.delete", "models.edit", "models.export", "models.manage", "models.preview",
    "models.publish", "models.use", "models.view", "portal.edit", "reports.audit", "reports.copy",
    "reports.create", "reports.delete", "reports.edit", "reports.export", "reports.manage",
    "reports.publish", "reports.share", "reports.use", "reports.view", "roles.manage",
    "rowpolicy.bind", "rowpolicy.manage", "tables.create", "tables.delete", "tables.edit",
    "tables.export", "tables.manage", "tables.preview", "tables.use", "tables.view",
    "variables.create", "variables.delete", "variables.edit", "variables.manage",
    "variables.use", "variables.view", "workflows.copy", "workflows.create", "workflows.delete",
    "workflows.edit", "workflows.export", "workflows.manage", "workflows.publish",
    "workflows.run", "workflows.schedule", "workflows.view",
]  # fmt: skip

VIEWER_NAME = ("报表查看人员", "报表用户")
EDITOR_NAME = "报表编辑员"
SPACE_ADMIN_NAME = "空间管理员"
VIEWER_DESC = (
    "看已发布的报表、自己查数、用 AI 助手出分析并分享；不能改报表，也不能下载数据",
    "看报表、自己查数、用 AI 工作台分析，新建报表和 PPT，改、删自己做的；"
    "看不到数据集，不能改别人的报表，也不能下载数据",
)
EDITOR_DESC = "改报表并保存到自己的草稿；发布时按空间的规则直接发布或申请发布，由有批准权的人批准"
ADMIN_DESC = (
    "批准并发布别人的申请，决定共享给谁、允不允许另存副本；空间设置允许时可以直接发布自己的修改",
    "改、删别人的报表，整理报表中心，批准并发布别人的申请，决定共享给谁；看不到数据集",
)
SPACE_ADMIN_DESC = (
    "空间里的事都能管：成员、角色、授权，数据和报表，使用和共享连接；不能删除或转让空间"
)
GATED = ("datasets", "tables", "workflows")


def _same(alias: str, param: str) -> str:

    return (
        f"{alias}.actions @> CAST(:{param} AS jsonb) AND CAST(:{param} AS jsonb) @> {alias}.actions"
    )


def _seed_everywhere(
    execute: Callable[..., Any], system: str, name: str, description: str, actions: list[str]
) -> None:

    execute(
        sa.text(
            "INSERT INTO workspace_role "
            "(space_id, id, name, description, actions, revision, system) "
            "SELECT w.id, gen_random_uuid()::text, :name, :description, "
            "CAST(:actions AS jsonb), 1, :system FROM workspace w ON CONFLICT DO NOTHING"
        ).bindparams(system=system, name=name, description=description, actions=_j(actions))
    )


def _j(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False)


def upgrade_roles(execute: Callable[..., Any]) -> None:

    execute(
        sa.text(
            "UPDATE workspace_role r SET actions = CAST(:new AS jsonb), revision = revision + 1 "
            f"WHERE r.system = 'report_viewer' AND {_same('r', 'old')}"
        ).bindparams(old=_j(OLD_VIEWER), new=_j(NEW_VIEWER))
    )
    execute(
        sa.text(
            "UPDATE workspace_role r SET name = :new WHERE r.system = 'report_viewer' "
            "AND r.name = :old AND NOT EXISTS (SELECT 1 FROM workspace_role o "
            "WHERE o.space_id = r.space_id AND o.name = :new)"
        ).bindparams(old=VIEWER_NAME[0], new=VIEWER_NAME[1])
    )
    for system, (old, new) in (("report_viewer", VIEWER_DESC), ("report_admin", ADMIN_DESC)):
        execute(
            sa.text(
                "UPDATE workspace_role SET description = :new "
                "WHERE system = :system AND description = :old"
            ).bindparams(system=system, old=old, new=new)
        )

    pair = (
        "FROM workspace_role e JOIN workspace_role v ON v.space_id = e.space_id "
        "AND v.system = 'report_viewer' "
        f"WHERE e.system = 'report_editor' AND {_same('e', 'editor')} AND {_same('v', 'viewer')}"
    )
    params = {"editor": _j(OLD_EDITOR), "viewer": _j(NEW_VIEWER)}
    for table, who in (("workspace_member_role", "user_id"), ("workspace_group_role", "group_id")):
        execute(
            sa.text(
                f"INSERT INTO {table} (space_id, {who}, role_id) "
                f"SELECT a.space_id, a.{who}, v.id FROM {table} a "
                "JOIN workspace_role e ON e.space_id = a.space_id AND e.id = a.role_id "
                "JOIN workspace_role v ON v.space_id = a.space_id AND v.system = 'report_viewer' "
                f"WHERE e.system = 'report_editor' AND {_same('e', 'editor')} "
                f"AND {_same('v', 'viewer')} ON CONFLICT DO NOTHING"
            ).bindparams(**params)
        )
    execute(
        sa.text(
            "DELETE FROM workspace_role d USING (SELECT e.space_id, e.id "
            f"{pair}) m WHERE d.space_id = m.space_id AND d.id = m.id"
        ).bindparams(**params)
    )
    execute(sa.text("UPDATE workspace_role SET system = NULL WHERE system = 'report_editor'"))

    execute(
        sa.text(
            "UPDATE workspace_role r SET actions = r.actions || CAST(:add AS jsonb), "
            "revision = revision + 1 "
            f"WHERE r.system IN ('data_analyst', 'data_engineer') AND {_same('r', 'old')}"
        ).bindparams(old=_j(OLD_BUILDER), add=_j(["workflows.view"]))
    )

    _seed_everywhere(execute, "space_admin", SPACE_ADMIN_NAME, SPACE_ADMIN_DESC, SPACE_ADMIN)

    for module in GATED:
        view = f"{module}.view"
        for table, bump in (
            ("workspace_role", ", revision = revision + 1"),
            ("workspace_member", ""),
        ):
            execute(
                sa.text(
                    f"UPDATE {table} SET actions = actions || CAST(:add AS jsonb){bump} "
                    "WHERE NOT actions ? :view AND EXISTS (SELECT 1 FROM "
                    "jsonb_array_elements_text(actions) a WHERE a LIKE :prefix)"
                ).bindparams(add=_j([view]), view=view, prefix=f"{module}.%")
            )


def downgrade_roles(execute: Callable[..., Any]) -> None:
    execute(sa.text("DELETE FROM workspace_role WHERE system = 'space_admin'"))
    execute(
        sa.text(
            "UPDATE workspace_role r SET actions = r.actions - 'workflows.view', "
            "revision = revision + 1 "
            f"WHERE r.system IN ('data_analyst', 'data_engineer') AND {_same('r', 'new')}"
        ).bindparams(new=_j([*OLD_BUILDER, "workflows.view"]))
    )
    for system, (old, new) in (("report_viewer", VIEWER_DESC), ("report_admin", ADMIN_DESC)):
        execute(
            sa.text(
                "UPDATE workspace_role SET description = :old "
                "WHERE system = :system AND description = :new"
            ).bindparams(system=system, old=old, new=new)
        )
    execute(
        sa.text(
            "UPDATE workspace_role r SET name = :old WHERE r.system = 'report_viewer' "
            "AND r.name = :new AND NOT EXISTS (SELECT 1 FROM workspace_role o "
            "WHERE o.space_id = r.space_id AND o.name = :old)"
        ).bindparams(old=VIEWER_NAME[0], new=VIEWER_NAME[1])
    )
    execute(
        sa.text(
            "UPDATE workspace_role r SET actions = CAST(:old AS jsonb), revision = revision + 1 "
            f"WHERE r.system = 'report_viewer' AND {_same('r', 'new')}"
        ).bindparams(old=_j(OLD_VIEWER), new=_j(NEW_VIEWER))
    )
    _seed_everywhere(execute, "report_editor", EDITOR_NAME, EDITOR_DESC, OLD_EDITOR)


def upgrade() -> None:
    upgrade_roles(op.get_bind().execute)


def downgrade() -> None:
    downgrade_roles(op.get_bind().execute)
