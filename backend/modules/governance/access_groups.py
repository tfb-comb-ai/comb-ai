from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any, Literal
from uuid import uuid4

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from contracts.errors import InvalidQueryError
from db.authorization_models import SpaceGroup, SpaceGroupMember
from db.models import AppUser, SemanticModel
from db.row_policy_models import DataAccessGroup, DataAccessOverride
from modules.cube_gateway import overlay, view_access
from modules.cube_gateway.view_access import (
    contains,
    groups_for,
    override_grant,
    union,
    user_group,
    user_groups,
)

__all__ = [
    "check_members",
    "contains",
    "effective",
    "expanded_users",
    "groups_for",
    "override_users",
    "user_groups",
    "view_groups",
]


def check_members(
    session: Session, tenant: str, space_id: str | None, members: Iterable[Any]
) -> None:

    from contracts.errors import InvalidRequestError

    for member in members:
        if member.kind == "user":
            user = session.get(AppUser, member.id)
            if user is None or user.tenant_id != tenant:
                raise InvalidRequestError(f"账号不存在：{member.id}")
        else:
            if space_id is None:
                raise InvalidRequestError("平台级规则只能点名账号，不能选用户组")
            group = session.get(SpaceGroup, (space_id, member.id))
            if group is None:
                raise InvalidRequestError(f"用户组不在这个空间里：{member.id}")


def expanded_users(
    session: Session, space_id: str, members: Iterable[Mapping[str, Any]]
) -> set[str]:

    users: set[str] = set()
    group_ids: set[str] = set()
    for member in members:
        kind, ident = member.get("kind"), member.get("id")
        if kind == "user" and isinstance(ident, str):
            users.add(ident)
        elif kind == "group" and isinstance(ident, str):
            group_ids.add(ident)
    if group_ids:
        users.update(
            session.scalars(
                select(SpaceGroupMember.user_id).where(
                    SpaceGroupMember.space_id == space_id,
                    SpaceGroupMember.group_id.in_(group_ids),
                )
            )
        )
    return users


def _group_grant(group: DataAccessGroup, item: Mapping[str, Any]) -> dict[str, Any]:
    mode, fields = item.get("field_mode", "all"), list(item.get("fields") or [])
    grant: dict[str, Any] = {
        "group": group.id,
        "includes": fields if mode == "include" else "*",
        "excludes": fields if mode == "exclude" else [],
    }
    if item.get("masked"):
        grant["masked"] = sorted(set(item["masked"]))
    return grant


def _groups(session: Session, tenant: str, space_id: str) -> list[DataAccessGroup]:
    return list(
        session.scalars(
            select(DataAccessGroup).where(
                DataAccessGroup.tenant_id == tenant, DataAccessGroup.space_id == space_id
            )
        )
    )


def _overrides(
    session: Session, tenant: str, space_id: str, model: str, user_id: str | None = None
) -> list[DataAccessOverride]:
    query = select(DataAccessOverride).where(
        DataAccessOverride.tenant_id == tenant,
        DataAccessOverride.space_id == space_id,
        DataAccessOverride.model == model,
    )
    if user_id is not None:
        query = query.where(DataAccessOverride.user_id == user_id)
    return list(session.scalars(query))


def _override_dict(row: DataAccessOverride) -> dict[str, Any]:
    return {
        "field_mode": row.field_mode,
        "fields": list(row.fields or []),
        "masked": list(row.masked or []),
        "denied": row.denied,
    }


def effective(
    session: Session,
    tenant: str,
    space_id: str,
    model: str,
    user_id: str,
    groups: list[DataAccessGroup] | None = None,
) -> dict[str, dict[str, Any]]:

    groups = groups if groups is not None else _groups(session, tenant, space_id)
    mine = user_groups(session, space_id, user_id)
    by_view: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for group in groups:
        if not contains(group.members or [], user_id, mine):
            continue
        for item in group.views or []:
            if item.get("model") == model:
                by_view.setdefault(str(item.get("view")), []).append(
                    (group.id, _group_grant(group, item))
                )
    out: dict[str, dict[str, Any]] = {}
    for view, pairs in by_view.items():
        out[view] = {
            "grant": union(grant for _, grant in pairs),
            "source": "groups",
            "groups": sorted(g for g, _ in pairs),
            "override_id": None,
        }
    for row in _overrides(session, tenant, space_id, model, user_id):
        out[row.view] = {
            "grant": override_grant(_override_dict(row)),
            "source": "override",
            "groups": out.get(row.view, {}).get("groups", []),
            "override_id": row.id,
            "group_grant": out.get(row.view, {}).get("grant"),
        }
    return out


