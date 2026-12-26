from __future__ import annotations

import hashlib
import re
from collections import Counter, defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import AppError, ErrorCode, ForbiddenError, InvalidQueryError
from contracts.identity_key import BUILTIN_MATCHES
from contracts.row_policy import (
    ALL_VALUES,
    REPORT_LIMIT,
    SCOPE_CHECK_LIMIT,
    SCOPE_PEOPLE_LIMIT,
    SCOPE_VALUE_LIMIT,
    ColumnMatch,
    ColumnSuggestions,
    MatchChange,
    MatchedPerson,
    MemberMatch,
    PersonRowScope,
    PersonScopeChange,
    RowFilter,
    RowFilterDecision,
    RowPolicyDataVersion,
    RowPolicyKey,
    RowPolicyReport,
    RowPolicyUsage,
    ScopeChange,
    UnmatchedPerson,
    UnmatchedRow,
    choice_rules,
)
from core.settings import get_settings
from db.models import ApiClient, AppUser, DataVersion, IdentityKey, LandingJob, TableAsset
from db.row_policy_models import RowPolicy
from db.space_models import Space, SpaceMember
from modules.data_platform import versioning, warehouse
from modules.data_platform.storage import VersionLayout
from modules.governance import identity_keys
from modules.governance.identity_keys import normalize
from modules.governance.tokens import Principal

All = Literal["*"]


@dataclass(frozen=True)
class PermissionTable:
    version_id: str
    rows: tuple[tuple[str, str], ...]
    index: dict[str, frozenset[str]] = field(hash=False, compare=False)


def load_table(session: Session, policy: RowPolicy) -> PermissionTable | str:

    asset = session.get(TableAsset, policy.dataset_id)
    if asset is None:
        return "权限表不存在"
    try:
        version = versioning.resolve_version(session, asset.id, None)
    except AppError:
        return "权限表还没有可用的数据版本"
    columns = {str(c.get("column")) for c in asset.columns or []}
    for column in (policy.user_column, policy.value_column):
        if column not in columns:
            return f"权限表里没有列「{column}」"
    path = VersionLayout(
        get_settings().data_root, version.source_id, version.version_id
    ).table_path(asset.table_name or asset.id)
    return _read(str(path), version.version_id, policy.user_column, policy.value_column)


@lru_cache(maxsize=64)
def _read(path: str, version_id: str, user_column: str, value_column: str) -> PermissionTable:

    import duckdb

    def quote(name: str) -> str:
        return '"' + name.replace('"', '""') + '"'

    rows = (
        duckdb.connect()
        .execute(
            f"SELECT CAST({quote(user_column)} AS VARCHAR), CAST({quote(value_column)} AS VARCHAR) "
            "FROM read_parquet(?)",
            [path],
        )
        .fetchall()
    )
    table = tuple((u or "", v or "") for u, v in rows)
    index: dict[str, set[str]] = defaultdict(set)
    for user, value in table:
        key, cleaned = normalize(user), value.strip()
        if key and cleaned:
            index[key].add(cleaned)
    return PermissionTable(version_id, table, {k: frozenset(v) for k, v in index.items()})


def resolve_match(session: Session, tenant: str, requested: str | None) -> str:

    if requested in BUILTIN_MATCHES:
        return requested
    if requested is None:
        default = session.scalar(
            select(IdentityKey.id).where(
                IdentityKey.tenant_id == tenant, IdentityKey.is_default.is_(True)
            )
        )
        return default or "code"
    defined = session.scalar(
        select(IdentityKey.id).where(IdentityKey.tenant_id == tenant, IdentityKey.id == requested)
    )
    if defined is None:
        raise InvalidQueryError(
            f"权限键「{requested}」不存在，请先在登录服务里定义", code=ErrorCode.INVALID_REQUEST
        )
    return requested


def _account_key(user: AppUser, match: str) -> str:
    return normalize({"code": user.code, "email": user.email, "name": user.display_name}[match])


def _accounts(session: Session, tenant: str, match: str) -> dict[str, list[AppUser]]:

    out: dict[str, list[AppUser]] = defaultdict(list)
    for user in session.scalars(
        select(AppUser).where(AppUser.tenant_id == tenant, AppUser.enabled.is_(True))
    ):
        key = _account_key(user, match)
        if key:
            out[key].append(user)
    return out


def identity_key(
    session: Session, policy: RowPolicy, *, tenant: str, actor: str, actor_type: str
) -> str | None:
    return _identity(session, policy, tenant=tenant, actor=actor, actor_type=actor_type)[0]


