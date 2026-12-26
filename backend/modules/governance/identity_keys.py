from __future__ import annotations

import math
import threading
import time
from collections import defaultdict
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Literal, TypedDict

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session
from sqlalchemy.sql.expression import literal

from contracts.errors import (
    ConflictError,
    ErrorCode,
    InvalidQueryError,
    InvalidRequestError,
    NotFoundError,
)
from contracts.identity_key import (
    BUILTIN_MATCHES,
    KEY_ID_PATTERN,
    IdentityKeyOut,
    IdentityKeySave,
    KeyState,
    UserKeyOut,
    UserKeySource,
)
from db.models import AppUser, IdentityKey, OidcProvider, UserIdentity
from db.row_policy_models import RowPolicy
from modules.governance.oidc import DEFAULT_CLAIM_MAP


def normalize(value: object) -> str:
    return "" if value is None else str(value).strip().casefold()


class KeyRule(TypedDict):
    """`oidc_provider.key_map[键编号]`：从哪个 claim、怎么取。取值只有这两种写法，不开放表达式。"""

    claim: str
    take: Literal["whole", "before_at"]


_TAKES = ("whole", "before_at")
MANUAL = "manual"

_EXACT_FLOAT = 2**53


def _mapping(value: object) -> Mapping[str, Any]:

    return value if isinstance(value, Mapping) else {}


def _scalar_text(raw: object) -> str | None:

    if isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return str(raw)
    if isinstance(raw, float):
        if math.isfinite(raw) and raw.is_integer() and abs(raw) < _EXACT_FLOAT:
            return str(int(raw))
        return None
    if isinstance(raw, str):
        return raw.strip() or None
    return None


def derive(rule: Mapping[str, Any], userinfo: Mapping[str, Any]) -> str | None:

    claim, take = rule.get("claim"), rule.get("take")
    if not isinstance(claim, str) or not claim or take not in _TAKES:
        return None
    text = _scalar_text(userinfo.get(claim))
    if text is None:
        return None
    if take == "before_at" and "@" in text:
        if text.count("@") != 1:
            return None
        text = text.partition("@")[0].strip()
    return text or None


def stamp(provider: OidcProvider, userinfo: Mapping[str, Any]) -> dict[str, dict[str, Any]]:

    out: dict[str, dict[str, Any]] = {}
    for key_id, rule in _mapping(provider.key_map).items():
        if not isinstance(rule, Mapping):
            continue
        value = derive(rule, userinfo)
        if value is not None:
            out[key_id] = {"value": value, "rule": dict(rule)}
    return out


def _providers(session: Session, tenant: str) -> dict[str, OidcProvider]:
    return {
        provider.id: provider
        for provider in session.scalars(
            select(OidcProvider).where(OidcProvider.tenant_id == tenant)
        )
    }


def _sources(
    user: AppUser,
    identities: Sequence[UserIdentity],
    providers: Mapping[str, OidcProvider],
    key_id: str,
) -> list[tuple[str, str]]:

    out: list[tuple[str, str]] = []
    for identity in identities:
        entry = _mapping(_mapping(identity.keys).get(key_id))
        provider = providers.get(identity.provider_id)

        if provider is None or not provider.enabled:
            continue
        rule = _mapping(provider.key_map).get(key_id)
        value = entry.get("value")

        if rule is None or rule != entry.get("rule") or not isinstance(value, str):
            continue
        if normalize(value):
            out.append((identity.provider_id, value.strip()))
    manual = _mapping(user.manual_keys).get(key_id)
    if isinstance(manual, str) and normalize(manual):
        out.append((MANUAL, manual.strip()))
    return out


def _values(
    user: AppUser,
    identities: Sequence[UserIdentity],
    providers: Mapping[str, OidcProvider],
    key_id: str,
) -> set[str]:

    return {normalize(raw) for _, raw in _sources(user, identities, providers, key_id)}


def candidates(session: Session, user: AppUser, key_id: str) -> set[str]:

    identities = session.scalars(
        select(UserIdentity).where(
            UserIdentity.tenant_id == user.tenant_id, UserIdentity.user_id == user.id
        )
    ).all()
    return _values(user, identities, _providers(session, user.tenant_id), key_id)


