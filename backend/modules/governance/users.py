from __future__ import annotations

import functools
import re
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from contracts.errors import (
    ConflictError,
    ForbiddenError,
    LicenseRequiredError,
    NotFoundError,
    UnauthenticatedError,
)
from contracts.user import (
    CODE_PATTERN,
    UserCreate,
    UserIdentityOut,
    UserPatch,
    UserSummary,
    UserTokenCreate,
    UserTokenOut,
    normalize_code,
)
from core import edition
from core.crypto import generate_access_token, hash_password, token_digest, verify_password
from core.logging import get_logger
from db.models import AppUser, OidcProvider, UserIdentity, UserToken
from db.session import side_transaction
from modules.governance import directory_sync, people

logger = get_logger(__name__)

TOKEN_PREFIX = "pat_"


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def summary(session: Session, user: AppUser) -> UserSummary:
    return UserSummary(
        id=user.id,
        tenant_id=user.tenant_id,
        code=user.code,
        email=user.email or "",
        email_verified=user.email_verified,
        display_name=user.display_name or "",
        role=user.role,
        enabled=user.enabled,
        remark=user.remark,
        identities=list_identities(session, user.id),
        has_password=bool(user.password_hash),
        can_change_password=can_change_own_password(user),
        token_count=session.scalar(
            select(func.count())
            .select_from(UserToken)
            .where(UserToken.user_id == user.id, UserToken.enabled.is_(True))
        )
        or 0,
        created_at=_iso(user.created_at),
        last_login_at=_iso(user.last_login_at),
        source_provider_id=user.source_provider_id or "",
        source_label=_provider_label(session, user.source_provider_id),
        directory_groups=directory_sync.names_of_user(session, user),
        manager_id=user.manager_id or "",
        manager_name=_name(session, user.manager_id),
        manager_manual=user.manager_manual,
        manager_pending=bool(user.manager_external_id) and not user.manager_id,
        self_signup=user.self_signup,
    )


def _name(session: Session, user_id: str | None) -> str:
    if not user_id:
        return ""
    row = session.get(AppUser, user_id)
    return (row.display_name or row.code) if row is not None else ""


def _provider_label(session: Session, provider_id: str | None) -> str:
    if not provider_id:
        return ""
    return (
        session.scalar(select(OidcProvider.display_name).where(OidcProvider.id == provider_id))
        or provider_id
    )


def require_enabled(session: Session, user_id: str) -> None:

    enabled = session.scalar(select(AppUser.enabled).where(AppUser.id == user_id))
    if enabled is False:
        raise ForbiddenError("你的账号已被停用。需要继续使用请联系管理员恢复。")


def live_state(session: Session, user_id: str) -> tuple[str, int] | None:

    row = session.execute(
        select(AppUser.role, AppUser.auth_version, AppUser.enabled).where(AppUser.id == user_id)
    ).first()
    if row is None:
        return None
    role, auth_version, enabled = row
    if not enabled:
        raise ForbiddenError("你的账号已被停用。需要继续使用请联系管理员恢复。")
    return role, auth_version


def claim_sources(provider_id: str) -> tuple[str | None, ...]:

    return (None, provider_id)


def claimable_source(provider_id: str) -> ColumnElement[bool]:

    named = [p for p in claim_sources(provider_id) if p is not None]
    clause = AppUser.source_provider_id.in_(named)
    return (
        or_(AppUser.source_provider_id.is_(None), clause)
        if None in claim_sources(provider_id)
        else clause
    )


def may_claim_source(user: AppUser, provider_id: str) -> bool:

    return user.source_provider_id in claim_sources(provider_id)


