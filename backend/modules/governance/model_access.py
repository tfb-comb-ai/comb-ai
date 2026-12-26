from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from contracts.row_policy import choice_rules
from contracts.semantic_model import (
    ModelDataAccess,
    ModelRowAccess,
    ModelViewAccess,
    RowScopeRule,
    ViewAccessItem,
)
from modules.cube_gateway import execution
from modules.governance.row_policy import rule_values
from modules.governance.tokens import Principal

NAME = "cube_my_access"
TOOL = {
    "name": NAME,
    "description": (
        "Show your own data permissions on a semantic model: row permissions (which member "
        "filters rows, how many values you have; none = no data for you) and view / field "
        "permissions (enabled, usable views, all or some fields, masked count). Use it when "
        "cube_query returns 0 rows or a view / field is missing, then tell the user what to ask "
        "the space admin. Read-only; no data rows."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "model_id": {"type": "string", "maxLength": 128, "description": "Semantic model id"},
        },
        "required": ["model_id"],
        "additionalProperties": False,
    },
}

NO_VALUES = (
    "行权限：权限表里没有你的行（或你的账号对不上权限表的人员列），所以这个模型对你没有数据；"
    "请找空间管理员把你加进行权限的权限表"
)

NO_VALUES_EN = (
    "Row permissions: the permission table has no row for you (or your account does not match "
    "its person column), so this model has no data for you; ask the space admin to add you"
)


def _rules(
    session: Session, principal: Principal, choice: dict[str, Any], artifact: Any
) -> list[RowScopeRule]:

    out: list[RowScopeRule] = []
    for policy_id, member in choice_rules(choice):
        values = rule_values(
            session,
            artifact,
            policy_id,
            member,
            tenant=principal.tenant_id,
            actor=principal.actor_id,
            actor_type=principal.actor_type,
        )
        if not isinstance(values, list):
            out.append(RowScopeRule(member=member, scope="all"))
        else:
            out.append(
                RowScopeRule(
                    member=member, scope="values" if values else "none", values=len(values)
                )
            )
    return out


def _summary(rows: ModelRowAccess, views: ModelViewAccess) -> str:
    parts: list[str] = []
    if rows.mode == "unrestricted":
        parts.append("行权限：不受限，看全部的行")
    elif any(r.scope == "none" for r in rows.rules):
        parts.append(NO_VALUES)
    elif all(r.scope == "all" for r in rows.rules):
        parts.append("行权限：你看全部的行")
    else:
        parts.append(
            "行权限：按 "
            + "、".join(
                f"{r.member}（{r.values} 个取值）" for r in rows.rules if r.scope == "values"
            )
            + " 筛"
        )
    if not views.enabled:
        parts.append("视图与字段权限：没开，所有视图和字段都能用")
    else:
        hidden = [v.view for v in views.views if not v.visible]
        partial = [v.view for v in views.views if v.visible and v.fields == "partial"]
        masked = sum(v.masked for v in views.views if v.visible)
        line = "视图与字段权限：开了（按访问组控制）"
        if hidden:
            line += f"；视图 {'、'.join(hidden)} 你用不了（不在能用它的访问组里，请找空间管理员）"
        if partial:
            line += f"；视图 {'、'.join(partial)} 你只能用部分字段"
        if masked:
            line += f"；有 {masked} 个字段对你脱敏（能查、值为空）"
        if not hidden and not partial and not masked:
            line += "；你能用全部视图和字段"
        parts.append(line)
    return "。".join(parts) + "。"


def report(session: Session, principal: Principal, model_id: str) -> ModelDataAccess:
    choice, access, artifact = execution.access_report(session, model_id)
    rules = _rules(session, principal, choice, artifact)
    rows = ModelRowAccess(mode="rules" if rules else "unrestricted", rules=rules)
    views = ModelViewAccess(
        enabled=bool(access["enabled"]),
        views=[ViewAccessItem.model_validate(item) for item in access["views"]],
    )
    return ModelDataAccess(model_id=model_id, rows=rows, views=views, summary=_summary(rows, views))


def row_scope_for_empty(
    session: Session, principal: Principal, model_id: str
) -> dict[str, Any] | None:

    choice, _, artifact = execution.access_report(session, model_id)
    rules = _rules(session, principal, choice, artifact)
    if any(rule.scope == "none" for rule in rules):
        return {"reason": "row_policy_no_values", "message": NO_VALUES_EN}
    return None


def call(
    session: Session, principal: Principal, arguments: dict[str, Any], *, space_id: str | None
) -> dict[str, Any]:
    extra = set(arguments) - {"model_id"}
    if extra:
        raise InvalidRequestError(f"Unknown arguments: {', '.join(sorted(extra))}")
    model_id = arguments.get("model_id")
    if not isinstance(model_id, str) or not model_id.strip():
        raise InvalidRequestError("model_id must be a semantic model id (from cube_list_models)")
    return report(session, principal, model_id.strip()).model_dump()