def _holders(session: Session, tenant: str, key_id: str) -> dict[str, tuple[AppUser, set[str]]]:

    with_identity = select(UserIdentity.user_id).where(
        UserIdentity.tenant_id == tenant, UserIdentity.keys.op("?")(key_id)
    )
    users = session.scalars(
        select(AppUser).where(
            AppUser.tenant_id == tenant,
            AppUser.enabled.is_(True),
            or_(AppUser.manual_keys.op("?")(key_id), AppUser.id.in_(with_identity)),
        )
    ).all()
    if not users:
        return {}
    identities: dict[str, list[UserIdentity]] = defaultdict(list)

    for identity in session.scalars(
        select(UserIdentity)
        .join(AppUser, AppUser.id == UserIdentity.user_id)
        .where(
            UserIdentity.tenant_id == tenant,
            AppUser.tenant_id == tenant,
            AppUser.enabled.is_(True),
            UserIdentity.keys.op("?")(key_id),
        )
    ):
        identities[identity.user_id].append(identity)
    providers = _providers(session, tenant)
    out: dict[str, tuple[AppUser, set[str]]] = {}
    for user in users:
        values = _values(user, identities[user.id], providers, key_id)
        if values:
            out[user.id] = (user, values)
    return out


HOLDER_CACHE_SECONDS = 10.0

_clock = time.monotonic
_holder_cache: dict[tuple[str, str], tuple[float, dict[str, frozenset[str]]]] = {}
_holder_cache_lock = threading.Lock()


def clear_holder_cache(tenant: str | None = None) -> None:

    with _holder_cache_lock:
        if tenant is None:
            _holder_cache.clear()
        else:
            for entry in [k for k in _holder_cache if k[0] == tenant]:
                del _holder_cache[entry]


def _who_holds(
    session: Session, tenant: str, key_id: str, *, fresh: bool = False
) -> dict[str, frozenset[str]]:

    now = _clock()
    hit = _holder_cache.get((tenant, key_id))
    if not fresh and hit is not None and now - hit[0] < HOLDER_CACHE_SECONDS:
        return hit[1]
    by_value: dict[str, set[str]] = defaultdict(set)
    for uid, (_, values) in _holders(session, tenant, key_id).items():
        for value in values:
            by_value[value].add(uid)
    held = {value: frozenset(uids) for value, uids in by_value.items()}
    with _holder_cache_lock:
        for entry in [
            k for k, (at, _) in _holder_cache.items() if now - at >= HOLDER_CACHE_SECONDS
        ]:
            del _holder_cache[entry]
        _holder_cache[(tenant, key_id)] = (now, held)
    return held


def _is_defined(session: Session, tenant: str, key_id: str) -> bool:
    return (
        session.scalar(
            select(IdentityKey.id).where(IdentityKey.tenant_id == tenant, IdentityKey.id == key_id)
        )
        is not None
    )


def resolve(
    session: Session, tenant: str, user: AppUser, key_id: str, *, fresh: bool = False
) -> tuple[KeyState, str | None]:

    if not user.enabled or user.tenant_id != tenant or not _is_defined(session, tenant, key_id):
        return "none", None
    mine = candidates(session, user, key_id)
    if not mine:
        return "none", None
    if len(mine) > 1:
        return "conflict", None
    (value,) = mine
    if _who_holds(session, tenant, key_id, fresh=fresh).get(value, frozenset()) - {user.id}:
        return "duplicate", None
    return "ok", value


def index(session: Session, tenant: str, key_id: str) -> dict[str, list[AppUser]]:

    out: dict[str, list[AppUser]] = defaultdict(list)
    if not _is_defined(session, tenant, key_id):
        return {}
    for user, values in _holders(session, tenant, key_id).values():
        for value in values:
            out[value].append(user)
    return dict(out)


@contextmanager
def in_tenant(session: Session, tenant: str) -> Iterator[None]:

    session.flush()
    missing = object()
    before = session.info.get("tenant_id", missing)
    session.info["tenant_id"] = tenant
    try:
        yield
        session.flush()
    finally:
        if before is missing:
            session.info.pop("tenant_id", None)
        else:
            session.info["tenant_id"] = before


def check_key_id(key_id: str) -> None:

    if key_id in BUILTIN_MATCHES or not KEY_ID_PATTERN.fullmatch(key_id):
        raise InvalidQueryError(
            f"权限键编号不合法: {key_id!r}（小写字母开头，只含小写字母、数字、下划线，"
            "最长 32 个字符，且不能是 code / email / name）",
            code=ErrorCode.INVALID_REQUEST,
        )