def _identity(
    session: Session, policy: RowPolicy, *, tenant: str, actor: str, actor_type: str
) -> tuple[str | None, str | None]:

    if actor_type == "client":
        if policy.user_match != "code" or tenant != "default":
            return None, "no_account"
        client = session.scalar(
            select(ApiClient).where(ApiClient.client_id == actor, ApiClient.enabled.is_(True))
        )
        return (normalize(client.client_id), None) if client else (None, "no_account")
    user = session.get(AppUser, actor)
    if user is None or user.tenant_id != tenant or not user.enabled:
        return None, "no_account"
    if policy.user_match not in BUILTIN_MATCHES:
        if policy.tenant_id != tenant:
            return None, "no_account"
        state, value = identity_keys.resolve(session, tenant, user, policy.user_match)
        if state == "ok":
            return value, None
        return None, state if state in ("conflict", "duplicate") else "blank"
    key = _account_key(user, policy.user_match)
    if not key:
        return None, "blank"
    if policy.user_match == "name" and len(_accounts(session, tenant, "name").get(key, [])) > 1:
        return None, "ambiguous_name"
    return key, None


def values_for(
    session: Session, policy: RowPolicy, *, tenant: str, actor: str, actor_type: str
) -> frozenset[str] | All:
    if actor_type == "user" and policy.unrestricted_members and policy.tenant_id == tenant:
        from modules.governance import access_groups

        mine = access_groups.user_groups(session, policy.space_id, actor)
        if access_groups.contains(policy.unrestricted_members, actor, mine):
            user = session.get(AppUser, actor)
            if user is not None and user.tenant_id == tenant and user.enabled:
                return ALL_VALUES
    key = identity_key(session, policy, tenant=tenant, actor=actor, actor_type=actor_type)
    table = load_table(session, policy)
    if key is None or isinstance(table, str):
        return frozenset()
    values = table.index.get(key, frozenset())
    return ALL_VALUES if ALL_VALUES in values else values


def person_scopes(session: Session, space_id: str, user_id: str) -> list[PersonRowScope]:

    space = session.get(Space, space_id)
    member = (space is not None and space.owner_id == user_id) or session.get(
        SpaceMember, (space_id, user_id)
    ) is not None
    tenant = space.tenant_id if space is not None else ""
    out: list[PersonRowScope] = []
    for policy in session.scalars(
        select(RowPolicy).where(RowPolicy.space_id == space_id).order_by(RowPolicy.name)
    ):
        scope = PersonRowScope(policy_id=policy.id, name=policy.name, status="values")
        if not member:
            scope.status = "not_member"
            out.append(scope)
            continue
        got = values_for(session, policy, tenant=tenant, actor=user_id, actor_type="user")
        if got == ALL_VALUES:
            scope.status = "all"
        elif got:
            scope.values = sorted(got)
        else:
            scope.status = "unmatched"
            key, scope.reason = _identity(
                session, policy, tenant=tenant, actor=user_id, actor_type="user"
            )
            if key is not None:
                scope.reason = (
                    "no_table" if isinstance(load_table(session, policy), str) else "not_in_table"
                )
        out.append(scope)
    return out


def scope_fingerprint(
    session: Session, *, tenant: str, actor: str, actor_type: str, model_id: str
) -> str | None:

    from db.models import CubeModelArtifact, SemanticModel

    model = session.get(SemanticModel, model_id)
    if model is None or model.tenant_id != tenant or not model.published_artifact_id:
        return None
    record = session.get(CubeModelArtifact, model.published_artifact_id)
    if record is None:
        return None
    choice = (record.definition or {}).get("row_policy") or {}
    rules = choice_rules(choice)
    if not rules:
        return "all"
    parts: list[str] = []
    for policy_id, member in sorted(rules, key=lambda rule: rule[1]):
        policy = session.get(RowPolicy, policy_id)
        if policy is None:
            return None
        values = values_for(session, policy, tenant=tenant, actor=actor, actor_type=actor_type)
        if values == ALL_VALUES:
            continue
        if not values:
            return None

        parts.append("\n".join([policy_id, member, *sorted(values)]))
    if not parts:
        return "all"
    return hashlib.sha256("\n--\n".join(parts).encode()).hexdigest()


def report(session: Session, policy: RowPolicy) -> RowPolicyReport:

    return _report(session, policy, policy.user_match)[0]


