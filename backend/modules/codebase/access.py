from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy.orm import Session

from contracts.authorization import RESOURCE_MODULES, ResourceKind
from contracts.errors import AppError, ForbiddenError
from modules.codebase import instances
from modules.codebase.codecs import PRODUCTION, REPORT_KINDS, report_id
from modules.governance import authorization, spaces
from modules.governance.tokens import Principal

_RESOURCE: dict[str, ResourceKind] = {
    "model": "model",
    "dataset": "collection",
    "table": "table",
    "workflow": "workflow",
}
_LABEL = {
    "dataset": "数据集",
    "model": "模型",
    "chart": "图表",
    "dashboard": "看板",
    "dataapp": "数据应用",
    "graphic": "可视化图表",
    "perspective": "透视表",
    "table": "表资产",
    "workflow": "工作流",
    "script": "脚本",
}


def denied(
    session: Session,
    principal: Principal,
    space: object,
    items: Iterable[tuple[str, str, str]],
) -> list[str]:

    if principal.is_admin or authorization.acts_as_owner(principal, space):  # type: ignore[arg-type]
        return []
    granted = set(spaces.permissions(session, principal, space))  # type: ignore[arg-type]
    space_id: str = space.id  # type: ignore[attr-defined]
    out: list[str] = []
    for kind, code, status in items:
        if kind == "metrics":
            kind, status = "model", "modified"
        label = f"{_LABEL.get(kind, kind)} {code}"
        if kind == "script":
            if "workflows.edit" not in granted:
                out.append(f"{label}：{authorization.missing_capability('workflows.edit')}")
            continue
        if kind in REPORT_KINDS:
            resource: ResourceKind = "report"
            rid = report_id(space_id, kind, code)
        elif kind in _RESOURCE:
            resource = _RESOURCE[kind]
            rid = instances.resolve(session, kind, principal.tenant_id, PRODUCTION, space_id, code)
        else:
            continue
        action = "delete" if status == "deleted" else "edit"
        try:
            decisions = authorization.explain_resource(session, principal, resource, rid)
        except AppError:
            decisions = None
        if decisions is None:
            capability = f"{RESOURCE_MODULES[resource]}.create"
            if status != "deleted" and capability not in granted:
                out.append(f"{label}：{authorization.missing_capability(capability)}")
            continue
        decision = next(d for d in decisions if d.action == action)
        if not decision.allowed:
            out.append(f"{label}：{decision.reason or '没有这一项的操作权限'}")
    return out


def require(
    session: Session,
    principal: Principal,
    space: object,
    items: Iterable[tuple[str, str, str]],
) -> None:
    problems = denied(session, principal, space, items)
    if problems:
        raise ForbiddenError("；".join(problems[:5]))
