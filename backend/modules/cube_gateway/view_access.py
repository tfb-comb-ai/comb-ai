from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable, Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from db.authorization_models import SpaceGroupMember
from db.row_policy_models import DataAccessGroup, DataAccessOverride

NOBODY = "__shuzi_nobody__"


USER_GROUP_PREFIX = "dag_u_"
_INSTANCE_SUFFIX = re.compile(r"__[0-9a-f]{8}$")


def visible(model: Mapping[str, Any], groups: Iterable[str]) -> set[str]:

    mine = set(groups)
    return {
        str(view.get("name"))
        for view in model.get("views") or []
        if not view.get("access_policy")
        or any(policy.get("group") in mine for policy in view["access_policy"])
    }


def masked_members(model: Mapping[str, Any], groups: Iterable[str]) -> set[str]:

    mine, out = set(groups), set[str]()
    for view in model.get("views") or []:
        policies = [p for p in view.get("access_policy") or [] if p.get("group") in mine]
        for policy in policies:
            masking = (policy.get("member_masking") or {}).get("includes") or []

            for name in masking if isinstance(masking, list) else []:
                full = False
                for other in policies:
                    level = other.get("member_level") or {}
                    includes = level.get("includes", "*")
                    if (includes == "*" or name in includes) and name not in (
                        level.get("excludes") or []
                    ):
                        full = True
                if not full:
                    out.add(f"{view.get('name')}.{name}")
    return out


def has_policies(model: Mapping[str, Any]) -> bool:
    return any(view.get("access_policy") for view in model.get("views") or [])


def grant_of(item: Any) -> dict[str, Any]:

    if isinstance(item, str):
        return {"group": item, "includes": "*", "excludes": []}
    data = item.model_dump() if hasattr(item, "model_dump") else dict(item)
    grant: dict[str, Any] = {
        "group": str(data.get("group")),
        "includes": data.get("includes", "*"),
        "excludes": list(data.get("excludes") or []),
    }
    if data.get("masked"):
        grant["masked"] = sorted(set(data["masked"]))
    return grant


def member_level(grant: Mapping[str, Any]) -> dict[str, Any]:

    masked = list(grant.get("masked") or [])
    includes = grant.get("includes", "*")
    if isinstance(includes, list):
        includes = [m for m in includes if m not in masked] or [NOBODY]
    excludes = sorted(set(grant.get("excludes") or []) | set(masked)) if includes == "*" else []
    level: dict[str, Any] = {"includes": includes}
    if excludes:
        level["excludes"] = excludes
    return level


def policy_of(grant: Mapping[str, Any]) -> dict[str, Any]:
    policy: dict[str, Any] = {"group": grant["group"], "member_level": member_level(grant)}
    if grant.get("masked"):
        policy["member_masking"] = {"includes": list(grant["masked"])}
    return policy


def policies(native: Mapping[str, Any], mapping: Mapping[str, list[Any]]) -> dict[str, Any]:

    views = []
    for view in native.get("views") or []:
        if view.get("public", True) is False:
            views.append(view)
            continue
        grants = [grant_of(item) for item in mapping.get(view.get("name"), [])] or [
            grant_of(NOBODY)
        ]
        views.append(
            {
                **view,
                "access_policy": [
                    policy_of(grant) for grant in sorted(grants, key=lambda g: g["group"])
                ],
            }
        )
    return {**native, "views": views}


def uncovered(native: Mapping[str, Any], mapping: Mapping[str, list[Any]]) -> list[str]:

    return [
        str(view.get("name"))
        for view in native.get("views") or []
        if view.get("public", True) is not False and not mapping.get(str(view.get("name")))
    ]


def model_code(model_id: str) -> str:

    return _INSTANCE_SUFFIX.sub("", model_id)


def user_group(space_id: str, user_id: str, model: str) -> str:

    code = model_code(model)
    digest = hashlib.sha256(f"{space_id}\n{user_id}\n{code}".encode()).hexdigest()[:16]
    return f"{USER_GROUP_PREFIX}{digest}"