def _report(
    session: Session, policy: RowPolicy, match: str
) -> tuple[RowPolicyReport, dict[str, str]]:

    table = load_table(session, policy)
    if isinstance(table, str):
        return (
            RowPolicyReport(
                version_id=None,
                rows=0,
                effective_rows=0,
                people=0,
                unmatched=[],
                unmatched_total=0,
                not_members=[],
                problem=table,
            ),
            {},
        )
    custom = match not in BUILTIN_MATCHES
    held: Counter[str] = Counter()
    accounts: Mapping[str, list[AppUser]]
    if custom:
        accounts = identity_keys.index(session, policy.tenant_id, match)

        held.update(user.id for users in accounts.values() for user in users)
    else:
        accounts = _accounts(session, policy.tenant_id, match)
    clients: set[str] = set()
    if match == "code" and policy.tenant_id == "default":
        clients = {
            normalize(c)
            for c in session.scalars(select(ApiClient.client_id).where(ApiClient.enabled.is_(True)))
        }
    unmatched: list[UnmatchedRow] = []
    people: dict[str, AppUser] = {}
    client_hits: set[str] = set()
    held_values: dict[str, dict[str, None]] = {}
    effective = 0
    for number, (user, value) in enumerate(table.rows, start=1):
        key = normalize(user)
        matched = accounts.get(key, [])
        reason: Literal["no_account", "ambiguous_name", "blank", "conflict", "duplicate"]
        if not key or not value.strip():
            reason = "blank"
        elif key in clients:
            effective += 1
            client_hits.add(key)
            held_values.setdefault(f"client:{key}", {})[value.strip()] = None
            continue
        elif not matched:
            reason = "no_account"
        elif match == "name" and len(matched) > 1:
            reason = "ambiguous_name"
        elif custom and len(matched) > 1:
            reason = "duplicate"
        elif custom and held[matched[0].id] > 1:
            reason = "conflict"
        else:
            effective += 1
            people.update({u.id: u for u in matched})
            for u in matched:
                held_values.setdefault(u.id, {})[value.strip()] = None
            continue
        unmatched.append(UnmatchedRow(row=number, user=user, value=value, reason=reason))
    not_members: list[str] = []
    outside: set[str] = set()
    if policy.space_id:
        space = session.get(Space, policy.space_id)
        members = set(
            session.scalars(
                select(SpaceMember.user_id).where(SpaceMember.space_id == policy.space_id)
            )
        )
        owner = space.owner_id if space else None
        outside = {uid for uid in people if uid not in members and uid != owner}
        not_members = sorted(people[uid].display_name or people[uid].code for uid in outside)
    missed = _unmatched_people(unmatched)
    names = {uid: u.display_name or u.code for uid, u in people.items()}
    names.update({f"client:{key}": key for key in client_hits})
    return (
        RowPolicyReport(
            version_id=table.version_id,
            rows=len(table.rows),
            effective_rows=effective,
            people=len(people) + len(client_hits),
            unmatched=unmatched[:REPORT_LIMIT],
            unmatched_total=len(unmatched),
            not_members=not_members[:200],
            not_members_total=len(not_members),
            matched=_matched(people, client_hits, held_values, outside)[:REPORT_LIMIT],
            unmatched_people=missed[:REPORT_LIMIT],
            unmatched_people_total=len(missed),
        ),
        names,
    )


def _unmatched_people(rows: list[UnmatchedRow]) -> list[UnmatchedPerson]:

    grouped: dict[tuple[str, str], UnmatchedPerson] = {}
    for r in rows:
        key = (r.user.strip(), r.reason)
        person = grouped.get(key)
        if person is None:
            person = grouped[key] = UnmatchedPerson(
                user=key[0], reason=r.reason, rows=0, first_row=r.row, values=[]
            )
        person.rows += 1
        value = r.value.strip()
        if value and value not in person.values:
            person.values.append(value)
    return sorted(grouped.values(), key=lambda p: (p.reason, p.user.lower(), p.user))


def _matched(
    people: dict[str, AppUser],
    clients: set[str],
    held: dict[str, dict[str, None]],
    outside: set[str],
) -> list[MatchedPerson]:
    rows = [
        MatchedPerson(
            id=uid,
            name=u.display_name or u.code,
            code=u.code,
            email=u.email or "",
            values=list(held.get(uid, {})),
            member=uid not in outside,
        )
        for uid, u in people.items()
    ] + [
        MatchedPerson(
            id=f"client:{key}",
            name=key,
            code=key,
            values=list(held.get(f"client:{key}", {})),
            client=True,
        )
        for key in clients
    ]
    return sorted(rows, key=lambda p: (p.name, p.id))


def match_keys(session: Session, tenant: str) -> list[RowPolicyKey]:

    rows = session.scalars(
        select(IdentityKey)
        .where(IdentityKey.tenant_id == tenant)
        .order_by(IdentityKey.is_default.desc(), IdentityKey.id)
    )
    return [RowPolicyKey(id=k.id, name=k.name, is_default=k.is_default) for k in rows]