def view_groups(
    session: Session, tenant: str, space_id: str | None, model: str
) -> dict[str, list[dict[str, Any]]]:

    if space_id is None:
        return {}
    groups = _groups(session, tenant, space_id)
    out: dict[str, list[dict[str, Any]]] = {}
    for group in groups:
        for item in group.views or []:
            if item.get("model") != model:
                continue
            out.setdefault(str(item.get("view")), []).append(_group_grant(group, item))
    for user_id in sorted({row.user_id for row in _overrides(session, tenant, space_id, model)}):
        name = user_group(space_id, user_id, model)
        for view, found in effective(session, tenant, space_id, model, user_id, groups).items():
            if found["grant"] is not None:
                out.setdefault(view, []).append({"group": name, **found["grant"]})
    return {view: sorted(grants, key=lambda g: g["group"]) for view, grants in out.items()}


def override_users(session: Session, tenant: str, space_id: str) -> set[str]:

    return set(
        session.scalars(
            select(DataAccessOverride.user_id).where(
                DataAccessOverride.tenant_id == tenant, DataAccessOverride.space_id == space_id
            )
        )
    )


def forget_model(session: Session, tenant: str, space_id: str | None, code: str) -> dict[str, Any]:

    from db.code_models import CodeEnvironment, CodeRepo

    if space_id is None:
        return {}
    groups: dict[str, list[Any]] = {}
    for group in _groups(session, tenant, space_id):
        gone = [v for v in group.views or [] if v.get("model") == code]
        if gone:
            group.views = [v for v in group.views or [] if v.get("model") != code]
            group.revision += 1
            groups[group.id] = gone
    overrides = [
        {"user_id": row.user_id, "view": row.view, "id": row.id}
        for row in _overrides(session, tenant, space_id, code)
    ]
    for row in _overrides(session, tenant, space_id, code):
        session.delete(row)
    choices: dict[str, Any] = {}
    for env in session.scalars(
        select(CodeEnvironment)
        .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
        .where(CodeRepo.space_id == space_id, CodeEnvironment.change_id.is_(None))
    ):
        if code in (env.row_policies or {}):
            rest = dict(env.row_policies)
            choices[env.name] = rest.pop(code)
            env.row_policies = rest
    session.flush()
    found = {"groups": groups, "overrides": overrides, "row_policies": choices}
    return found if any(found.values()) else {}


def _named_items(
    session: Session, tenant: str, space_id: str, code: str
) -> list[tuple[str, str, str, dict[str, Any]]]:

    out: list[tuple[str, str, str, dict[str, Any]]] = []
    for group in _groups(session, tenant, space_id):
        for item in group.views or []:
            if item.get("model") == code:
                out.append(("group", group.id, group.name, item))
    rows = _overrides(session, tenant, space_id, code)
    names = (
        {
            u.id: (u.display_name or u.code or u.id)
            for u in session.scalars(
                select(AppUser).where(AppUser.id.in_({r.user_id for r in rows}))
            )
        }
        if rows
        else {}
    )
    for row in rows:
        item = {
            "view": row.view,
            "fields": list(row.fields or []),
            "masked": list(row.masked or []),
        }
        out.append(("override", row.id, names.get(row.user_id, row.user_id), item))
    return out