def union(grants: Iterable[Mapping[str, Any]]) -> dict[str, Any] | None:

    items = [grant_of({"group": "", **dict(g)}) for g in grants]
    if not items:
        return None
    masked = {m for g in items for m in g.get("masked") or []}
    listed = {
        m
        for g in items
        if isinstance(g["includes"], list)
        for m in g["includes"]
        if m not in set(g.get("masked") or []) and m != NOBODY
    }
    stars = [g for g in items if g["includes"] == "*"]
    if stars:
        hidden = (
            set.intersection(*(set(g["excludes"]) | set(g.get("masked") or []) for g in stars))
            - listed
        )
        out_masked = sorted(masked & hidden)
        out: dict[str, Any] = {"includes": "*", "excludes": sorted(hidden - masked)}
    else:
        out_masked = sorted(masked - listed)
        out = {"includes": sorted(listed), "excludes": []}
    if out_masked:
        out["masked"] = out_masked
    return out


def override_grant(item: Mapping[str, Any]) -> dict[str, Any] | None:

    if item.get("denied"):
        return None
    mode, fields = item.get("field_mode", "all"), list(item.get("fields") or [])
    masked = sorted(set(item.get("masked") or []))
    if mode == "include":
        fields = [f for f in fields if f not in set(masked)]
    out: dict[str, Any] = {
        "includes": fields if mode == "include" else "*",
        "excludes": fields if mode == "exclude" else [],
    }
    if masked:
        out["masked"] = masked
    return out


def resolve_fields(
    all_fields: Iterable[str], grant: Mapping[str, Any] | None
) -> tuple[list[str], list[str], list[str]]:

    exposed = sorted(set(all_fields))
    if grant is None:
        return [], [], exposed
    masked_set = set(grant.get("masked") or [])
    includes = grant.get("includes", "*")
    if includes == "*":
        excludes_set = set(grant.get("excludes") or [])
        readable = [f for f in exposed if f not in excludes_set and f not in masked_set]
    else:
        inc_set = set(includes)
        readable = [f for f in exposed if f in inc_set and f not in masked_set]
    readable_set = set(readable)
    masked = [f for f in exposed if f in masked_set and f not in readable_set]
    masked_out = set(masked)
    hidden = [f for f in exposed if f not in readable_set and f not in masked_out]
    return readable, masked, hidden


def policy_groups(model: Mapping[str, Any]) -> list[str]:

    found = {
        str(policy.get("group"))
        for view in model.get("views") or []
        for policy in view.get("access_policy") or []
        if isinstance(policy.get("group"), str)
    }
    return sorted(found)


def user_groups(session: Session, space_id: str | None, user_id: str) -> set[str]:

    if space_id is None:
        return set()
    return set(
        session.scalars(
            select(SpaceGroupMember.group_id).where(
                SpaceGroupMember.space_id == space_id, SpaceGroupMember.user_id == user_id
            )
        )
    )


def contains(members: Iterable[Mapping[str, Any]], user_id: str, groups: set[str]) -> bool:

    for member in members:
        kind, ident = member.get("kind"), member.get("id")
        if (kind == "user" and ident == user_id) or (kind == "group" and ident in groups):
            return True
    return False


def groups_for(
    session: Session,
    tenant: str,
    space_id: str | None,
    user_id: str,
    model: str | None = None,
    compiled: Mapping[str, Any] | None = None,
) -> list[str]:

    if space_id is None:
        return []
    if model is not None:
        code = model_code(model)
        synthetic = user_group(space_id, user_id, code)
        if compiled is not None and synthetic in policy_groups(compiled):
            return [synthetic]
        has_override = session.scalar(
            select(DataAccessOverride.id)
            .where(
                DataAccessOverride.tenant_id == tenant,
                DataAccessOverride.space_id == space_id,
                DataAccessOverride.user_id == user_id,
                DataAccessOverride.model == code,
            )
            .limit(1)
        )
        if has_override is not None:
            return [synthetic]
    rows = session.scalars(
        select(DataAccessGroup).where(
            DataAccessGroup.tenant_id == tenant, DataAccessGroup.space_id == space_id
        )
    ).all()
    if not rows:
        return []
    mine = user_groups(session, space_id, user_id)
    return sorted(g.id for g in rows if contains(g.members or [], user_id, mine))