def compare_match(session: Session, policy: RowPolicy, requested: str) -> MatchChange:

    new = resolve_match(session, policy.tenant_id, requested)
    before, before_people = _report(session, policy, policy.user_match)
    after, after_people = _report(session, policy, new)
    problem = before.problem or after.problem
    lost = sorted(before_people[i] for i in before_people.keys() - after_people.keys())
    gained = sorted(after_people[i] for i in after_people.keys() - before_people.keys())
    return MatchChange(
        user_match=new,
        before_people=before.people,
        after_people=after.people,
        lost=len(lost),
        gained=len(gained),
        lost_names=lost[:20],
        gained_names=gained[:20],
        problem=problem,
    )


def compare_scope(
    session: Session,
    policy: RowPolicy,
    *,
    dataset_id: str,
    user_column: str,
    value_column: str,
    user_match: str | None = None,
    unrestricted_members: list[dict[str, Any]] | None = None,
) -> MatchChange:

    after = RowPolicy(
        id=policy.id,
        tenant_id=policy.tenant_id,
        space_id=policy.space_id,
        name=policy.name,
        dataset_id=dataset_id,
        user_column=user_column,
        value_column=value_column,
        user_match=resolve_match(session, policy.tenant_id, user_match or policy.user_match),
        unrestricted_members=policy.unrestricted_members
        if unrestricted_members is None
        else unrestricted_members,
    )
    before_report, _ = _report(session, policy, policy.user_match)
    after_report, _ = _report(session, after, after.user_match)
    after_problem = after_report.problem
    if after_problem is None and after_report.rows == 0:
        after_problem = "新的权限表是空的"
    cache: dict[Any, Any] = {}
    old = _values_by_person(session, policy, cache)
    new = _values_by_person(session, after, cache)
    people = old.keys() | new.keys()
    none: frozenset[str] = frozenset()
    differ = sorted(k for k in people if old.get(k, none) != new.get(k, none))
    examined = differ[:SCOPE_CHECK_LIMIT]
    models = _live_rules(session, policy.id)
    others: dict[str, dict[str, frozenset[str] | All]] = {}
    for _, _, rules in models:
        for pid, _member in rules:
            if pid != policy.id and pid not in others:
                other = session.get(RowPolicy, pid)
                others[pid] = {} if other is None else _values_by_person(session, other, cache)
    space = session.get(Space, policy.space_id) if policy.space_id else None
    members = (
        set(
            session.scalars(
                select(SpaceMember.user_id).where(SpaceMember.space_id == policy.space_id)
            )
        )
        | {space.owner_id}
        if space is not None
        else None
    )
    users = {
        u.id: u
        for u in session.scalars(
            select(AppUser).where(
                AppUser.id.in_([k for k in examined if not k.startswith("client:")])
            )
        )
    }
    found: list[tuple[str, list[str], list[str]]] = []
    changed = hidden = lost_people = gained_people = 0
    for key in examined:
        gained, lost = _scope_diff(
            policy.id, key, old.get(key, none), new.get(key, none), models, others
        )
        if not gained and not lost:
            continue
        changed += 1
        lost_people += bool(lost)
        gained_people += bool(gained)
        if key.startswith("client:") or (members is not None and key not in members):
            hidden += 1
            continue
        found.append((key, gained, lost))
    names = {k: (users[k].display_name or users[k].code) if k in users else k for k, _, _ in found}
    twins = Counter(names.values())
    shown = [
        PersonScopeChange(
            id=key,
            name=names[key]
            if twins[names[key]] < 2 or key not in users
            else f"{names[key]}（{users[key].code}）",
            gained=gained[:SCOPE_VALUE_LIMIT],
            lost=lost[:SCOPE_VALUE_LIMIT],
            gained_more=max(0, len(gained) - SCOPE_VALUE_LIMIT),
            lost_more=max(0, len(lost) - SCOPE_VALUE_LIMIT),
        )
        for key, gained, lost in found
    ]
    shown.sort(key=lambda p: (p.name, p.id))
    return MatchChange(
        user_match=after.user_match,
        before_people=before_report.people,
        after_people=after_report.people,
        lost=lost_people,
        gained=gained_people,
        lost_names=[],
        gained_names=[],
        scope=ScopeChange(
            people=shown[:SCOPE_PEOPLE_LIMIT],
            changed=changed,
            more=max(0, len(shown) - SCOPE_PEOPLE_LIMIT),
            hidden=hidden,
            models=sorted(name for name, _, _ in models),
            checked=len(people),
            truncated=len(differ) > len(examined),
            before_problem=before_report.problem,
            after_problem=after_problem,
        ),
    )


