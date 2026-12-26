from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Collection, Sequence
from typing import Any

from sqlalchemy import bindparam, select, text
from sqlalchemy.orm import Session

from contracts.space import PeopleResolveResult, PersonHit
from contracts.user import UserRef
from db.models import AppUser
from db.space_models import Space, SpaceMember

MAX_LIMIT = 200


_BASE = """
base AS (
    SELECT coalesce(u.id, p.user_id) AS user_id,
           coalesce(nullif(u.display_name, ''), nullif(p.display_name, ''), nullif(u.code, ''),
                    coalesce(u.id, p.user_id)) AS name,
           coalesce(u.code, '') AS code,
           coalesce(u.email, '') AS email,
           coalesce(u.enabled, true) AS enabled,
           u.id AS account,
           coalesce(u.manual_keys, '{}'::jsonb) AS manual_keys
    FROM app_user u
    FULL JOIN workspace_person p ON p.user_id = u.id AND p.tenant_id = u.tenant_id
    WHERE coalesce(u.tenant_id, p.tenant_id) = :tenant
)"""


_NAME_VALUES = """
    SELECT b.user_id, b.name AS v FROM base b
    UNION ALL
    SELECT b.user_id, p.display_name FROM base b
        JOIN workspace_person p ON p.tenant_id = :tenant AND p.user_id = b.user_id"""


_ID_VALUES = """
    SELECT b.user_id, v.v FROM base b,
        LATERAL (VALUES (b.code), (b.email), (split_part(b.email, '@', 1))) v(v)
    UNION ALL
    SELECT b.user_id, v.v FROM base b
        JOIN user_identity i ON i.user_id = b.account AND i.tenant_id = :tenant,
        LATERAL (VALUES (i.email), (split_part(i.email, '@', 1))) v(v)
    UNION ALL
    SELECT b.user_id, k.value ->> 'value' FROM base b
        JOIN user_identity i ON i.user_id = b.account AND i.tenant_id = :tenant,
        LATERAL jsonb_each(i.keys) k
        WHERE jsonb_typeof(k.value) = 'object'
    UNION ALL
    SELECT b.user_id, m.value FROM base b, LATERAL jsonb_each_text(b.manual_keys) m"""

_VALUES = f"vals AS ({_NAME_VALUES} UNION ALL {_ID_VALUES})"


def visible_to(session: Session, user_id: str) -> set[str] | None:

    if session.scalar(select(AppUser.self_signup).where(AppUser.id == user_id)):
        return {user_id}
    return None


def co_members(session: Session, user_id: str) -> set[str]:

    spaces = (
        select(SpaceMember.space_id)
        .where(SpaceMember.user_id == user_id)
        .union(select(Space.id).where(Space.owner_id == user_id))
    )
    members = set(
        session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id.in_(spaces)))
    )
    owners = set(session.scalars(select(Space.owner_id).where(Space.id.in_(spaces))))
    return members | owners | {user_id}


def _like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def search(
    session: Session,
    tenant_id: str,
    q: str,
    *,
    limit: int = 20,
    among: Collection[str] | None = None,
    include_disabled: bool = False,
) -> list[PersonHit]:

    needle = q.strip().lower()
    if among is not None and not among:
        return []
    filters = ["true"]
    params: dict[str, object] = {
        "tenant": tenant_id,
        "limit": max(1, min(limit, MAX_LIMIT)),
    }
    if not include_disabled:
        filters.append("b.enabled")
    if among is not None:
        filters.append("b.user_id IN :among")
        params["among"] = list(among)
    where = " AND ".join(filters)
    if needle:
        params |= {"q": needle, "prefix": _like(needle) + "%", "sub": "%" + _like(needle) + "%"}

        sql = f"""
        WITH {_BASE}, {_VALUES},
        ranked AS (
            SELECT user_id, min(CASE WHEN lower(v) = :q THEN 0
                                     WHEN lower(v) LIKE :prefix ESCAPE '\\' THEN 1
                                     ELSE 2 END) AS r
            FROM vals WHERE v <> '' AND lower(v) LIKE :sub ESCAPE '\\'
            GROUP BY user_id
            UNION ALL
            SELECT user_id, 0 FROM base WHERE lower(user_id) = :q
        )
        SELECT b.user_id, b.name, b.code, b.email, b.enabled, b.account, min(r.r) AS r
        FROM ranked r JOIN base b ON b.user_id = r.user_id
        WHERE {where}
        GROUP BY b.user_id, b.name, b.code, b.email, b.enabled, b.account
        ORDER BY min(r.r), lower(b.name), b.user_id
        LIMIT :limit"""
    else:
        sql = f"""
        WITH {_BASE}
        SELECT b.user_id, b.name, b.code, b.email, b.enabled, b.account FROM base b
        WHERE {where} ORDER BY lower(b.name), b.user_id LIMIT :limit"""
    statement = text(sql)
    if among is not None:
        statement = statement.bindparams(bindparam("among", expanding=True))
    rows = session.execute(statement, params).all()
    return _with_sources(session, tenant_id, rows)


def describe(session: Session, tenant_id: str, user_ids: Collection[str]) -> dict[str, PersonHit]:

    ids = list(dict.fromkeys(i for i in user_ids if i))
    if not ids:
        return {}
    statement = text(
        f"""WITH {_BASE}
        SELECT b.user_id, b.name, b.code, b.email, b.enabled, b.account FROM base b
        WHERE b.user_id IN :ids"""
    ).bindparams(bindparam("ids", expanding=True))
    rows = session.execute(statement, {"tenant": tenant_id, "ids": ids}).all()
    return {p.user_id: p for p in _with_sources(session, tenant_id, rows)}


