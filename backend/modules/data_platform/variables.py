from __future__ import annotations

import re
from collections.abc import Callable, Collection, Iterable
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    not_found,
)
from contracts.variable import VariableGroupSave, VariableSave
from db.variable_models import Variable, VariableGroup

PREFIX = "var"
_REF = re.compile(r"\{\{\s*" + PREFIX + r"\s*\.\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}")

_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_DATETIME = re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?")


def referenced(text: str) -> set[str]:

    return set(_REF.findall(text))


def substitute(text: str, lookup: Callable[[str], str]) -> str:

    return _REF.sub(lambda m: str(lookup(m.group(1))), text)


def check_value(spec: VariableSave) -> None:

    value = spec.value
    if not value:
        return
    if spec.type == "text":
        if spec.max_length is not None and len(value) > spec.max_length:
            raise InvalidRequestError(
                f"值超过声明的长度上限 {spec.max_length}", code=ErrorCode.INVALID_REQUEST
            )
    elif spec.type == "number":
        try:
            float(value)
        except ValueError:
            raise InvalidRequestError(
                "数值类型的值必须是数字", code=ErrorCode.INVALID_REQUEST
            ) from None
    elif spec.type == "decimal":
        try:
            Decimal(value)
        except InvalidOperation:
            raise InvalidRequestError(
                "decimal 类型的值必须是十进制数；金额类变量不要用 number",
                code=ErrorCode.INVALID_REQUEST,
            ) from None
    elif spec.type == "boolean":
        if value.lower() not in {"true", "false"}:
            raise InvalidRequestError("布尔值只能是 true 或 false", code=ErrorCode.INVALID_REQUEST)
    elif spec.type == "date":
        if not _DATE.match(value):
            raise InvalidRequestError("日期格式是 YYYY-MM-DD", code=ErrorCode.INVALID_REQUEST)
    elif spec.type == "datetime":
        if not _DATETIME.match(value):
            raise InvalidRequestError(
                "时间格式是 YYYY-MM-DD HH:MM[:SS]", code=ErrorCode.INVALID_REQUEST
            )
    elif spec.type == "enum":
        if not spec.choices:
            raise InvalidRequestError("枚举类型必须给候选值", code=ErrorCode.INVALID_REQUEST)
        if value not in spec.choices:
            raise InvalidRequestError(
                f"值不在候选里：{'、'.join(spec.choices)}", code=ErrorCode.INVALID_REQUEST
            )


def visible_groups(
    session: Session, *, tenant_id: str, user_id: str, space_ids: Collection[str] = ()
) -> list[VariableGroup]:

    return list(
        session.scalars(
            select(VariableGroup)
            .where(
                VariableGroup.tenant_id == tenant_id,
                (VariableGroup.scope == "system")
                | ((VariableGroup.scope == "personal") & (VariableGroup.owner_id == user_id))
                | ((VariableGroup.scope == "space") & (VariableGroup.owner_id.in_(space_ids))),
            )
            .order_by(VariableGroup.scope, VariableGroup.name)
        )
    )


def can_edit(
    group: VariableGroup, *, user_id: str, is_admin: bool, space_ids: Collection[str] = ()
) -> bool:
    if group.scope == "system":
        return is_admin
    if group.scope == "space":
        return is_admin and group.owner_id in space_ids
    return group.owner_id == user_id


def save_group(
    session: Session,
    spec: VariableGroupSave,
    *,
    tenant_id: str,
    user_id: str,
    is_admin: bool,
    group_id: str | None = None,
    space_ids: Collection[str] = (),
) -> VariableGroup:
    if spec.scope == "system" and not is_admin:
        raise ForbiddenError("只有管理员能维护全局变量组")
    if spec.scope == "space":
        if not is_admin:
            raise ForbiddenError("只有管理员能维护空间变量组")
        if not spec.space_id or spec.space_id not in space_ids:
            raise not_found(ErrorCode.SOURCE_NOT_FOUND, "空间不存在或不可访问")
    owner = {"system": "", "personal": user_id, "space": spec.space_id or ""}[spec.scope]
    if group_id is None:
        group = VariableGroup(tenant_id=tenant_id, scope=spec.scope, owner_id=owner)
        session.add(group)
    else:
        group = require_group(
            session, group_id, tenant_id=tenant_id, user_id=user_id, space_ids=space_ids
        )
        if not can_edit(group, user_id=user_id, is_admin=is_admin, space_ids=space_ids):
            raise ForbiddenError("没有修改这个变量组的权限")

        if spec.scope != group.scope or (spec.scope == "space" and owner != group.owner_id):
            raise InvalidRequestError(
                "不能修改作用域或所属空间；请新建一个组再迁移变量", code=ErrorCode.INVALID_REQUEST
            )
    group.name = spec.name
    group.description = spec.description
    group.updated_at = datetime.now(timezone.utc)
    _flush(session, "同一范围里已经有同名变量组")
    return group


def require_group(
    session: Session,
    group_id: str,
    *,
    tenant_id: str,
    user_id: str,
    space_ids: Collection[str] = (),
) -> VariableGroup:
    group = session.get(VariableGroup, group_id)
    if group is None or group.tenant_id != tenant_id:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "变量组不存在或不可访问")

    if (group.scope == "personal" and group.owner_id != user_id) or (
        group.scope == "space" and group.owner_id not in space_ids
    ):
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "变量组不存在或不可访问")
    return group