def upsert_from_claims(
    session: Session,
    *,
    tenant_id: str = "default",
    provider_id: str = "",
    issuer: str,
    subject: str,
    email: str | None,
    email_verified: bool,
    display_name: str | None,
    external_id: str | None = None,
    auto_provision: bool = True,
    match_target: str | None = None,
    match_value: str | None = None,
    match_linked: bool = False,
    before_create: Callable[[], None] | None = None,
) -> AppUser:

    identity = _find_identity(session, issuer, subject)
    user = session.get(AppUser, identity.user_id) if identity else None

    if user is not None and user.tenant_id != tenant_id:
        raise ForbiddenError(
            "这个身份已经属于另一个租户的账号，不能在这里登录。请联系平台管理员。",
            params={"reason": "identity_other_tenant"},
        )
    unclaimed = ~select(UserIdentity.id).where(UserIdentity.user_id == AppUser.id).exists()

    if user is None and match_target:
        user = _match_account(
            session, tenant_id, provider_id, match_target, match_value, linked_ok=match_linked
        )
        if user is None and email and auto_provision:
            taken = session.scalars(
                select(AppUser.id).where(
                    AppUser.tenant_id == tenant_id,
                    func.lower(func.trim(AppUser.email)) == email.strip().lower(),
                )
            ).first()
            if taken is not None:
                raise ConflictError(
                    f"邮箱 {email} 在系统里已经有账号了，但按这个登录方式设定的匹配规则认不到它。"
                    "请先用原来的方式登录，到「设置 → 账号 → 登录方式」里点「绑定」；"
                    "或请管理员核对登录方式的匹配规则。",
                    params={"reason": "email_taken", "email": email},
                )

    if user is None and external_id and provider_id and not match_target:
        user = session.scalars(
            select(AppUser).where(
                AppUser.tenant_id == tenant_id,
                AppUser.source_provider_id == provider_id,
                AppUser.external_id == external_id,
                unclaimed,
            )
        ).first()

    if user is None and email and not match_target:
        scoped = select(AppUser).where(AppUser.tenant_id == tenant_id, AppUser.email == email)
        if email_verified:
            user = session.scalars(scoped.where(AppUser.email_verified.is_(True))).first()

        if user is None:
            user = session.scalars(
                scoped.where(
                    unclaimed,
                    claimable_source(provider_id),
                )
            ).first()

        if user is None and session.scalars(scoped.limit(1)).first() is not None:
            raise ConflictError(
                f"邮箱 {email} 在系统里已经有账号了，但这个登录方式还没接到它上面。"
                "为了安全，系统不会自动合并：请先用原来的方式（口令或另一个单点登录）登录，"
                "到「设置 → 账号 → 登录方式」里点「绑定」，以后就能直接用这个方式登录。"
                "想不起原来怎么登录的，请联系管理员。",
                params={"reason": "email_taken", "email": email},
            )

    if user is None and not auto_provision and _bootstrap_role(session, tenant_id) != "admin":
        message = not_provisioned_message(session, tenant_id, email or display_name)
        if match_target and not match_value:
            message += (
                "（登录方式没有返回用来认账号的字段，请管理员核对登录方式的匹配规则和应用权限）"
            )
        raise ForbiddenError(message, params={"reason": "not_provisioned"})

    if user is None:
        if before_create is not None:
            before_create()
        require_user_slot(session)
        user = AppUser(
            tenant_id=tenant_id,
            email=email,
            email_verified=email_verified,
            display_name=display_name,
            role=_bootstrap_role(session, tenant_id),
            code=allocate_code(session, tenant_id, email or subject),
        )
        session.add(user)

    if user.id is not None:
        require_enabled(session, user.id)

    if external_id and provider_id and user.external_id is None:
        taken = session.scalar(
            select(AppUser.id).where(
                AppUser.tenant_id == tenant_id,
                AppUser.source_provider_id == provider_id,
                AppUser.external_id == external_id,
            )
        )
        if taken is None and may_claim_source(user, provider_id):
            user.source_provider_id = provider_id
            user.external_id = external_id
            session.flush()
            directory_sync.hooks().after_claim(session, user)

    user.email = email or user.email
    user.email_verified = email_verified or user.email_verified
    user.display_name = display_name or user.display_name
    user.last_login_at = datetime.now(timezone.utc)
    session.flush()

    if identity is None:
        session.add(
            UserIdentity(
                tenant_id=tenant_id,
                user_id=user.id,
                provider_id=provider_id,
                issuer=issuer,
                subject=subject,
                email=email or "",
            )
        )
        session.flush()

    directory_sync.hooks().after_login(session, user, provider_id)
    return user