_TOKEN_SPLIT = re.compile(r"[\s,;，；、\u200b\ufeff]+")


def resolve_tokens(
    session: Session, tenant_id: str, tokens: Collection[str]
) -> tuple[dict[str, str], list[str], list[str]]:

    wanted: dict[str, str] = {}
    for token in tokens:
        if token := token.strip():
            wanted.setdefault(token.lower(), token)
    if not wanted:
        return {}, [], []

    statement = text(
        f"""WITH {_BASE}, vals AS ({_ID_VALUES})
        SELECT DISTINCT lower(v.v) AS token, v.user_id
        FROM vals v JOIN base b ON b.user_id = v.user_id
        WHERE b.enabled AND lower(v.v) IN :tokens"""
    ).bindparams(bindparam("tokens", expanding=True))
    hits: dict[str, set[str]] = defaultdict(set)
    for token, user_id in session.execute(statement, {"tenant": tenant_id, "tokens": list(wanted)}):
        hits[token].add(user_id)
    found: dict[str, str] = {}
    unknown: list[str] = []
    ambiguous: list[str] = []
    for key, token in wanted.items():
        users = hits.get(key, set())
        if len(users) == 1:
            (found[token],) = users
        else:
            (ambiguous if users else unknown).append(token)
    return found, unknown, ambiguous


def resolve_text(
    session: Session,
    tenant_id: str,
    text_: str,
    *,
    space_id: str,
    owner_id: str,
    among: Collection[str] | None = None,
) -> PeopleResolveResult:

    token_user, unknown, ambiguous = resolve_tokens(session, tenant_id, _TOKEN_SPLIT.split(text_))
    if among is not None:
        unknown += [token for token, uid in token_user.items() if uid not in among]
        token_user = {token: uid for token, uid in token_user.items() if uid in among}
    ids = list(dict.fromkeys(token_user.values()))
    known = describe(session, tenant_id, ids)
    ids = [i for i in ids if i in known]
    members = {owner_id}
    if ids:
        members.update(
            session.execute(
                text(
                    "SELECT user_id FROM workspace_member"
                    " WHERE space_id = :space AND user_id IN :ids"
                ).bindparams(bindparam("ids", expanding=True)),
                {"space": space_id, "ids": ids},
            ).scalars()
        )
    return PeopleResolveResult(
        found=[
            known[i]
            if i in members
            else PersonHit(user_id=i, display_name=known[i].display_name, enabled=known[i].enabled)
            for i in ids
        ],
        outside=[i for i in ids if i not in members],
        unknown=unknown,
        ambiguous=ambiguous,
    )


def _with_sources(session: Session, tenant_id: str, rows: Sequence[Any]) -> list[PersonHit]:
    accounts = [row.account for row in rows if row.account]
    sources: dict[str, list[str]] = {}
    if accounts:
        statement = text(
            """SELECT DISTINCT i.user_id,
                   coalesce(nullif(o.display_name, ''), i.provider_id) AS name
            FROM user_identity i
            LEFT JOIN oidc_provider o ON o.id = i.provider_id AND o.tenant_id = i.tenant_id
            WHERE i.tenant_id = :tenant AND i.user_id IN :ids
            ORDER BY 2"""
        ).bindparams(bindparam("ids", expanding=True))
        for user_id, name in session.execute(statement, {"tenant": tenant_id, "ids": accounts}):
            if name:
                sources.setdefault(user_id, []).append(name)
    return [
        PersonHit(
            user_id=row.user_id,
            display_name=row.name,
            code=row.code,
            email=row.email,
            sources=sources.get(row.account, []),
            enabled=row.enabled,
        )
        for row in rows
    ]


SYSTEM_ACTORS = frozenset({"system", "scheduler", "dev", "demo", "code-preview", "code-reconcile"})


def lookup(
    session: Session,
    tenant_id: str,
    ids: Collection[str],
    *,
    full: bool,
    among: Collection[str] | None = None,
) -> list[UserRef]:

    wanted = list(dict.fromkeys(i for i in ids if i))
    known = wanted if among is None else [i for i in wanted if i in among]
    people = describe(session, tenant_id, known)
    clients: dict[str, str] = {}
    rest = [i for i in wanted if i not in people and i not in SYSTEM_ACTORS]
    if rest and tenant_id == "default" and among is None:
        statement = text(
            "SELECT client_id, name FROM api_client WHERE client_id IN :ids"
        ).bindparams(bindparam("ids", expanding=True))
        clients = dict(session.execute(statement, {"ids": rest}).tuples().all())
    out: list[UserRef] = []
    for i in wanted:
        if (p := people.get(i)) is not None:
            out.append(
                UserRef(id=i, kind="user", display_name=p.display_name)
                if not full
                else UserRef(
                    id=i,
                    kind="user",
                    display_name=p.display_name,
                    code=p.code,
                    email=p.email,
                    sources=p.sources,
                    enabled=p.enabled,
                )
            )
        elif i in SYSTEM_ACTORS:
            out.append(UserRef(id=i, kind="system"))
        elif i in clients:
            out.append(UserRef(id=i, kind="client", display_name=clients[i]))
        else:
            out.append(UserRef(id=i, kind="unknown"))
    return out