def refs(
    session: Session,
    tenant: str,
    space_id: str,
    code: str,
    after: Mapping[str, set[str]] | None,
    views: Mapping[str, str],
    fields: Mapping[str, Mapping[str, str]],
) -> list[dict[str, Any]]:

    out: list[dict[str, Any]] = []
    for kind, ident, name, item in _named_items(session, tenant, space_id, code):
        view = str(item.get("view"))
        base = {"kind": kind, "id": ident, "name": name, "view": view}
        if after is None:
            out.append({**base, "reason": "model_deleted"})
            continue
        target = views.get(view, view)
        if target not in after:
            out.append({**base, "reason": "view_deleted"})
            continue
        moved = fields.get(target, {})
        used = set(item.get("fields") or []) | set(item.get("masked") or [])
        renamed = {f: moved[f] for f in sorted(used) if f in moved}
        missing = sorted(f for f in used if f not in moved and f not in after[target])
        if target != view or renamed:
            out.append({**base, "reason": "renamed", "to_view": target, "to_fields": renamed})
        if missing:
            out.append({**base, "reason": "fields_deleted", "fields": missing})
    return out


def _rename_item(
    item: dict[str, Any], to_view: str, moved: Mapping[str, str], *, keep: bool
) -> dict[str, Any]:

    def names(values: Any) -> list[str]:
        values = list(values or [])
        new = [moved.get(v, v) for v in values]
        return list(dict.fromkeys([*values, *new] if keep else new))

    return {
        **item,
        "view": to_view,
        "fields": names(item.get("fields")),
        "masked": names(item.get("masked")),
    }


def follow_renames(
    session: Session,
    tenant: str,
    space_id: str,
    code: str,
    views: Mapping[str, str],
    fields: Mapping[str, Mapping[str, str]],
    *,
    settle: bool,
) -> dict[str, Any]:

    if not views and not any(fields.values()):
        return {}
    changed: dict[str, Any] = {}

    def renamed(item: dict[str, Any]) -> dict[str, Any] | None:
        view = str(item.get("view"))
        target = views.get(view, view)
        moved = fields.get(target, {})
        used = set(item.get("fields") or []) | set(item.get("masked") or [])
        if target == view and not used & set(moved):
            return None
        return _rename_item(item, target, moved, keep=not settle)

    for group in _groups(session, tenant, space_id):
        items = list(group.views or [])
        out: list[dict[str, Any]] = []
        for item in items:
            new = renamed(item) if item.get("model") == code else None
            if new is None:
                out.append(item)
            elif new["view"] != item.get("view"):
                if not settle:
                    out.append(item)
                out.append(new)
            else:
                out.append(new)
        seen: dict[tuple[str, str], dict[str, Any]] = {}
        for item in out:
            seen.setdefault((str(item.get("model")), str(item.get("view"))), item)
        deduped = list(seen.values())
        if deduped != items:
            changed.setdefault("groups", {})[group.id] = {"before": items, "after": deduped}
            group.views = deduped
            group.revision += 1
    rows = _overrides(session, tenant, space_id, code)
    taken = {(r.user_id, r.view) for r in rows}
    for row in rows:
        item = {
            "view": row.view,
            "fields": list(row.fields or []),
            "masked": list(row.masked or []),
        }
        new = renamed(item)
        if new is None:
            continue
        before = dict(item)
        if new["view"] != row.view:
            if not settle:
                if (row.user_id, new["view"]) not in taken:
                    taken.add((row.user_id, new["view"]))
                    session.add(
                        DataAccessOverride(
                            id=f"dao_{uuid4().hex[:16]}",
                            tenant_id=row.tenant_id,
                            space_id=row.space_id,
                            user_id=row.user_id,
                            model=row.model,
                            view=new["view"],
                            field_mode=row.field_mode,
                            fields=new["fields"],
                            masked=new["masked"],
                            denied=row.denied,
                            created_by=row.created_by,
                            updated_by=row.updated_by,
                        )
                    )
            else:
                if (row.user_id, new["view"]) in taken:
                    session.delete(row)
                else:
                    row.view = new["view"]
                    row.fields, row.masked = new["fields"], new["masked"]
                    row.revision += 1
        else:
            row.fields, row.masked = new["fields"], new["masked"]
            row.revision += 1
        changed.setdefault("overrides", []).append(
            {"id": row.id, "user_id": row.user_id, "before": before, "after": new}
        )
    session.flush()
    return changed


def references(session: Session, tenant: str, space_id: str, code: str) -> list[dict[str, str]]:

    return [
        {"kind": kind, "id": ident, "name": name, "view": str(item.get("view"))}
        for kind, ident, name, item in _named_items(session, tenant, space_id, code)
    ]


