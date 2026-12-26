from __future__ import annotations

import re
import uuid
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    not_found,
)
from core.crypto import get_cipher, secret_fingerprint
from db.models import CredentialGrant, CredentialVersion, FlowCredential

PREFIX = "secret"
NAME_PATTERN = re.compile(r"^[a-zA-Z][a-zA-Z0-9_]{0,63}$")


HOST_PATTERN = re.compile(r"^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,253}[a-zA-Z0-9])?$")


_REF = re.compile(r"\{\{\s*" + PREFIX + r"\s*\.\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}")


_ANY_REF = re.compile(r"\{\{\s*" + PREFIX + r"\s*\.\s*([^}]*?)\s*\}\}")


def get(session: Session, credential_id: str) -> FlowCredential:
    row = session.scalar(select(FlowCredential).where(FlowCredential.id == credential_id))
    if row is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "凭证不存在或不可访问")
    return row


def find_by_code(session: Session, code: str, space_id: str | None) -> FlowCredential | None:

    return session.scalar(
        select(FlowCredential).where(
            FlowCredential.code == code,
            func.coalesce(FlowCredential.space_id, "") == (space_id or ""),
        )
    )


def save(
    session: Session,
    *,
    secret: str,
    code: str | None = None,
    credential_id: str | None = None,
    name: str | None = None,
    description: str = "",
    kind: str = "token",
    actor_id: str = "",
    reason: str = "",
    allowed_hosts: list[str] | None = None,
    space_id: str | None = None,
) -> tuple[FlowCredential, bool]:

    hosts = _clean_hosts(allowed_hosts)
    row = get(session, credential_id) if credential_id else None
    if row is None:
        if not code or not NAME_PATTERN.match(code):
            raise InvalidRequestError(
                "凭证编号只能是字母开头的字母数字下划线——它要出现在 {{secret.编号}} 里",
                code=ErrorCode.INVALID_REQUEST,
            )
        if find_by_code(session, code, space_id) is not None:
            raise ConflictError(f"编号「{code}」在这个归属里已经有了，换一个")
    elif row is not None and not secret:
        if name is not None:
            row.name = name
        row.description = description
        row.kind = kind
        row.actor_id = actor_id
        if allowed_hosts is not None:
            row.allowed_hosts = hosts
        session.flush()
        return row, False
    if row is None and not secret:
        raise InvalidRequestError("新建凭证必须填值", code=ErrorCode.INVALID_REQUEST)

    fingerprint = secret_fingerprint(secret)
    current = _current_version(session, row.id) if row is not None else None
    rotated = current is None or current.fingerprint != fingerprint

    if row is None:
        assert code is not None

        row = FlowCredential(
            id=str(uuid.uuid4()), code=code, name=name or code, space_id=space_id or None
        )
        session.add(row)
    elif name is not None:
        row.name = name

    row.secret_enc = get_cipher().encrypt(secret)
    row.description = description
    row.kind = kind
    row.actor_id = actor_id
    if allowed_hosts is not None:
        row.allowed_hosts = hosts

    session.flush()

    if rotated:
        if current is not None:
            current.superseded_at = datetime.now(timezone.utc)
        session.add(
            CredentialVersion(
                credential_id=row.id,
                version=(current.version + 1) if current is not None else 1,
                secret_enc=get_cipher().encrypt(secret),
                fingerprint=fingerprint,
                actor_id=actor_id,
                reason=reason,
            )
        )
        session.flush()
    return row, rotated


def _clean_hosts(hosts: list[str] | None) -> list[str]:
    cleaned = []
    for host in hosts or []:
        item = host.strip().lower().rstrip(".")
        if not item:
            continue
        if not HOST_PATTERN.match(item):
            raise InvalidRequestError(
                f"「{host}」不是主机名。这里填 api.example.com 这样的域名，不要带协议和路径",
                code=ErrorCode.INVALID_REQUEST,
            )
        cleaned.append(item)
    return sorted(set(cleaned))


def _current_version(session: Session, credential_id: str) -> CredentialVersion | None:
    return session.scalar(
        select(CredentialVersion)
        .where(
            CredentialVersion.credential_id == credential_id,
            CredentialVersion.superseded_at.is_(None),
        )
        .order_by(CredentialVersion.version.desc())
    )


def versions(session: Session, credential_id: str) -> list[CredentialVersion]:

    get(session, credential_id)
    return list(
        session.scalars(
            select(CredentialVersion)
            .where(CredentialVersion.credential_id == credential_id)
            .order_by(CredentialVersion.version.desc())
        )
    )


def reveal(session: Session, credential_id: str, version: int) -> str:

    row = session.scalar(
        select(CredentialVersion).where(
            CredentialVersion.credential_id == credential_id, CredentialVersion.version == version
        )
    )
    if row is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"这条凭证没有第 {version} 版")
    if row.secret_enc is None:
        raise InvalidRequestError(
            f"第 {version} 版已过保留期，值已清除（指纹 {row.fingerprint} 仍可比对）",
            code=ErrorCode.INVALID_REQUEST,
        )
    return get_cipher().decrypt(row.secret_enc)