def _values_by_person(
    session: Session, policy: RowPolicy, cache: dict[Any, Any]
) -> dict[str, frozenset[str] | All]:

    tenant = policy.tenant_id
    out: dict[str, frozenset[str] | All] = {}
    table = load_table(session, policy)
    if not isinstance(table, str):
        match = policy.user_match
        custom = match not in BUILTIN_MATCHES
        if ("accounts", match) not in cache:
            accounts: Mapping[str, list[AppUser]] = (
                identity_keys.index(session, tenant, match)
                if custom
                else _accounts(session, tenant, match)
            )
            held = Counter(u.id for users in accounts.values() for u in users)
            cache["accounts", match] = (accounts, held)
        accounts, held = cache["accounts", match]
        clients: set[str] = set()
        if match == "code" and tenant == "default":
            if "clients" not in cache:
                cache["clients"] = {
                    normalize(c)
                    for c in session.scalars(
                        select(ApiClient.client_id).where(ApiClient.enabled.is_(True))
                    )
                }
            clients = cache["clients"]
        for key, values in table.index.items():
            got: frozenset[str] | All = ALL_VALUES if ALL_VALUES in values else values
            if key in clients:
                out[f"client:{key}"] = got
            matched = accounts.get(key, [])
            if len(matched) > 1 and (match == "name" or custom):
                continue
            for user in matched:
                if not (custom and held[user.id] > 1):
                    out[user.id] = got
    if policy.unrestricted_members:
        from modules.governance import access_groups

        named = access_groups.expanded_users(
            session, policy.space_id or "", policy.unrestricted_members
        )
        for uid in session.scalars(
            select(AppUser.id).where(
                AppUser.id.in_(named), AppUser.tenant_id == tenant, AppUser.enabled.is_(True)
            )
        ):
            out[uid] = ALL_VALUES
    return out


def _live_rules(session: Session, policy_id: str) -> list[tuple[str, Any, list[tuple[str, str]]]]:

    from db.models import SemanticModel
    from modules.cube_gateway import registry

    out = []
    for usage in usages(session, policy_id):
        model = session.get(SemanticModel, usage.id)
        if not usage.live or model is None or not model.published_artifact_id:
            continue
        artifact = registry.fetch(session, model.published_artifact_id)
        out.append((usage.name, artifact, choice_rules(artifact.definition.get("row_policy"))))
    return out


def _scope_diff(
    policy_id: str,
    key: str,
    old: frozenset[str] | All,
    new: frozenset[str] | All,
    models: list[tuple[str, Any, list[tuple[str, str]]]],
    others: dict[str, dict[str, frozenset[str] | All]],
) -> tuple[list[str], list[str]]:

    pairs: list[tuple[frozenset[str] | All, frozenset[str] | All]] = []
    if not models:
        pairs.append((old, new))
    for _, artifact, rules in models:
        if any(
            _seen(artifact, m, others[pid].get(key, frozenset())) == frozenset()
            for pid, m in rules
            if pid != policy_id
        ):
            continue

        mine = [m for pid, m in rules if pid == policy_id]
        before = [_seen(artifact, m, old) for m in mine]
        after = [_seen(artifact, m, new) for m in mine]
        none: frozenset[str] = frozenset()
        if none in before:
            before = [none] * len(mine)
        if none in after:
            after = [none] * len(mine)
        pairs += zip(before, after, strict=True)
    gained: set[str] = set()
    lost: set[str] = set()
    for was, now in pairs:
        if was == now:
            continue
        if was == ALL_VALUES:
            lost.add(ALL_VALUES)
        elif now == ALL_VALUES:
            gained.add(ALL_VALUES)
        elif isinstance(was, frozenset) and isinstance(now, frozenset):
            gained |= now - was
            lost |= was - now
    return sorted(gained), sorted(lost)


def _seen(artifact: Any, member: str, got: frozenset[str] | All) -> frozenset[str] | All:

    return got if got == ALL_VALUES else frozenset(_comparable(artifact, member, sorted(got)))


def _comparable(artifact: Any, member: str, values: list[str]) -> list[str]:
    cube_name, _, dimension = member.partition(".")
    cube: dict[str, Any] = next(
        (c for c in artifact.model.get("cubes") or [] if c.get("name") == cube_name), {}
    )
    binding = (artifact.definition.get("bindings") or {}).get(cube_name) or {}
    columns = binding.get("columns") or []
    return warehouse.comparable_values(cube, columns, dimension, values)


