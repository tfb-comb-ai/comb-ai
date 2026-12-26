from __future__ import annotations

from uuid import NAMESPACE_URL, uuid5

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.authorization import CAPABILITIES
from db.authorization_models import SpaceRole

_VIEWER = [
    "reports.view",
    "reports.use",
    "reports.create",
    "reports.edit",
    "reports.copy",
    "folders.create",
    "models.use",
    "code.edit",
]
_ADMIN = [
    *_VIEWER,
    "code.view",
    "reports.delete",
    "reports.publish",
    "reports.share",
    "reports.manage",
    "reports.audit",
    "folders.edit",
    "folders.delete",
    "folders.manage",
    "code.review",
    "portal.edit",
]


CONNECTION_UPKEEP = [
    "connections.preview",
    "connections.create",
    "connections.edit",
    "connections.delete",
    "credentials.view",
    "credentials.use",
    "credentials.create",
    "credentials.edit",
    "credentials.delete",
]
_BUILDER = [
    f"{module}.{action}"
    for module, actions in {
        "reports": "view use create edit delete publish share copy export manage",
        "folders": "view create edit delete manage",
        "models": "view use preview create edit delete publish copy export manage",
        "datasets": "view use preview create edit delete run publish schedule export manage",
        "tables": "view use preview create edit delete export manage",
    }.items()
    for action in actions.split()
] + [
    "connections.view",
    "connections.use",
    *CONNECTION_UPKEEP,
    "code.edit",
    "rowpolicy.manage",
    "rowpolicy.bind",
    "portal.edit",
    "alerts.edit",
    "workflows.view",
]


_SPACE_ADMIN = sorted(CAPABILITIES)


PRESETS: dict[str, tuple[str, list[str]]] = {
    "report_viewer": ("报表用户", _VIEWER),
    "report_admin": ("报表管理员", _ADMIN),
    "data_analyst": ("数据分析师", _BUILDER),
    "data_engineer": ("数仓开发", _BUILDER),
    "space_admin": ("空间管理员", _SPACE_ADMIN),
}
DESCRIPTIONS = {
    "report_viewer": (
        "看报表、自己查数、用 AI 工作台分析，新建报表和 PPT，改、删自己做的；"
        "看不到数据集，不能改别人的报表，也不能下载数据"
    ),
    "report_admin": (
        "改、删别人的报表，整理报表中心，批准并发布别人的申请，决定共享给谁；看不到数据集"
    ),
    "data_analyst": (
        "从数据集、模型到报表都能做：预览和运行数据集、上线、设置定时刷新；不能管理空间成员和权限"
    ),
    "data_engineer": (
        "管数据集和表资产：预览和运行数据集、上线、设置定时刷新，也能改模型和报表；"
        "不能管理空间成员和权限"
    ),
    "space_admin": (
        "空间里的事都能管：成员、角色、授权，数据和报表，使用和共享连接；不能删除或转让空间"
    ),
}


def seed(session: Session, space_id: str) -> None:

    for key, (name, actions) in PRESETS.items():
        session.execute(
            insert(SpaceRole)
            .values(
                space_id=space_id,
                id=str(uuid5(NAMESPACE_URL, f"preset-role:{space_id}:{key}")),
                name=name,
                description=DESCRIPTIONS[key],
                actions=actions,
                revision=1,
                system=key,
            )
            .on_conflict_do_nothing()
        )
    session.flush()