def purge_expired_versions(session: Session, *, keep_versions: int, keep_days: int) -> int:

    cutoff = datetime.now(timezone.utc) - timedelta(days=keep_days)
    rank = (
        func.row_number()
        .over(
            partition_by=(CredentialVersion.tenant_id, CredentialVersion.credential_id),
            order_by=CredentialVersion.version.desc(),
        )
        .label("rank")
    )

    ranked = (
        select(
            CredentialVersion.id,
            CredentialVersion.created_at,
            CredentialVersion.superseded_at,
            rank,
        )
        .where(CredentialVersion.secret_enc.is_not(None))
        .subquery()
    )
    stale = select(ranked.c.id).where(
        ranked.c.superseded_at.is_not(None),
        (ranked.c.rank > keep_versions) | (ranked.c.created_at < cutoff),
    )
    rows = list(session.scalars(select(CredentialVersion).where(CredentialVersion.id.in_(stale))))
    for row in rows:
        row.secret_enc = None
    return len(rows)


def list_all(session: Session) -> list[FlowCredential]:
    return list(session.scalars(select(FlowCredential).order_by(FlowCredential.code)))


def remove(session: Session, credential_id: str) -> None:
    get(session, credential_id)
    session.execute(delete(FlowCredential).where(FlowCredential.id == credential_id))


def granted_ids(session: Session, space_id: str) -> set[str]:

    return set(
        session.scalars(
            select(CredentialGrant.credential_id).where(CredentialGrant.space_id == space_id)
        )
    )


def grant(
    session: Session, credential_id: str, space_id: str, *, actor_id: str, reason: str = ""
) -> None:

    get(session, credential_id)
    row = session.get(CredentialGrant, (credential_id, space_id))
    if row is None:
        session.add(
            CredentialGrant(
                credential_id=credential_id, space_id=space_id, actor_id=actor_id, reason=reason
            )
        )
        session.flush()


def revoke(session: Session, credential_id: str, space_id: str) -> None:

    session.execute(
        delete(CredentialGrant).where(
            CredentialGrant.credential_id == credential_id, CredentialGrant.space_id == space_id
        )
    )


def spaces_of(session: Session, credential_id: str) -> list[CredentialGrant]:
    return list(
        session.scalars(
            select(CredentialGrant)
            .where(CredentialGrant.credential_id == credential_id)
            .order_by(CredentialGrant.created_at)
        )
    )


def _pick(
    session: Session, codes: Iterable[str], space_id: str | None
) -> dict[str, FlowCredential]:

    wanted = {code for code in codes if code}
    if not wanted:
        return {}
    by_code: dict[str, list[FlowCredential]] = {}
    for row in session.scalars(select(FlowCredential).where(FlowCredential.code.in_(wanted))):
        by_code.setdefault(row.code, []).append(row)
    granted = granted_ids(session, space_id) if space_id else set()
    chosen: dict[str, FlowCredential] = {}
    ungranted: list[str] = []
    for code in sorted(by_code):
        items = by_code[code]
        if space_id is None:
            picked = [r for r in items if r.space_id is None]
        else:
            picked = [r for r in items if r.space_id == space_id] or [
                r for r in items if r.id in granted
            ]
            if not picked:
                if any(r.space_id is None for r in items):
                    ungranted.append(code)
                continue
        if len(picked) > 1:
            raise InvalidRequestError(
                f"凭证编号「{code}」有多个获准的来源，分不清该用哪一条。"
                "请回收多余的授权，或让它们用不同的编号。",
                code=ErrorCode.INVALID_CONFIG,
            )
        if picked:
            chosen[code] = picked[0]
    if ungranted:
        raise ForbiddenError(
            f"这个空间没有获准使用凭证：{'、'.join(ungranted)}。请管理员在「凭证」里授权给本空间。"
        )
    return chosen


def authorize(session: Session, names: Iterable[str], space_id: str | None) -> None:

    picked = _pick(session, names, space_id)
    authorize_use = session.info.get("authorize_credential_use")
    if callable(authorize_use):
        for row in picked.values():
            authorize_use(session, row, space_id)


def outbound_hosts(
    session: Session, names: Iterable[str], *, space_id: str | None = None
) -> dict[str, list[str]]:

    return {
        code: list(row.allowed_hosts)
        for code, row in _pick(session, names, space_id).items()
        if row.allowed_hosts
    }


def resolve(
    session: Session, names: Iterable[str], *, space_id: str | None = None
) -> dict[str, str]:

    picked = _pick(session, names, space_id)
    authorize_use = session.info.get("authorize_credential_use")
    if picked and not callable(authorize_use):
        raise ForbiddenError("凭证解析缺少执行身份复查")
    for row in picked.values():
        authorize_use(session, row, space_id)  # type: ignore[misc]
    cipher = get_cipher()
    return {code: cipher.decrypt(row.secret_enc) for code, row in picked.items()}


def referenced(text: str) -> set[str]:
    return set(_REF.findall(text))


def render_secrets(text: str, secrets: dict[str, str]) -> str:

    def replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name not in secrets:
            raise InvalidRequestError(
                f"没有名为「{name}」的凭证。去「平台 → 凭证」里建一个。",
                code=ErrorCode.INVALID_CONFIG,
            )
        return secrets[name]

    return _ANY_REF.sub(replace, text)


def mask(text: str, values: Iterable[str]) -> str:

    result = text
    for value in values:
        if value and len(value) >= 4:
            result = result.replace(value, "***")
    return result


__all__ = [
    "PREFIX",
    "authorize",
    "find_by_code",
    "get",
    "grant",
    "granted_ids",
    "list_all",
    "mask",
    "outbound_hosts",
    "purge_expired_versions",
    "referenced",
    "remove",
    "render_secrets",
    "resolve",
    "reveal",
    "revoke",
    "save",
    "spaces_of",
    "versions",
]