def _valid_rule(rule: object) -> bool:
    return (
        isinstance(rule, Mapping)
        and isinstance(rule.get("claim"), str)
        and bool(rule["claim"])
        and rule.get("take") in _TAKES
    )


def rules_of(provider: OidcProvider) -> dict[str, dict[str, str]]:

    return {
        key_id: {"claim": rule["claim"], "take": rule["take"]}
        for key_id, rule in _mapping(provider.key_map).items()
        if _valid_rule(rule)
    }


def _email_claim(provider: OidcProvider) -> str:

    return str({**DEFAULT_CLAIM_MAP, **_mapping(provider.claim_map)}["email"])


def require_defined(session: Session, tenant: str, key_ids: Sequence[str]) -> None:

    wanted = set(key_ids)
    if not wanted:
        return
    with in_tenant(session, tenant):
        known = set(
            session.scalars(
                select(IdentityKey.id).where(
                    IdentityKey.tenant_id == tenant, IdentityKey.id.in_(wanted)
                )
            )
        )
    if wanted - known:
        raise InvalidRequestError(
            f"租户 {tenant} 里没有这些权限键: {', '.join(sorted(wanted - known))}"
        )


def restamp_from_email(session: Session, provider: OidcProvider) -> int:

    email_claim = _email_claim(provider)
    raw_rules = _mapping(provider.key_map)
    rules = {k: raw_rules[k] for k, r in rules_of(provider).items() if r["claim"] == email_claim}
    if not rules:
        return 0
    changed = 0
    for identity in session.scalars(
        select(UserIdentity).where(UserIdentity.provider_id == provider.id)
    ):
        before = dict(_mapping(identity.keys))
        after = dict(before)
        for key_id, rule in rules.items():
            if _mapping(before.get(key_id)).get("rule") == rule:
                continue
            value = derive(rule, {email_claim: identity.email})
            if value is None:
                after.pop(key_id, None)
            else:
                after[key_id] = {"value": value, "rule": dict(rule)}
        if after != before:
            identity.keys = after
            changed += 1
    session.flush()
    clear_holder_cache(provider.tenant_id)
    return changed


def _pending(
    session: Session, tenant: str, key_id: str, providers: Mapping[str, OidcProvider]
) -> int:

    waiting: set[str] = set()
    for provider in providers.values():
        rule = rules_of(provider).get(key_id)
        if rule is None or not provider.enabled or rule["claim"] == _email_claim(provider):
            continue
        waiting.update(
            session.scalars(
                select(UserIdentity.user_id)
                .join(AppUser, AppUser.id == UserIdentity.user_id)
                .where(
                    UserIdentity.tenant_id == tenant,
                    UserIdentity.provider_id == provider.id,
                    AppUser.enabled.is_(True),
                    UserIdentity.keys[(key_id, "rule")].is_distinct_from(
                        literal(rule, type_=JSONB)
                    ),
                )
            )
        )
    return len(waiting)


def list_keys(session: Session, tenant: str) -> list[IdentityKeyOut]:
    with in_tenant(session, tenant):
        rows = session.scalars(
            select(IdentityKey).where(IdentityKey.tenant_id == tenant).order_by(IdentityKey.id)
        ).all()
        rules = {
            match: count
            for match, count in session.execute(
                select(RowPolicy.user_match, func.count())
                .where(
                    RowPolicy.tenant_id == tenant,
                    RowPolicy.user_match.in_([r.id for r in rows]),
                )
                .group_by(RowPolicy.user_match)
            )
        }
        providers = _providers(session, tenant)
        return [
            _out(row, rules.get(row.id, 0), _pending(session, tenant, row.id, providers))
            for row in rows
        ]


def _out(row: IdentityKey, rules: int, pending: int) -> IdentityKeyOut:
    return IdentityKeyOut(
        id=row.id,
        tenant_id=row.tenant_id,
        name=row.name,
        is_default=row.is_default,
        rules=rules,
        pending=pending,
    )