NEEDS_ADMIN_LINK = (
    "这个账号需要管理员先绑定：为了安全，系统不会按{what}自动把它交给新的登录方式。"
    "请先用原来的方式（口令或另一个单点登录）登录，到「设置 → 账号 → 登录方式」里点「绑定」；"
    "想不起原来怎么登录的，请联系管理员。"
)


def match_candidates(
    session: Session, tenant_id: str, provider_id: str, target: str, value: str | None
) -> tuple[list[AppUser], str, str]:

    from modules.governance import identity_keys

    found: list[AppUser] = []
    if target == "email":
        wanted = (value or "").strip().lower()
        what = "邮箱"
        if wanted:
            found = list(
                session.scalars(
                    select(AppUser).where(
                        AppUser.tenant_id == tenant_id,
                        func.lower(func.trim(AppUser.email)) == wanted,
                    )
                )
            )
    elif target.startswith("key:"):
        wanted = identity_keys.normalize(value)
        what = "权限键"
        if wanted:
            with identity_keys.in_tenant(session, tenant_id):
                found = identity_keys.index(session, tenant_id, target[4:]).get(wanted, [])
    else:
        return [], "", ""
    return [u for u in found if may_claim_source(u, provider_id)], what, wanted


def _match_account(
    session: Session,
    tenant_id: str,
    provider_id: str,
    target: str,
    value: str | None,
    *,
    linked_ok: bool = False,
) -> AppUser | None:

    from modules.governance import identity_keys

    found, what, wanted = match_candidates(session, tenant_id, provider_id, target, value)
    if not wanted:
        return None
    if len(found) > 1:
        raise ForbiddenError(
            f"系统里有 {len(found)} 个账号的{what}都是 {value}，不知道该认哪一个。"
            "请管理员先处理重复的账号，再登录。",
            params={"reason": "match_ambiguous", "count": len(found)},
        )
    if not found:
        return None
    (user,) = found
    if target.startswith("key:"):
        with identity_keys.in_tenant(session, tenant_id):
            state, resolved = identity_keys.resolve(
                session, tenant_id, user, target[4:], fresh=True
            )
        if state != "ok" or resolved != wanted:
            raise ForbiddenError(
                f"{what} {value} 对应的账号在这个键下的值有冲突或重复，不能按它认领。"
                "请管理员先核对这个账号的权限键。",
                params={"reason": "match_key_unresolved", "state": state},
            )
    if not user.enabled:
        raise ForbiddenError(
            "你的账号已被停用。需要继续使用请联系管理员恢复。", params={"reason": "match_disabled"}
        )
    providers = set(
        session.scalars(select(UserIdentity.provider_id).where(UserIdentity.user_id == user.id))
    )

    if user.role == "admin":
        raise ForbiddenError(NEEDS_ADMIN_LINK.format(what=what), params={"reason": "match_admin"})
    if provider_id in providers:
        raise ForbiddenError(
            NEEDS_ADMIN_LINK.format(what=what), params={"reason": "match_same_provider"}
        )

    if (providers or user.password_hash) and not linked_ok:
        raise ForbiddenError(
            NEEDS_ADMIN_LINK.format(what=what), params={"reason": "match_needs_link"}
        )
    return user


@functools.cache
def _dummy_hash() -> str:

    return hash_password("not-a-real-password")


def authenticate(session: Session, *, username: str, password: str) -> AppUser:

    key = username.strip().lower()

    rows = session.scalars(
        select(AppUser).where(or_(AppUser.code == key, func.lower(AppUser.email) == key))
    ).all()
    candidates = [u for u in rows if u.password_hash]

    if not candidates:
        verify_password(password, _dummy_hash())
    matched = [u for u in candidates if verify_password(password, u.password_hash)]
    if len(matched) != 1:
        raise UnauthenticatedError("账号或口令不对")
    user = matched[0]
    if not user.enabled:
        raise ForbiddenError("你的账号已被停用。需要继续使用请联系管理员恢复。")
    user.last_login_at = datetime.now(timezone.utc)
    return user