def rule_values(
    session: Session,
    artifact: Any,
    policy_id: str,
    member: str,
    *,
    tenant: str,
    actor: str,
    actor_type: str,
) -> list[str] | All:

    policy = session.get(RowPolicy, policy_id)
    if policy is None:
        return []
    values = values_for(session, policy, tenant=tenant, actor=actor, actor_type=actor_type)
    if values == ALL_VALUES:
        return ALL_VALUES
    return _comparable(artifact, member, sorted(values))


def decide(
    session: Session,
    *,
    tenant: str,
    actor: str,
    actor_type: str,
    artifact_id: str,
    model_key: str,
    view_as: str | None = None,
) -> RowFilterDecision:

    from modules.cube_gateway import registry, view_access

    artifact = registry.fetch(session, artifact_id)
    if artifact.compilation_key != model_key:
        raise ForbiddenError("查询产物与模型不符")
    from db.models import SemanticModel
    from modules.governance.cube_context import (
        authorize_internal_model,
        authorize_internal_preview,
        authorize_internal_profile,
    )

    model_id = artifact.definition.get("semantic_model")
    if not isinstance(model_id, str) or not model_id:
        raise ForbiddenError("查询产物缺少可授权的语义模型")
    preview = artifact.definition.get("preview")

    deployed = (
        session.connection()
        .execute(
            select(SemanticModel.__table__.c.id).where(SemanticModel.__table__.c.id == model_id)
        )
        .first()
    )
    if isinstance(preview, dict) and deployed is None:
        space_id = preview.get("space_id")
        if not isinstance(space_id, str) or not space_id:
            raise ForbiddenError("预览产物缺少所属空间")
        if isinstance(preview.get("profile"), dict):
            authorize_internal_profile(
                session,
                tenant=tenant,
                actor=actor,
                actor_type=actor_type,
                space_id=space_id,
                target=preview["profile"],
            )
        else:
            authorize_internal_preview(
                session, tenant=tenant, actor=actor, actor_type=actor_type, space_id=space_id
            )
    else:
        authorize_internal_model(
            session, tenant=tenant, actor=actor, actor_type=actor_type, model_id=model_id
        )
    groups: list[str] | None = None
    if view_access.has_policies(artifact.model) and actor_type == "user":
        space = session.get(SemanticModel, model_id)
        groups = view_access.groups_for(
            session,
            tenant,
            space.space_id if space is not None else None,
            view_as or actor,
            model=space.id if space is not None else model_id,
            compiled=artifact.model,
        )
    choice = artifact.definition.get("row_policy") or {}
    rules = choice_rules(choice)
    if not rules:
        return RowFilterDecision(none=True, groups=groups)

    filters: list[RowFilter] = []
    for policy_id, member in rules:
        values = rule_values(
            session,
            artifact,
            policy_id,
            member,
            tenant=tenant,
            actor=view_as or actor,
            actor_type="user" if view_as else actor_type,
        )
        if isinstance(values, list):
            filters.append(RowFilter(member=member, values=values))
    if not filters:
        return RowFilterDecision(all=True, groups=groups)
    public = [str(name) for name in choice.get("public_cubes") or []]
    if len(filters) == 1:
        only = filters[0]
        return RowFilterDecision(
            member=only.member,
            values=only.values,
            filters=filters,
            public_cubes=public,
            groups=groups,
        )
    return RowFilterDecision(filters=filters, public_cubes=public, groups=groups)


def usages(session: Session, policy_id: str) -> list[RowPolicyUsage]:

    from db.models import CubeModelArtifact, SemanticModel

    def member_of(choice: object) -> str | None:
        return next((m for rule, m in choice_rules(choice) if rule == policy_id), None)

    stmt = select(SemanticModel).where(SemanticModel.environment_id.is_(None))
    policy = session.get(RowPolicy, policy_id)
    if policy is not None and policy.space_id:
        stmt = stmt.where(SemanticModel.space_id == policy.space_id)
    out: list[RowPolicyUsage] = []
    for model in session.scalars(stmt):
        draft = model.draft or {}
        member = member_of(draft.get("row_policy"))
        live = False
        if model.published_artifact_id:
            record = session.get(CubeModelArtifact, model.published_artifact_id)
            published = member_of(((record.definition if record else None) or {}).get("row_policy"))
            if published:
                member, live = published, True
        if member:
            out.append(
                RowPolicyUsage(
                    id=model.id, name=str(draft.get("name") or model.id), member=member, live=live
                )
            )
    return sorted(out, key=lambda u: u.id)


def used_by(session: Session, policy_id: str) -> list[str]:

    return [u.id for u in usages(session, policy_id)]


