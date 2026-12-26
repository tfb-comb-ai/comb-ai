from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

import httpx
from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from contracts.errors import ConflictError, ForbiddenError, InvalidRequestError, RateLimitedError
from contracts.signup import (
    LEGAL_KINDS,
    LegalDoc,
    LegalDocOut,
    SignupPolicyOut,
    SignupPolicySave,
    SignupRequest,
)
from core import mail
from core.crypto import get_cipher, hash_password
from core.logging import get_logger
from core.settings import get_settings
from db.models import AppUser, LegalConsent, SignupCode, SystemSignup
from db.session import side_transaction
from modules.data_platform import credentials as credential_store
from modules.governance import spaces, users
from modules.governance.audit import record as audit_record
from modules.governance.tokens import Principal

logger = get_logger(__name__)

TENANT = "default"
CODE_TTL = timedelta(minutes=10)
RESEND_SECONDS = 60
MAX_ATTEMPTS = 5

CLOSED = "注册未开放"
DOMAIN_DENIED = "这个邮箱域名不能注册"
BAD_CODE = "验证码不对或已过期，请重新获取"
HUMAN_REQUIRED = "请先完成人机验证"
HUMAN_FAILED = "人机验证没通过，请重新验证"
HUMAN_UNAVAILABLE = "人机验证服务暂时连不上，请稍后再试"
TURNSTILE_INCOMPLETE = "打开人机验证要先填 Site Key 和 Secret Key"
LEGAL_REQUIRED = "请先阅读并同意用户协议和隐私政策"
LEGAL_OUTDATED = "条文刚更新过，请刷新后重新阅读"
LEGAL_RECONSENT = "用户协议或隐私政策已更新，请先在平台页面上阅读并同意后再继续使用"
THIRD_PARTY_CLOSED = "这个账号还没有在平台注册，平台目前没有开放注册。请联系管理员开通。"
THIRD_PARTY_NO_EMAIL = (
    "{provider} 没有给出已验证的邮箱，不能用它登录或注册。请先在 {provider} 里验证邮箱，"
    "或改用邮箱注册。"
)
THIRD_PARTY_TAKEN = "这个邮箱已经注册过，请用原来的方式登录。"
THIRD_PARTY_ADMIN = (
    "这个邮箱已经有账号，不能用 {provider} 自动登录。请先用原来的方式登录，"
    "到「设置 → 账号 → 登录方式」里绑定 {provider}。"
)

LLM_DAILY_TOKENS = 200_000
LLM_TOTAL_DAILY_TOKENS = 10_000_000
LLM_TOKEN_DENIED = "开放注册的账号只能在平台里的 AI 助手中使用大模型，不能直接调用大模型接口"
ASSISTANT_PROOF = "x-shuzi-assistant-proof"
LLM_DISABLED = "平台没有给开放注册的账号开通 AI 用量"
LLM_QUOTA = "今天的 AI 用量已到上限（每天 {limit} tokens），UTC 0 点（北京时间 8 点）恢复"
LLM_TOTAL = "平台今天给注册用户的 AI 用量已用完，UTC 0 点（北京时间 8 点）恢复"

SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
SITEVERIFY_TIMEOUT = 5.0

TURNSTILE_TEST_SECRETS = frozenset(f"{n}x0000000000000000000000000000000AA" for n in (1, 2, 3))