def by_access_token(session: Session, token: str) -> AppUser | None:

    return _live_token_user(session, access_token_record(session, token))


def live_access_token(session: Session, token: str) -> tuple[AppUser, UserToken] | None:

    record = access_token_record(session, token)
    user = _live_token_user(session, record)
    return None if user is None or record is None else (user, record)


def access_token_record(session: Session, token: str) -> UserToken | None:
    return session.scalars(
        select(UserToken).where(UserToken.token_hash == token_digest(token))
    ).first()


def by_access_token_id(session: Session, token_id: str) -> AppUser | None:

    record = session.get(UserToken, token_id, populate_existing=True)
    if record is not None and record.scopes is not None:
        return None
    return _live_token_user(session, record)


def _live_token_user(session: Session, record: UserToken | None) -> AppUser | None:
    if record is None or not record.enabled:
        return None
    if record.expires_at and record.expires_at <= datetime.now(timezone.utc):
        return None
    user = session.get(AppUser, record.user_id)
    if user is None or not user.enabled:
        return None

    _touch(session, record)
    return user


_TOUCH_EVERY = timedelta(minutes=1)


def _touch(session: Session, record: UserToken) -> None:

    now = datetime.now(timezone.utc)
    if record.last_used_at and now - record.last_used_at < _TOUCH_EVERY:
        return
    stale = or_(UserToken.last_used_at.is_(None), UserToken.last_used_at < now - _TOUCH_EVERY)
    target = (
        select(UserToken.id)
        .where(UserToken.id == record.id, stale)
        .with_for_update(skip_locked=True)
        .scalar_subquery()
    )
    try:
        with side_transaction(session) as own:
            own.execute(update(UserToken).where(UserToken.id == target).values(last_used_at=now))
    except Exception as exc:  # noqa: BLE001
        logger.warning("token_touch_failed", error=str(exc))


def list_users(session: Session, tenant_id: str, keyword: str = "") -> list[UserSummary]:
    if keyword.strip():
        found = people.search(session, tenant_id, keyword, limit=200, include_disabled=True)
        order = {p.user_id: i for i, p in enumerate(found)}
        users = session.scalars(
            select(AppUser).where(AppUser.tenant_id == tenant_id, AppUser.id.in_(list(order)))
        )
        return [summary(session, u) for u in sorted(users, key=lambda u: order[u.id])]
    query = select(AppUser).where(AppUser.tenant_id == tenant_id)
    return [
        summary(session, u)
        for u in session.scalars(query.order_by(AppUser.code, AppUser.id).limit(500))
    ]


def get_user(session: Session, tenant_id: str, user_id: str) -> AppUser:
    user = session.execute(
        select(AppUser).where(AppUser.id == user_id, AppUser.tenant_id == tenant_id)
    ).scalar_one_or_none()
    if user is None:
        raise NotFoundError(f"用户 {user_id} 不存在")
    return user


def allocate_code(session: Session, tenant_id: str, seed: str) -> str:

    base = re.sub(r"[^a-z0-9._-]", "_", seed.split("@", 1)[0].strip().lower())
    base = base.lstrip("._-") or "user"
    if not CODE_PATTERN.match(base):
        base = "user"
    candidate, suffix = base[:64], 1
    while session.scalar(
        select(AppUser.id).where(AppUser.tenant_id == tenant_id, AppUser.code == candidate)
    ):
        suffix += 1
        candidate = f"{base[: 63 - len(str(suffix))]}-{suffix}"
    return candidate


def require_user_slot(session: Session) -> None:

    cap = edition.limit(session, "max_users")
    if cap is None:
        return
    count = session.scalar(select(func.count()).select_from(AppUser).where(AppUser.enabled))
    if (count or 0) >= cap:
        raise LicenseRequiredError(
            f"激活码最多 {cap} 个账号，现在已经启用了 {count} 个："
            "停用不用的账号，或换一张人数更多的激活码",
            params={"feature": "max_users", "limit": cap},
        )


TenantSlotCheck = Callable[[Session, str], None]

_tenant_slot: TenantSlotCheck | None = None


def set_tenant_slot(check: TenantSlotCheck | None) -> None:

    global _tenant_slot
    _tenant_slot = check