def table_blockers(
    session: Session,
    principal: Principal | None,
    gone: Mapping[str, set[str] | None],
    *,
    lock: bool = True,
) -> str | None:

    from modules.data_platform import repository
    from modules.governance import spaces

    rules = repository.row_policies_on(session, gone, lock=lock)
    if not rules:
        return None
    reachable = spaces.reachable_ids(session, principal) if principal is not None else set()
    admin = principal is not None and principal.is_admin
    names = {
        a.id: a.name or a.id
        for a in session.scalars(select(TableAsset).where(TableAsset.id.in_(list(gone))))
    }
    shown: list[str] = []
    hidden = 0
    for rule in rules:
        if not (rule.space_id in reachable if rule.space_id else admin):
            hidden += 1
            continue
        cols = gone[rule.dataset_id]
        what = f"表 {names.get(rule.dataset_id, rule.dataset_id)}" + (
            ""
            if cols is None
            else f" 的列「{'、'.join(sorted(cols & {rule.user_column, rule.value_column}))}」"
        )
        models = [u.name for u in usages(session, rule.id) if u.live]
        shown.append(
            f"{what} ← 行权限规则「{rule.name}」"
            + (f" ← 在线模型 {'、'.join(models)}" if models else "")
        )
    if hidden:
        shown.append(f"另有 {hidden} 条你看不到的空间里的规则")
    return (
        "这些表还是行权限规则的权限表，去掉后用规则的模型取数会全空："
        + "；".join(shown)
        + "。先把规则换到别的权限表，或只下线没人用的表"
    )


def data_version(session: Session, asset: TableAsset) -> RowPolicyDataVersion | None:

    version = session.scalars(
        select(DataVersion).where(DataVersion.source_id == asset.id, DataVersion.is_current)
    ).first()
    if version is None:
        return None
    rows = (version.row_counts or {}).get(asset.table_name or asset.id)
    source = (
        "dataset"
        if asset.owner_dataset_id
        else session.scalars(
            select(LandingJob.source).where(
                LandingJob.dataset_id == asset.id, LandingJob.version_id == version.version_id
            )
        ).first()
    )
    return RowPolicyDataVersion(
        version_id=version.version_id,
        created_at=version.created_at,
        rows=None if rows is None else int(rows),
        source=source,
    )


def suggest_columns(session: Session, asset: TableAsset) -> ColumnSuggestions:

    import duckdb

    columns = [str(c.get("column")) for c in asset.columns or []]
    try:
        version = versioning.resolve_version(session, asset.id, None)
    except AppError:
        return ColumnSuggestions(columns=columns, user=[])
    path = VersionLayout(
        get_settings().data_root, version.source_id, version.version_id
    ).table_path(asset.table_name or asset.id)
    known = {m: set(_accounts(session, asset.tenant_id, m)) for m in ("code", "email", "name")}
    for key_id in session.scalars(
        select(IdentityKey.id).where(IdentityKey.tenant_id == asset.tenant_id)
    ):
        known[key_id] = set(identity_keys.index(session, asset.tenant_id, key_id))
    matches: list[ColumnMatch] = []
    for column in columns:
        quoted = '"' + column.replace('"', '""') + '"'
        rows = (
            duckdb.connect()
            .execute(
                f"SELECT DISTINCT CAST({quoted} AS VARCHAR) FROM read_parquet(?) LIMIT 1000",
                [str(path)],
            )
            .fetchall()
        )
        sample = {normalize(v) for (v,) in rows} - {""}
        if not sample:
            continue
        for match, keys in known.items():
            rate = len(sample & keys) / len(sample)
            if rate > 0:
                matches.append(
                    ColumnMatch(column=column, user_match=match, hit_rate=rate, sampled=len(sample))
                )
    matches.sort(key=lambda m: m.hit_rate, reverse=True)
    return ColumnSuggestions(columns=columns, user=matches)


_PLAIN_COLUMN = re.compile(r'^\{CUBE\}\.(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_]*))$')