def save_key(
    session: Session, tenant: str, key_id: str, body: IdentityKeySave, *, actor_id: str
) -> IdentityKeyOut:

    check_key_id(key_id)
    with in_tenant(session, tenant):
        row = session.get(IdentityKey, (tenant, key_id))
        if row is None:
            row = IdentityKey(
                tenant_id=tenant,
                id=key_id,
                name=body.name,
                is_default=False,
                created_by=actor_id,
                updated_by=actor_id,
            )
            session.add(row)
        if body.is_default and not row.is_default:
            for old in session.scalars(
                select(IdentityKey).where(
                    IdentityKey.tenant_id == tenant, IdentityKey.is_default.is_(True)
                )
            ):
                old.is_default = False
                old.updated_by = actor_id
                old.updated_at = datetime.now(timezone.utc)
            session.flush()
        row.name = body.name
        row.is_default = body.is_default
        row.updated_by = actor_id
        row.updated_at = datetime.now(timezone.utc)
        session.flush()
    return get_key(session, tenant, key_id)


def get_key(session: Session, tenant: str, key_id: str) -> IdentityKeyOut:
    for row in list_keys(session, tenant):
        if row.id == key_id:
            return row
    raise NotFoundError(f"权限键不存在: {key_id}")


def delete_key(session: Session, tenant: str, key_id: str) -> dict[str, int]:

    check_key_id(key_id)
    with in_tenant(session, tenant):
        row = session.get(IdentityKey, (tenant, key_id))
        if row is None:
            raise NotFoundError(f"权限键不存在: {key_id}")
        names = session.scalars(
            select(RowPolicy.name)
            .where(RowPolicy.tenant_id == tenant, RowPolicy.user_match == key_id)
            .order_by(RowPolicy.name)
        ).all()
        if names:
            raise ConflictError(
                f"权限键 {key_id} 还被 {len(names)} 条行权限规则用着，不能删除："
                f"{'、'.join(names)}。先把这些规则改成别的匹配方式。"
            )
        purged = {"providers": 0, "users": 0, "identities": 0}
        for provider in session.scalars(
            select(OidcProvider).where(
                OidcProvider.tenant_id == tenant, OidcProvider.key_map.op("?")(key_id)
            )
        ):
            provider.key_map = {k: v for k, v in _mapping(provider.key_map).items() if k != key_id}
            purged["providers"] += 1
        for user in session.scalars(
            select(AppUser).where(AppUser.tenant_id == tenant, AppUser.manual_keys.op("?")(key_id))
        ):
            user.manual_keys = {k: v for k, v in _mapping(user.manual_keys).items() if k != key_id}
            purged["users"] += 1
        for identity in session.scalars(
            select(UserIdentity).where(
                UserIdentity.tenant_id == tenant, UserIdentity.keys.op("?")(key_id)
            )
        ):
            identity.keys = {k: v for k, v in _mapping(identity.keys).items() if k != key_id}
            purged["identities"] += 1
        session.delete(row)
    clear_holder_cache(tenant)
    return purged


def user_keys(session: Session, user: AppUser) -> list[UserKeyOut]:

    tenant = user.tenant_id
    with in_tenant(session, tenant):
        keys = session.scalars(
            select(IdentityKey).where(IdentityKey.tenant_id == tenant).order_by(IdentityKey.id)
        ).all()
        identities = session.scalars(
            select(UserIdentity)
            .where(UserIdentity.tenant_id == tenant, UserIdentity.user_id == user.id)
            .order_by(UserIdentity.linked_at, UserIdentity.id)
        ).all()
        providers = _providers(session, tenant)
        out: list[UserKeyOut] = []
        for key in keys:
            sources = _sources(user, identities, providers, key.id)
            state, value = resolve(session, tenant, user, key.id, fresh=True)
            shown = next((raw for _, raw in sources if normalize(raw) == value), None)
            out.append(
                UserKeyOut(
                    key_id=key.id,
                    name=key.name,
                    state=state,
                    value=shown if state == "ok" else None,
                    sources=[UserKeySource(source=src, value=raw) for src, raw in sources],
                )
            )
        return out


def set_manual(
    session: Session, user: AppUser, key_id: str, value: str | None
) -> tuple[str | None, str | None]:

    with in_tenant(session, user.tenant_id):
        if not _is_defined(session, user.tenant_id, key_id):
            raise NotFoundError(f"权限键不存在: {key_id}")
    manual = dict(_mapping(user.manual_keys))
    before = manual.get(key_id)
    after = value.strip() if value is not None and value.strip() else None
    if after is None:
        manual.pop(key_id, None)
    else:
        manual[key_id] = after
    user.manual_keys = manual
    session.flush()
    clear_holder_cache(user.tenant_id)
    return (before if isinstance(before, str) else None), after