def delete_group(
    session: Session,
    group_id: str,
    *,
    tenant_id: str,
    user_id: str,
    is_admin: bool,
    space_ids: Collection[str] = (),
) -> None:
    group = require_group(
        session, group_id, tenant_id=tenant_id, user_id=user_id, space_ids=space_ids
    )
    if not can_edit(group, user_id=user_id, is_admin=is_admin, space_ids=space_ids):
        raise ForbiddenError("没有删除这个变量组的权限")
    session.delete(group)


def visible_variables(
    session: Session, *, tenant_id: str, user_id: str, space_ids: Collection[str] = ()
) -> list[tuple[Variable, VariableGroup]]:
    groups = {
        g.id: g
        for g in visible_groups(session, tenant_id=tenant_id, user_id=user_id, space_ids=space_ids)
    }
    if not groups:
        return []
    rows = session.scalars(
        select(Variable).where(Variable.group_id.in_(groups)).order_by(Variable.name)
    )
    return [(row, groups[row.group_id]) for row in rows]


def save_variable(
    session: Session,
    group_id: str,
    spec: VariableSave,
    *,
    tenant_id: str,
    user_id: str,
    is_admin: bool,
    variable_id: str | None = None,
    space_ids: Collection[str] = (),
) -> Variable:
    group = require_group(
        session, group_id, tenant_id=tenant_id, user_id=user_id, space_ids=space_ids
    )
    if not can_edit(group, user_id=user_id, is_admin=is_admin, space_ids=space_ids):
        raise ForbiddenError("没有修改这个变量组的权限")
    check_value(spec)
    if variable_id is None:
        row = Variable(group_id=group.id)
        session.add(row)
    else:
        existing = session.get(Variable, variable_id)
        if existing is None or existing.group_id != group.id:
            raise not_found(ErrorCode.SOURCE_NOT_FOUND, "变量不存在")
        row = existing
    row.name = spec.name
    row.label_zh = spec.label_zh
    row.label_en = spec.label_en
    row.description = spec.description
    row.type = spec.type
    row.value = spec.value
    row.max_length = spec.max_length
    row.choices = list(spec.choices)
    row.updated_at = datetime.now(timezone.utc)
    _flush(session, f"这个组里已经有叫「{spec.name}」的变量")
    return row


def delete_variable(
    session: Session,
    variable_id: str,
    *,
    tenant_id: str,
    user_id: str,
    is_admin: bool,
    space_ids: Collection[str] = (),
) -> None:
    row = session.get(Variable, variable_id)
    if row is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "变量不存在")
    group = require_group(
        session, row.group_id, tenant_id=tenant_id, user_id=user_id, space_ids=space_ids
    )
    if not can_edit(group, user_id=user_id, is_admin=is_admin, space_ids=space_ids):
        raise ForbiddenError("没有删除这个变量的权限")
    session.delete(row)


_NEARNESS = {"personal": 0, "space": 1, "system": 2}


def resolve(session: Session, ids: Iterable[str], *, space_id: str | None = None) -> dict[str, str]:

    wanted = {i for i in ids if i}
    if not wanted:
        return {}
    rows = list(session.scalars(select(Variable).where(Variable.id.in_(wanted))))

    tenant = session.info.get("tenant_id", "default")
    groups = {
        g.id: g
        for g in session.scalars(
            select(VariableGroup).where(
                VariableGroup.id.in_({r.group_id for r in rows}), VariableGroup.tenant_id == tenant
            )
        )
    }
    rows = [r for r in rows if r.group_id in groups]

    for row in rows:
        group = groups[row.group_id]
        if group.scope == "space" and group.owner_id != (space_id or ""):
            raise ForbiddenError(
                f"变量「{row.name}」属于另一个空间的变量组（{group.name}），当前作用域不能使用"
            )
    by_name: dict[str, list[Variable]] = {}
    for row in rows:
        by_name.setdefault(row.name, []).append(row)
    values: dict[str, str] = {}
    for name, candidates in by_name.items():
        nearest = min(_NEARNESS[groups[r.group_id].scope] for r in candidates)
        tied = [r for r in candidates if _NEARNESS[groups[r.group_id].scope] == nearest]
        if len(tied) > 1:
            names = "、".join(f"「{groups[r.group_id].name}」" for r in tied)
            raise InvalidRequestError(
                f"开启了两个都叫「{name}」的变量（组 {names}），请只开启一个，或者给其中一个改名",
                code=ErrorCode.INVALID_CONFIG,
            )
        values[name] = tied[0].value
    return values


def _flush(session: Session, message: str) -> None:
    from sqlalchemy.exc import IntegrityError

    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise ConflictError(message) from exc


__all__ = [
    "PREFIX",
    "substitute",
    "can_edit",
    "check_value",
    "delete_group",
    "delete_variable",
    "referenced",
    "require_group",
    "resolve",
    "save_group",
    "save_variable",
    "visible_groups",
    "visible_variables",
]