def models_by_code(
    session: Session, space_id: str, codes: Any = None, *, include_retired: bool = False
) -> dict[str, SemanticModel]:

    query = select(SemanticModel).where(
        SemanticModel.space_id == space_id, SemanticModel.environment_id.is_(None)
    )
    if include_retired:
        query = query.execution_options(include_recycled=True)
    else:
        query = query.where(SemanticModel.deleted_at.is_(None))
    if codes is not None:
        codes = list(codes)
        if not codes:
            return {}
        query = query.where(
            or_(
                *(
                    cond
                    for code in codes
                    for cond in (
                        SemanticModel.id == code,
                        SemanticModel.id.like(f"{code}\\_\\_%"),
                    )
                )
            )
        )
    out: dict[str, SemanticModel] = {}
    for item in session.scalars(query):
        code = view_access.model_code(item.id)
        if code not in out or out[code].deleted_at is not None:
            out[code] = item
    return out


def model_state(row: SemanticModel | None) -> Literal["ok", "model_retired", "model_missing"]:

    if row is None:
        return "model_missing"
    return "model_retired" if row.deleted_at is not None else "ok"


def grant_status(
    models: dict[str, SemanticModel], model: str, view: str, fields: Any, masked: Any
) -> dict[str, Any]:

    found = models.get(model)
    state = model_state(found)
    if found is None:
        return {"status": state, "model_name": "", "view_title": ""}
    draft = found.draft or {}
    native = draft.get("native") or {}
    entry = next((v for v in native.get("views") or [] if v.get("name") == view), None)
    out: dict[str, Any] = {
        "model_name": str(draft.get("name") or model),
        "view_title": str((entry or {}).get("title") or ""),
    }
    if state != "ok":
        return {**out, "status": state}
    if entry is None:
        return {**out, "status": "view_missing"}
    wanted = set(fields or []) | set(masked or [])
    if wanted:
        try:
            exposed = set(overlay.exposed_members(native, view))
        except InvalidQueryError:
            exposed = set()
        missing = sorted(wanted - exposed)
        if missing:
            return {**out, "status": "fields_missing", "missing_fields": missing}
    return {**out, "status": "ok"}


def stale(session: Session, tenant: str, space_id: str) -> list[dict[str, Any]]:

    from db.code_models import CodeEnvironment, CodeRepo

    models = models_by_code(session, space_id, include_retired=True)
    out: list[dict[str, Any]] = []
    for group in _groups(session, tenant, space_id):
        for item in group.views or []:
            model, view = str(item.get("model")), str(item.get("view"))
            found = grant_status(models, model, view, item.get("fields"), item.get("masked"))
            if found["status"] != "ok":
                out.append(
                    {
                        "kind": "group",
                        "id": group.id,
                        "name": group.name,
                        "model": model,
                        "view": view,
                        **found,
                    }
                )
    rows = list(
        session.scalars(
            select(DataAccessOverride).where(
                DataAccessOverride.tenant_id == tenant, DataAccessOverride.space_id == space_id
            )
        )
    )
    people = {
        u.id: u.display_name or u.code
        for u in session.scalars(select(AppUser).where(AppUser.id.in_({r.user_id for r in rows})))
    }
    for row in rows:
        found = grant_status(models, row.model, row.view, row.fields, row.masked)
        if found["status"] != "ok":
            out.append(
                {
                    "kind": "override",
                    "id": row.user_id,
                    "name": people.get(row.user_id) or row.user_id,
                    "model": row.model,
                    "view": row.view,
                    **found,
                }
            )
    env = session.scalar(
        select(CodeEnvironment)
        .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
        .where(
            CodeRepo.space_id == space_id,
            CodeEnvironment.name == "production",
            CodeEnvironment.change_id.is_(None),
        )
    )
    for code in sorted((env.row_policies or {}) if env is not None else {}):
        model_row = models.get(code)
        status = model_state(model_row)
        if status != "ok":
            draft = (model_row.draft if model_row is not None else None) or {}
            out.append(
                {
                    "kind": "row_policy",
                    "id": code,
                    "name": "production",
                    "model": code,
                    "view": "",
                    "status": status,
                    "model_name": str(draft.get("name") or ""),
                }
            )
    return out