def get(session: Session) -> SignupPolicyOut:
    row = session.get(SystemSignup, 1)
    if row is None:
        return SignupPolicyOut(
            llm_daily_tokens=LLM_DAILY_TOKENS, llm_total_daily_tokens=LLM_TOTAL_DAILY_TOKENS
        )
    return SignupPolicyOut(
        enabled=row.enabled,
        domain_restricted=row.domain_restricted,
        domains=list(row.domains or []),
        turnstile_enabled=row.turnstile_enabled,
        turnstile_site_key=row.turnstile_site_key,
        turnstile_secret_set=bool(row.turnstile_secret_enc),
        terms=LegalDoc.model_validate((row.legal or {}).get("terms") or {}),
        privacy=LegalDoc.model_validate((row.legal or {}).get("privacy") or {}),
        legal_reconsent=row.legal_reconsent,
        llm_daily_tokens=row.llm_daily_tokens,
        llm_total_daily_tokens=row.llm_total_daily_tokens,
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


def save(
    session: Session, payload: SignupPolicySave, *, actor: str
) -> tuple[SignupPolicyOut, SignupPolicyOut]:
    before = get(session)
    row = session.get(SystemSignup, 1)
    if row is None:
        row = SystemSignup(id=1)
        session.add(row)
    row.enabled = payload.enabled
    row.domain_restricted = payload.domain_restricted
    row.domains = payload.domains
    if payload.turnstile_secret is not None:
        secret = payload.turnstile_secret
        row.turnstile_secret_enc = get_cipher().encrypt(secret) if secret else ""
    row.turnstile_site_key = payload.turnstile_site_key
    legal = dict(row.legal or {})
    for kind, doc in (("terms", payload.terms), ("privacy", payload.privacy)):
        if doc is not None:
            legal[kind] = doc.model_dump()
    row.legal = legal
    row.legal_reconsent = payload.legal_reconsent
    if payload.llm_daily_tokens is not None:
        row.llm_daily_tokens = payload.llm_daily_tokens
    if payload.llm_total_daily_tokens is not None:
        row.llm_total_daily_tokens = payload.llm_total_daily_tokens
    row.turnstile_enabled = payload.turnstile_enabled
    if row.turnstile_enabled and not (row.turnstile_site_key and row.turnstile_secret_enc):
        raise InvalidRequestError(TURNSTILE_INCOMPLETE, params={"reason": "turnstile_incomplete"})
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    _reconsent_switch[0] = 0.0
    return before, get(session)


def require_open(session: Session, email: str) -> None:

    policy = get(session)
    if not policy.enabled:
        raise ForbiddenError(CLOSED, params={"reason": "signup_closed"})
    domain = email.rsplit("@", 1)[-1]
    if policy.domain_restricted and domain not in policy.domains:
        raise ForbiddenError(DOMAIN_DENIED, params={"reason": "domain_not_allowed"})


def site_key(session: Session) -> str:

    row = session.get(SystemSignup, 1)
    return row.turnstile_site_key if row is not None and row.turnstile_enabled else ""


def _siteverify(secret: str, token: str, peer: str) -> bool:

    response = httpx.post(
        SITEVERIFY,
        data={"secret": secret, "response": token, "remoteip": peer},
        timeout=SITEVERIFY_TIMEOUT,
    )
    body = response.json()
    if not isinstance(body, dict):
        raise ValueError("siteverify 回的不是对象")
    if body.get("success") is not True:
        logger.info("turnstile_rejected", extra={"codes": body.get("error-codes")})
        return False

    expected = urlsplit(get_settings().console_base_url).hostname
    if expected and secret not in TURNSTILE_TEST_SECRETS and body.get("hostname") != expected:
        logger.warning("turnstile_hostname_mismatch", extra={"hostname": body.get("hostname")})
        return False
    return True


def require_human(session: Session, token: str, peer: str) -> None:

    row = session.get(SystemSignup, 1)
    if row is None or not row.turnstile_enabled:
        return
    if not token:
        raise ForbiddenError(HUMAN_REQUIRED, params={"reason": "captcha_required"})
    try:
        ok = _siteverify(get_cipher().decrypt(row.turnstile_secret_enc), token, peer)
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("turnstile_unavailable", extra={"error": type(exc).__name__})
        raise ForbiddenError(HUMAN_UNAVAILABLE, params={"reason": "captcha_unavailable"}) from exc
    if not ok:
        raise ForbiddenError(HUMAN_FAILED, params={"reason": "captcha_failed"})


def legal_docs(session: Session) -> list[LegalDocOut]:

    policy = get(session)
    docs = {"terms": policy.terms, "privacy": policy.privacy}
    return [
        LegalDocOut(kind=kind, **docs[kind].model_dump())
        for kind in LEGAL_KINDS
        if docs[kind].configured
    ]


def require_legal(session: Session, accepted: bool) -> None:

    if legal_docs(session) and not accepted:
        raise ForbiddenError(LEGAL_REQUIRED, params={"reason": "legal_required"})


def record_legal(
    session: Session, user_id: str, *, ip: str, user_agent: str, versions: dict[str, str]
) -> None:
    for kind, version in versions.items():
        session.add(
            LegalConsent(
                user_id=user_id,
                kind=kind,
                version=version,
                ip=ip[:64],
                user_agent=user_agent[:400],
            )
        )
    session.flush()


def current_versions(session: Session) -> dict[str, str]:
    return {doc.kind: doc.version for doc in legal_docs(session)}


def pending_legal(session: Session, user_id: str) -> list[LegalDocOut]:

    row = session.get(SystemSignup, 1)
    if row is None or not row.legal_reconsent:
        return []
    docs = legal_docs(session)
    if not docs:
        return []
    agreed = set(
        session.execute(
            select(LegalConsent.kind, LegalConsent.version).where(LegalConsent.user_id == user_id)
        ).tuples()
    )
    return [doc for doc in docs if (doc.kind, doc.version) not in agreed]


RECONSENT_TTL = 10.0
_reconsent_switch: list = [0.0, False]
_reconsented: dict[str, float] = {}


def reconsent_required(session: Session, user_id: str) -> bool:

    now = time.monotonic()
    if _reconsent_switch[0] <= now:
        row = session.get(SystemSignup, 1)
        _reconsent_switch[:] = [now + RECONSENT_TTL, bool(row is not None and row.legal_reconsent)]
    if not _reconsent_switch[1] or _reconsented.get(user_id, 0.0) > now:
        return False
    if pending_legal(session, user_id) and session.get(AppUser, user_id) is not None:
        return True
    if len(_reconsented) > 50_000:
        _reconsented.clear()
    _reconsented[user_id] = now + RECONSENT_TTL
    return False


def accept_legal(
    session: Session, user_id: str, versions: dict[str, str], *, ip: str, user_agent: str
) -> None:

    current = current_versions(session)
    if not current or versions != current:
        raise ConflictError(LEGAL_OUTDATED, params={"reason": "legal_outdated"})
    record_legal(session, user_id, ip=ip, user_agent=user_agent, versions=current)


def _digest(email: str, code: str) -> str:
    key = get_settings().secret_encryption_key.encode()
    return hmac.new(key, f"{email}\0{code}".encode(), hashlib.sha256).hexdigest()


def _registered(session: Session, email: str) -> bool:

    return bool(
        session.scalar(
            select(AppUser.id)
            .where(or_(AppUser.code == email, func.lower(AppUser.email) == email))
            .limit(1)
        )
    )


def send_code(session: Session, email: str, locale: str) -> None:

    session.execute(delete(SignupCode).where(SignupCode.expires_at < func.now()))
    recent = session.scalar(
        select(SignupCode.created_at).where(
            SignupCode.email == email,
            SignupCode.created_at > func.now() - timedelta(seconds=RESEND_SECONDS),
        )
    )
    if recent is not None:
        raise RateLimitedError(f"验证码 {RESEND_SECONDS} 秒内只能发一次，请稍后再试")
    english = locale.lower().startswith("en")
    code = f"{secrets.randbelow(1_000_000):06d}"
    registered = _registered(session, email)

    digest = secrets.token_hex(32) if registered else _digest(email, code)
    values = {
        "email": email,
        "code_hash": digest,
        "attempts": 0,
        "expires_at": datetime.now(timezone.utc) + CODE_TTL,
        "created_at": func.now(),
    }
    session.execute(
        pg_insert(SignupCode)
        .values(**values)
        .on_conflict_do_update(index_elements=[SignupCode.email], set_=values)
    )
    session.flush()
    subject, body = _already_mail(english) if registered else _code_mail(code, english)
    _send(session, email, subject, body)


def _code_mail(code: str, english: bool) -> tuple[str, str]:
    minutes = int(CODE_TTL.total_seconds() // 60)
    if english:
        return (
            f"Comb AI sign-up code: {code}",
            f"Your Comb AI verification code is {code}. It expires in {minutes} minutes.\n\n"
            "If you did not request this, you can ignore this email.",
        )
    return (
        f"梳子 AI 注册验证码：{code}",
        f"你的梳子 AI 注册验证码是 {code}，{minutes} 分钟内有效。\n\n"
        "如果不是你本人操作，忽略这封邮件即可。",
    )


def _already_mail(english: bool) -> tuple[str, str]:
    if english:
        return (
            "Comb AI: this email is already registered",
            "Someone tried to sign up for Comb AI with this email, but it already has an "
            "account. Please sign in instead.\n\nIf this was not you, you can ignore this email.",
        )
    return (
        "梳子 AI：这个邮箱已经注册过",
        "有人用这个邮箱注册梳子 AI，但它已经有账号了，请直接登录。\n\n"
        "如果不是你本人操作，忽略这封邮件即可。",
    )


def _send(session: Session, email: str, subject: str, body: str) -> None:
    settings = get_settings()
    password = credential_store.render_secrets(
        settings.smtp_password,
        credential_store.resolve(session, credential_store.referenced(settings.smtp_password)),
    )
    mail.send(settings, to=[email], subject=subject, body=body, password=password, sender="梳子 AI")


def _consume(session: Session, email: str, code: str) -> bool:

    with side_transaction(session) as own:
        row = own.scalar(select(SignupCode).where(SignupCode.email == email).with_for_update())
        if row is None:
            return False
        if row.expires_at <= datetime.now(timezone.utc):
            own.delete(row)
            return False
        if not hmac.compare_digest(row.code_hash, _digest(email, code)):
            row.attempts += 1
            if row.attempts >= MAX_ATTEMPTS:
                own.delete(row)
            return False
        own.delete(row)
        return True


def register(
    session: Session, body: SignupRequest, *, ip: str = "", user_agent: str = ""
) -> AppUser:

    email = body.email

    require_legal(session, body.accept_legal)
    if body.accept_legal and body.legal_versions != current_versions(session):
        raise ConflictError(LEGAL_OUTDATED, params={"reason": "legal_outdated"})

    users.require_user_slot(session)
    if not _consume(session, email, body.code) or _registered(session, email):
        raise InvalidRequestError(BAD_CODE, params={"reason": "bad_code"})
    local = email.split("@", 1)[0]
    user = AppUser(
        tenant_id=TENANT,
        code=users.allocate_code(session, TENANT, email),
        email=email,
        email_verified=True,
        display_name=body.display_name.strip() or local,
        role="viewer",
        self_signup=True,
        password_hash=hash_password(body.password),
    )
    session.add(user)
    session.flush()
    _welcome(session, user, ip=ip, user_agent=user_agent)
    return user


def _welcome(
    session: Session, user: AppUser, provider: str = "", *, ip: str, user_agent: str
) -> None:

    principal = Principal(
        actor_type="user",
        actor_id=user.id,
        role=user.role,
        tenant_id=TENANT,
        display_name=user.display_name or user.code,
    )
    spaces.ensure_personal(session, principal)
    record_legal(session, user.id, ip=ip, user_agent=user_agent, versions=current_versions(session))
    detail = {"provider": provider} if provider else None
    audit_record(session, actor=principal, action="user.signup", resource=user.code, detail=detail)


def check_third_party(email: str | None, verified: bool, provider: str) -> str:

    if not email or not verified:
        raise ForbiddenError(
            THIRD_PARTY_NO_EMAIL.format(provider=provider), params={"reason": "email_unverified"}
        )
    return email.strip().lower()


def before_third_party_create(
    session: Session, email: str, accepted_versions: dict[str, str] | None
) -> None:

    policy = get(session)
    if not policy.enabled:
        raise ForbiddenError(THIRD_PARTY_CLOSED, params={"reason": "signup_closed"})
    require_open(session, email)
    require_legal(session, accepted_versions == current_versions(session))

    if _registered(session, email):
        raise ForbiddenError(THIRD_PARTY_TAKEN, params={"reason": "email_taken"})


def finish_third_party(
    session: Session, user: AppUser, provider: str, *, ip: str, user_agent: str
) -> None:

    user.role = "viewer"
    user.self_signup = True
    user.email_verified = True
    session.flush()
    _welcome(session, user, provider, ip=ip, user_agent=user_agent)


def _assistant_proof(token: str) -> str | None:
    settings = get_settings()
    key = settings.assistant_secret_key or settings.secret_encryption_key
    if not key or not token:
        return None
    message = b"shuzi-llm-gateway\0" + token.encode()
    return hmac.new(key.encode(), message, hashlib.sha256).hexdigest()


def is_assistant(authorization: str | None, proof: str | None) -> bool:

    scheme, _, token = (authorization or "").partition(" ")
    expected = _assistant_proof(token.strip()) if scheme.lower() == "bearer" else None
    return bool(proof and expected and hmac.compare_digest(proof, expected))


def llm_limit(session: Session, principal: Principal) -> tuple[int, int] | None:

    if principal.actor_type != "user" or principal.is_admin:
        return None
    user = session.get(AppUser, principal.actor_id)
    if user is None:
        raise ForbiddenError(LLM_TOKEN_DENIED, params={"reason": "llm_token_denied"})
    if not user.self_signup:
        return None
    if principal.pat or principal.mcp is not None or not principal.assistant:
        raise ForbiddenError(LLM_TOKEN_DENIED, params={"reason": "llm_token_denied"})
    row = session.get(SystemSignup, 1)
    limit = row.llm_daily_tokens if row is not None else LLM_DAILY_TOKENS
    total = row.llm_total_daily_tokens if row is not None else LLM_TOTAL_DAILY_TOKENS
    if limit <= 0 or total <= 0:
        raise ForbiddenError(LLM_DISABLED, params={"reason": "llm_disabled"})
    return limit, total