def require_tenant_slot(session: Session, tenant_id: str) -> None:

    if _tenant_slot is None:
        raise LicenseRequiredError(
            "社区版只有默认租户：把登录方式接到别的租户需要商业版的多租户功能",
            params={"feature": "multi_tenant"},
        )
    _tenant_slot(session, tenant_id)


def create_user(session: Session, tenant_id: str, body: UserCreate) -> AppUser:

    _require_free_code(session, tenant_id, body.code)
    require_user_slot(session)
    user = AppUser(
        tenant_id=tenant_id,
        code=body.code,
        email=body.email or None,
        email_verified=False,
        display_name=body.display_name or body.code,
        role=body.role,
        remark=body.remark,
        password_hash=hash_password(body.password) if body.password else "",
    )
    session.add(user)
    session.flush()
    return user


def patch_user(
    session: Session, tenant_id: str, user_id: str, body: UserPatch, *, actor_id: str
) -> AppUser:
    user = get_user(session, tenant_id, user_id)
    if body.code is not None and body.code != user.code:
        _require_free_code(session, tenant_id, body.code)
        user.code = body.code
    if body.email is not None:
        user.email = body.email or None
        user.email_verified = False
    if body.display_name is not None:
        user.display_name = body.display_name
    if body.remark is not None:
        user.remark = body.remark

    demoted = body.role is not None and body.role != user.role
    disabled = body.enabled is not None and body.enabled != user.enabled
    if body.enabled is True and not user.enabled:
        require_user_slot(session)
    if demoted or disabled:
        if user.role == "admin" and (body.role == "viewer" or body.enabled is False):
            _require_another_admin(session, tenant_id, user.id, actor_id)
        if body.role is not None:
            user.role = body.role
        if body.enabled is not None:
            user.enabled = body.enabled

        user.auth_version += 1
    session.flush()
    return user


def can_change_own_password(user: AppUser) -> bool:

    return bool(user.password_hash)


def set_password(session: Session, user: AppUser, password: str) -> None:
    user.password_hash = hash_password(password)
    user.auth_version += 1


def _find_identity(session: Session, issuer: str, subject: str) -> UserIdentity | None:
    return session.scalars(
        select(UserIdentity).where(UserIdentity.issuer == issuer, UserIdentity.subject == subject)
    ).first()


def list_identities(session: Session, user_id: str) -> list[UserIdentityOut]:
    from contracts.oidc import PRESETS_BY_KIND, match_preset
    from db.models import OidcProvider

    rows = session.scalars(
        select(UserIdentity).where(UserIdentity.user_id == user_id).order_by(UserIdentity.linked_at)
    ).all()
    labels = {p.id: p.display_name for p in session.scalars(select(OidcProvider)).all()}
    out: list[UserIdentityOut] = []
    for row in rows:
        preset = PRESETS_BY_KIND[match_preset(row.issuer)]
        out.append(
            UserIdentityOut(
                id=row.id,
                provider_id=row.provider_id,
                provider_label=labels.get(row.provider_id) or preset.label,
                icon=preset.icon,
                issuer=row.issuer,
                subject=row.subject,
                email=row.email,
                linked_at=_iso(row.linked_at),
            )
        )
    return out


def link_identity(
    session: Session,
    user: AppUser,
    *,
    provider_id: str,
    issuer: str,
    subject: str,
    email: str,
) -> UserIdentity:

    existing = _find_identity(session, issuer, subject)
    if existing is not None:
        if existing.user_id != user.id:
            raise ConflictError("这个身份已经绑在另一个账号上了")
        return existing
    identity = UserIdentity(
        tenant_id=user.tenant_id,
        user_id=user.id,
        provider_id=provider_id,
        issuer=issuer,
        subject=subject,
        email=email,
    )
    session.add(identity)
    session.flush()
    return identity