def suggest_members(session: Session, draft: Any, policy: RowPolicy) -> list[MemberMatch]:

    import duckdb

    from modules.semantic_models import service as models

    table = load_table(session, policy)
    if isinstance(table, str):
        return []
    wanted = {v for values in table.index.values() for v in values} - {ALL_VALUES}
    if not wanted:
        return []
    out: list[MemberMatch] = []
    for cube in draft.native.get("cubes", []):
        binding = draft.bindings.get(cube.get("name"))
        if binding is None or binding.registration_id:
            continue
        try:
            spec = models.binding_dataset(session, binding)
            version = versioning.resolve_version(session, spec.id, None)
        except AppError:
            continue
        path = VersionLayout(
            get_settings().data_root, version.source_id, version.version_id
        ).table_path(spec.table or spec.id)
        for dimension in cube.get("dimensions", []):
            match = _PLAIN_COLUMN.match(str(dimension.get("sql", "")).strip())
            if not match or dimension.get("type") not in ("string", "number"):
                continue
            column = (match.group(1) or "").replace('""', '"') or match.group(2)
            quoted = '"' + column.replace('"', '""') + '"'
            rows = (
                duckdb.connect()
                .execute(
                    f"SELECT DISTINCT CAST({quoted} AS VARCHAR) FROM read_parquet(?) LIMIT 1000",
                    [str(path)],
                )
                .fetchall()
            )
            sample = {str(v).strip() for (v,) in rows if v is not None}
            overlap = len(sample & wanted) / len(wanted)
            if overlap > 0:
                out.append(
                    MemberMatch(
                        member=f"{cube['name']}.{dimension['name']}",
                        overlap=overlap,
                        sampled=len(sample),
                    )
                )
    return sorted(out, key=lambda m: m.overlap, reverse=True)


STALE_MISSED_RUNS = 2

STALE_GRACE = timedelta(hours=1)

StaleState = Literal["failed", "stale", "paused"]


def table_stale(
    session: Session, asset: TableAsset, now: datetime
) -> tuple[StaleState, datetime | None] | None:

    from db.code_models import CodeEnvironment, CodeRepo
    from db.models import CollectionJob, DatasetCollection
    from db.task_models import TaskSchedule
    from modules.data_platform.materialize import internal_asset_id
    from modules.flow.repository import TERMINAL_RUN_STATUSES

    collection_id = asset.owner_dataset_id
    if asset.origin != "dataset_internal" or not collection_id or asset.deleted_at is not None:
        return None
    collection = session.get(DatasetCollection, collection_id)
    if collection is None:
        return None

    def covers(tables: list[Any] | None) -> bool:
        return not tables or asset.id in {internal_asset_id(collection_id, str(t)) for t in tables}

    plans = [
        p
        for p in session.scalars(
            select(TaskSchedule).where(
                TaskSchedule.kind == "dataset", TaskSchedule.target_id == collection_id
            )
        )
        if covers(p.tables)
    ]
    if collection.space_id and collection.environment_id is None:
        plans += list(
            session.scalars(
                select(TaskSchedule)
                .join(CodeEnvironment, CodeEnvironment.id == TaskSchedule.target_id)
                .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
                .where(
                    TaskSchedule.kind == "environment",
                    CodeEnvironment.name == "production",
                    CodeEnvironment.change_id.is_(None),
                    CodeRepo.space_id == collection.space_id,
                )
            )
        )
    if not plans:
        return None
    try:
        as_of: datetime | None = _aware(
            versioning.resolve_version(session, asset.id, None).created_at
        )
    except AppError:
        as_of = None
    last = next(
        (
            job
            for job in session.scalars(
                select(CollectionJob)
                .where(
                    CollectionJob.collection_id == collection_id,
                    CollectionJob.kind.in_(("refresh", "publish")),
                    CollectionJob.deployment_id.is_(None),
                    CollectionJob.change_id.is_(None),
                    CollectionJob.status.in_(TERMINAL_RUN_STATUSES),
                )
                .order_by(CollectionJob.created_at.desc())
                .limit(20)
            )
            if job.status != "cancelled" and covers(job.requested_tables)
        ),
        None,
    )
    if last is not None and last.status == "failed":
        failed_at = _aware(last.finished_at or last.created_at)
        if as_of is None or as_of < failed_at:
            return "failed", as_of
    active = [p for p in plans if p.enabled]
    due = [d for d in (_due(p, as_of) for p in active or plans) if d is not None]
    if due and min(due) < now:
        return ("stale" if active else "paused"), as_of
    return None


def _due(plan: Any, as_of: datetime | None) -> datetime | None:

    begun = _aware(plan.updated_at if plan.enabled else plan.created_at)
    start = max(as_of, begun) if as_of is not None else begun
    if plan.stale_after_hours:
        return start + timedelta(hours=plan.stale_after_hours)
    if plan.trigger_mode != "cron" or not plan.cron:
        return None
    from core import cron

    try:
        trigger = cron.trigger(plan.cron, plan.timezone)
    except Exception:  # noqa: BLE001
        return None
    fire: datetime | None = start
    for _ in range(STALE_MISSED_RUNS):
        fire = trigger.get_next_fire_time(None, fire + timedelta(seconds=1)) if fire else None
    return fire + STALE_GRACE if fire else None


def _aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
