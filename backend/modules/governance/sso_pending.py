from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.errors import ConflictError, InvalidRequestError, NotFoundError
from contracts.sso_pending import (
    SsoBatchBind,
    SsoBatchResult,
    SsoBatchRow,
    SsoPendingCandidate,
    SsoPendingOut,
)
from db.models import AppUser, OidcProvider, SsoPendingClaim, UserIdentity
from modules.governance import oidc, users
from modules.governance.oidc import OidcIdentity

RECORDED = {
    "match_ambiguous",
    "match_admin",
    "match_same_provider",
    "match_needs_link",
    "match_disabled",
    "match_key_unresolved",
    "not_provisioned",
    "email_taken",
}


def record(
    session: Session,
    provider: OidcProvider,
    identity: OidcIdentity,
    match_value: str | None,
    reason: str,
    message: str,
) -> None:

    rule = oidc.match_rule(provider)
    candidates: list[str] = []
    if rule is not None:
        found, _, _ = users.match_candidates(
            session, provider.tenant_id, provider.id, rule[1], match_value
        )
        candidates = [u.id for u in found][:20]
    row = session.scalars(
        select(SsoPendingClaim).where(
            SsoPendingClaim.provider_id == provider.id,
            SsoPendingClaim.subject == identity.subject,
        )
    ).first()
    if row is None:
        row = SsoPendingClaim(
            tenant_id=provider.tenant_id,
            provider_id=provider.id,
            issuer=identity.issuer,
            subject=identity.subject,
            attempts=0,
        )
        session.add(row)
    row.display_name = (identity.display_name or "")[:200]
    row.email = (identity.email or "")[:320]
    row.match_value = (match_value or "")[:320]
    row.reason = reason[:64]
    row.message = message[:1000]
    row.candidates = candidates
    row.attempts = (row.attempts or 0) + 1
    row.status = "pending"
    row.resolved_by = row.resolved_user_id = None
    row.resolved_at = None
    row.updated_at = datetime.now(timezone.utc)
    session.flush()


def _candidate(user: AppUser) -> SsoPendingCandidate:
    return SsoPendingCandidate(
        id=user.id,
        code=user.code,
        display_name=user.display_name or "",
        email=(user.email or "").strip(),
        role=user.role,
    )


def list_pending(session: Session, provider_id: str | None = None) -> list[SsoPendingOut]:
    query = select(SsoPendingClaim).where(SsoPendingClaim.status == "pending")
    if provider_id:
        query = query.where(SsoPendingClaim.provider_id == provider_id)
    rows = session.scalars(query.order_by(SsoPendingClaim.updated_at.desc()).limit(500)).all()
    names = {p.id: p.display_name for p in session.scalars(select(OidcProvider))}
    ids = {uid for row in rows for uid in row.candidates or []}
    people = (
        {u.id: u for u in session.scalars(select(AppUser).where(AppUser.id.in_(ids)))}
        if ids
        else {}
    )
    return [
        SsoPendingOut(
            id=row.id,
            tenant_id=row.tenant_id,
            provider_id=row.provider_id,
            provider_name=names.get(row.provider_id, row.provider_id),
            subject=row.subject,
            display_name=row.display_name,
            email=row.email,
            match_value=row.match_value,
            reason=row.reason,
            message=row.message,
            candidates=[_candidate(people[uid]) for uid in row.candidates or [] if uid in people],
            attempts=row.attempts,
            status=row.status,
            created_at=row.created_at,
            updated_at=row.updated_at,
        )
        for row in rows
    ]


def _pending(session: Session, pending_id: str) -> SsoPendingClaim:
    row = session.get(SsoPendingClaim, pending_id)
    if row is None or row.status != "pending":
        raise NotFoundError("这条待处理不存在或已经处理过了")
    return row


def _resolve(row: SsoPendingClaim, status: str, actor_id: str, user_id: str | None) -> None:
    row.status = status
    row.resolved_by = actor_id
    row.resolved_user_id = user_id
    row.resolved_at = datetime.now(timezone.utc)