def unlink_identity(session: Session, user: AppUser, identity_id: str) -> None:

    identity = session.get(UserIdentity, identity_id)
    if identity is None or identity.user_id != user.id:
        raise NotFoundError("没有这条绑定")
    remaining = (
        session.scalar(
            select(func.count()).select_from(UserIdentity).where(UserIdentity.user_id == user.id)
        )
        or 0
    ) - 1
    if remaining <= 0 and not user.password_hash:
        raise ForbiddenError("这是最后一个登录方式，解绑之后你就进不来了——请管理员先给你设一个口令")
    session.delete(identity)


def _token_out(record: UserToken) -> UserTokenOut:
    return UserTokenOut(
        id=record.id,
        name=record.name,
        enabled=record.enabled,
        prefix=record.prefix,
        created_at=_iso(record.created_at),
        last_used_at=_iso(record.last_used_at),
        expires_at=_iso(record.expires_at),
        scopes=list(record.scopes) if record.scopes is not None else None,
    )


def list_tokens(session: Session, user_id: str) -> list[UserTokenOut]:
    return [
        _token_out(t)
        for t in session.scalars(
            select(UserToken).where(UserToken.user_id == user_id).order_by(UserToken.created_at)
        )
    ]


def create_token(
    session: Session, user: AppUser, body: UserTokenCreate
) -> tuple[str, UserTokenOut]:

    from modules.governance.mcp_oauth import compact_scopes

    token = generate_access_token()
    record = UserToken(
        tenant_id=user.tenant_id,
        user_id=user.id,
        name=body.name,
        token_hash=token_digest(token),
        prefix=token[:12],
        expires_at=(
            datetime.now(timezone.utc) + timedelta(days=body.expires_in_days)
            if body.expires_in_days
            else None
        ),
        scopes=compact_scopes(body.scopes) if body.scopes is not None else None,
    )
    session.add(record)
    session.flush()
    return token, _token_out(record)


def revoke_token(session: Session, user_id: str, token_id: str) -> UserTokenOut:

    record = session.get(UserToken, token_id)
    if record is None or record.user_id != user_id:
        raise NotFoundError("没有这把令牌")
    record.enabled = False
    session.flush()
    return _token_out(record)


def delete_token(session: Session, user_id: str, token_id: str) -> None:
    record = session.get(UserToken, token_id)
    if record is None or record.user_id != user_id:
        raise NotFoundError("没有这把令牌")
    session.delete(record)


def _require_free_code(session: Session, tenant_id: str, code: str) -> None:
    code = normalize_code(code)
    taken = session.scalar(
        select(AppUser.id).where(AppUser.tenant_id == tenant_id, AppUser.code == code)
    )
    if taken:
        raise ConflictError(f"登录码「{code}」已经被用了")


def _require_another_admin(session: Session, tenant_id: str, user_id: str, actor_id: str) -> None:

    if user_id == actor_id:
        raise ForbiddenError("不能改自己的角色或启用状态，找另一个管理员操作")
    others = session.scalar(
        select(func.count())
        .select_from(AppUser)
        .where(
            AppUser.tenant_id == tenant_id,
            AppUser.role == "admin",
            AppUser.enabled.is_(True),
            AppUser.id != user_id,
        )
    )
    if not others:
        raise ForbiddenError("这是最后一个管理员，停用或降级之后没人能管理系统了")


def not_provisioned_message(session: Session, tenant_id: str, who: str | None) -> str:

    admins = session.execute(
        select(AppUser.display_name, AppUser.code, AppUser.email)
        .where(
            AppUser.tenant_id == tenant_id,
            AppUser.role == "admin",
            AppUser.enabled.is_(True),
        )
        .order_by(AppUser.display_name, AppUser.code)
        .limit(5)
    ).all()
    names = "、".join(
        f"{name or code}（{mail}）" if mail else (name or code) for name, code, mail in admins
    )
    account = f"{who} 的" if who else "你的"
    return f"{account}账号还没有开通平台权限，需要管理员授权后才能使用。" + (
        f"请联系管理员开通：{names}" if names else "请联系系统管理员开通"
    )


def _bootstrap_role(session: Session, tenant_id: str = "default") -> str:

    exists = session.scalars(
        select(AppUser.id).where(AppUser.tenant_id == tenant_id).limit(1)
    ).first()
    return "viewer" if exists else "admin"