def _link(session: Session, row: SsoPendingClaim, user: AppUser) -> None:

    if user.tenant_id != row.tenant_id:
        raise InvalidRequestError("只能绑到这个登录方式所在租户的账号上")
    if not user.enabled:
        raise ConflictError("这个账号已停用，先恢复再绑定")
    other = session.scalars(
        select(UserIdentity.subject).where(
            UserIdentity.user_id == user.id, UserIdentity.provider_id == row.provider_id
        )
    ).first()
    if other is not None and other != row.subject:
        raise ConflictError("这个账号已经接了这个登录方式的另一个身份，先在用户详情里解绑")
    users.link_identity(
        session,
        user,
        provider_id=row.provider_id,
        issuer=row.issuer,
        subject=row.subject,
        email=row.email,
    )


def bind(session: Session, pending_id: str, user_id: str, actor_id: str) -> AppUser:
    row = _pending(session, pending_id)
    user = session.get(AppUser, user_id)
    if user is None:
        raise NotFoundError("账号不存在")
    _link(session, row, user)
    _resolve(row, "bound", actor_id, user.id)
    session.flush()
    return user


def create_account(session: Session, pending_id: str, actor_id: str) -> AppUser:

    row = _pending(session, pending_id)
    email = (row.email or row.match_value).strip()
    if email:
        taken = session.scalar(
            select(AppUser.id).where(
                AppUser.tenant_id == row.tenant_id,
                func.lower(func.trim(AppUser.email)) == email.lower(),
            )
        )
        if taken is not None:
            raise ConflictError("这个邮箱已经有账号了，请用「绑定到某账号」")
    users.require_user_slot(session)
    user = AppUser(
        tenant_id=row.tenant_id,
        email=email or None,
        display_name=row.display_name or None,
        role="viewer",
        code=users.allocate_code(session, row.tenant_id, email or row.subject),
    )
    session.add(user)
    session.flush()
    _link(session, row, user)
    _resolve(row, "created", actor_id, user.id)
    session.flush()
    return user


def ignore(session: Session, pending_id: str, actor_id: str) -> None:
    row = _pending(session, pending_id)
    _resolve(row, "ignored", actor_id, None)
    session.flush()


def batch_preview(session: Session, provider_id: str | None = None) -> list[SsoBatchRow]:

    query = select(SsoPendingClaim).where(
        SsoPendingClaim.status == "pending", SsoPendingClaim.match_value != ""
    )
    if provider_id:
        query = query.where(SsoPendingClaim.provider_id == provider_id)
    out: list[SsoBatchRow] = []
    for row in session.scalars(query.order_by(SsoPendingClaim.updated_at.desc()).limit(2000)):
        found, _, _ = users.match_candidates(
            session, row.tenant_id, row.provider_id, "email", row.match_value
        )
        if len(found) != 1:
            continue
        (user,) = found
        if not user.enabled:
            continue
        other = session.scalars(
            select(UserIdentity.subject).where(
                UserIdentity.user_id == user.id, UserIdentity.provider_id == row.provider_id
            )
        ).first()
        if other is not None and other != row.subject:
            continue
        out.append(
            SsoBatchRow(
                pending_id=row.id,
                provider_id=row.provider_id,
                display_name=row.display_name,
                match_value=row.match_value,
                account=_candidate(user),
                admin=user.role == "admin",
            )
        )
    return out


def batch_bind(session: Session, body: SsoBatchBind, actor_id: str) -> SsoBatchResult:

    rows = {r.pending_id: r for r in batch_preview(session)}
    admins = set(body.include_admins)
    bound = skipped = 0
    for pending_id in dict.fromkeys(body.pending_ids):
        row = rows.get(pending_id)
        if row is None or (row.admin and pending_id not in admins):
            skipped += 1
            continue
        bind(session, pending_id, row.account.id, actor_id)
        bound += 1
    return SsoBatchResult(bound=bound, skipped=skipped)
