from __future__ import annotations

import hashlib
import re
import secrets
import threading
import time
import uuid
from collections import Counter, defaultdict
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import (
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
    UnauthenticatedError,
)
from contracts.query import NativeQueryRequest
from contracts.report_access import (
    AccessCount,
    AccessDay,
    AccessLogEntry,
    AccessReport,
    EmbedReport,
    EmbedShare,
    EmbedShareCreate,
    EmbedShareCreated,
    ReportViewIn,
)
from db.authorization_models import ResourcePolicy
from db.report_access_models import ReportAccessLog, ReportEmbedShare
from db.report_models import LibraryEntry
from modules.governance import users as user_service
from modules.governance.authorization import (
    has_resource,
    production_counterpart,
    require_resource,
)
from modules.governance.env_counterparts import UNMAPPED
from modules.governance.tokens import Principal

TOKEN_PREFIX = "emb_"
EMBED_KINDS = frozenset({"dataapp"})
EMBED_QUERIES_PER_MINUTE = 120
EMBED_QUERY_FAILED = "这次查询没能执行"


SHARER_DEFAULT_EXPIRES_DAYS = 90
_ORIGIN = re.compile(r"^https?://[A-Za-z0-9.\-]+(:\d{1,5})?$")

_IDENT = re.compile(r"""["'`]([A-Za-z0-9_][A-Za-z0-9_\-]{0,127})["'`]""")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _entry(session: Session, principal: Principal, space_id: str, file_id: str) -> LibraryEntry:
    from modules.governance.spaces import require_space

    require_space(session, principal, space_id)
    row = session.get(LibraryEntry, file_id)
    if (
        row is None
        or row.space_id != space_id
        or row.deleted_at is not None
        or row.kind == "folder"
    ):
        raise NotFoundError("报表不存在")
    return row


def _active(share: ReportEmbedShare, now: datetime | None = None) -> bool:
    now = now or _now()
    return share.revoked_at is None and (share.expires_at is None or share.expires_at > now)


def _out(share: ReportEmbedShare, token: str | None = None) -> EmbedShareCreated:
    path = ""
    if share.mode == "viewer":
        path = f"/embed?s={share.id}"
    elif token:
        path = f"/embed?t={token}"
    return EmbedShareCreated(
        id=share.id,
        file_id=share.file_id,
        mode=share.mode,
        note=share.note,
        allowed_origins=list(share.allowed_origins or []),
        created_by=share.created_by,
        created_by_name=share.created_by_name,
        hide_sharer=hides_sharer(share),
        created_at=share.created_at,
        expires_at=share.expires_at,
        revoked_at=share.revoked_at,
        token_hint=share.link_suffix,
        active=_active(share),
        path=path,
        token=token,
    )


def hides_sharer(share: ReportEmbedShare) -> bool:

    return bool(share.hide_sharer)


def _expires_days(body: EmbedShareCreate) -> int | None:

    if "expires_days" in body.model_fields_set:
        return body.expires_days
    return SHARER_DEFAULT_EXPIRES_DAYS if body.mode == "sharer" else None


def normalize_origins(origins: list[str]) -> list[str]:
    out: list[str] = []
    for raw in origins:
        value = raw.strip().rstrip("/")
        if not value:
            continue
        if not _ORIGIN.match(value):
            raise InvalidRequestError(f"允许嵌入的网站要写成 https://域名[:端口]：{raw}")
        if value.lower() not in out:
            out.append(value.lower())
    return out


def create_share(
    session: Session, principal: Principal, space_id: str, file_id: str, body: EmbedShareCreate
) -> EmbedShareCreated:
    row = _entry(session, principal, space_id, file_id)
    if row.kind not in EMBED_KINDS:
        raise InvalidRequestError("目前只有数据应用（HTML 报表）支持分享嵌入")

    require_resource(
        session, principal, "report", file_id, "edit" if body.mode == "sharer" else "view"
    )
    if share_switched_off(session, row, principal.tenant_id):
        raise ForbiddenError("这份报表关闭了「分享」，不能新建分享链接")
    origins = normalize_origins(body.allowed_origins)
    days = _expires_days(body)
    hide = body.hide_sharer if body.hide_sharer is not None else body.mode == "sharer"
    token = None
    share = ReportEmbedShare(
        id=str(uuid.uuid4()),
        tenant_id=principal.tenant_id,
        space_id=space_id,
        file_id=file_id,
        mode=body.mode,
        allowed_origins=origins if body.mode == "sharer" else [],
        note=body.note.strip(),
        created_by=principal.actor_id,
        created_by_name=principal.display_name or principal.actor_id,
        hide_sharer=hide,
        expires_at=_now() + timedelta(days=days) if days else None,
    )
    if body.mode == "sharer":
        token = TOKEN_PREFIX + secrets.token_urlsafe(32)
        share.token_hash = _hash(token)
        share.link_suffix = token[-6:]
    session.add(share)
    session.flush()
    session.refresh(share)
    return _out(share, token)


def list_shares(
    session: Session, principal: Principal, space_id: str, file_id: str
) -> list[EmbedShare]:
    _entry(session, principal, space_id, file_id)
    require_resource(session, principal, "report", file_id, "view")
    rows = session.scalars(
        select(ReportEmbedShare)
        .where(
            ReportEmbedShare.tenant_id == principal.tenant_id,
            ReportEmbedShare.file_id == file_id,
        )
        .order_by(ReportEmbedShare.created_at.desc())
    ).all()
    return [EmbedShare(**_out(r).model_dump(exclude={"token"})) for r in rows]


def revoke_share(
    session: Session, principal: Principal, space_id: str, file_id: str, share_id: str
) -> None:
    _entry(session, principal, space_id, file_id)
    share = session.get(ReportEmbedShare, share_id)
    if share is None or share.file_id != file_id or share.tenant_id != principal.tenant_id:
        raise NotFoundError("分享不存在")

    if share.created_by != principal.actor_id:
        require_resource(session, principal, "report", file_id, "edit")
    if share.revoked_at is None:
        share.revoked_at = _now()
        share.revoked_by = principal.actor_id


def resolve_token(session: Session, token: str) -> tuple[ReportEmbedShare, Principal]:

    if not token.startswith(TOKEN_PREFIX):
        raise UnauthenticatedError("分享链接无效")
    share = session.scalar(
        select(ReportEmbedShare).where(
            ReportEmbedShare.token_hash == _hash(token), ReportEmbedShare.mode == "sharer"
        )
    )
    if share is None or not _active(share):
        raise UnauthenticatedError("分享链接无效或已失效")
    try:
        state = user_service.live_state(session, share.created_by)
    except ForbiddenError as exc:
        raise UnauthenticatedError("分享链接已失效") from exc
    if state is None:
        raise UnauthenticatedError("分享链接已失效")
    role, auth_version = state
    sharer = Principal(
        actor_type="user",
        actor_id=share.created_by,
        role=role,
        display_name=share.created_by_name,
        tenant_id=share.tenant_id,
        auth_version=auth_version,
    )
    return share, sharer


def check_origin(share: ReportEmbedShare, parent_origin: str) -> None:
    allowed = share.allowed_origins or []
    if allowed and parent_origin.strip().rstrip("/").lower() not in allowed:
        raise ForbiddenError("这个分享不允许在当前网站嵌入")


def _document_html(
    session: Session, principal: Principal, share: ReportEmbedShare
) -> tuple[str, str]:
    from modules.governance import report_library

    report = report_library.get_file(
        session, principal, share.space_id, share.file_id, published=True
    )
    document = report.document
    kind = getattr(document, "kind", None) if document is not None else None
    if kind not in EMBED_KINDS:
        raise NotFoundError("报表不存在")
    config = getattr(document, "config", None)
    html = str(config.get("html") or "") if isinstance(config, dict) else ""
    return report.name, html


def share_switched_off(session: Session, row: LibraryEntry, tenant: str) -> bool:

    base = production_counterpart(session, tenant, "report", row)
    if base is UNMAPPED:
        return True
    for target in (row, base):
        if target is None:
            continue
        policy = session.get(ResourcePolicy, (target.space_id, "report", target.id))
        if policy is not None and "share" in (policy.disabled_actions or []):
            return True
    return False


def embed_report(session: Session, share: ReportEmbedShare, principal: Principal) -> EmbedReport:

    require_resource(session, principal, "report", share.file_id, "view")
    row = session.get(LibraryEntry, share.file_id)

    if row is None or share_switched_off(session, row, principal.tenant_id):
        raise NotFoundError("报表不存在")
    name, html = _document_html(session, principal, share)
    return EmbedReport(
        name=name,
        kind="dataapp",
        html=html,
        mode=share.mode,
        shared_by="" if hides_sharer(share) else share.created_by_name,
        space_id=share.space_id,
        file_id=share.file_id,
        can_export=has_resource(session, principal, "report", share.file_id, "export"),
    )


def viewer_share(session: Session, principal: Principal, share_id: str) -> ReportEmbedShare:
    share = session.get(ReportEmbedShare, share_id)
    if (
        share is None
        or share.mode != "viewer"
        or share.tenant_id != principal.tenant_id
        or not _active(share)
    ):
        raise NotFoundError("分享链接无效或已失效")
    return share


def embed_scope(html: str) -> frozenset[str]:

    return frozenset(_IDENT.findall(html))


def check_embed_query(
    scope: frozenset[str], request: NativeQueryRequest, *, can_export: bool = False
) -> None:

    tables = {request.join.table} if request.join is not None else set()
    if not {request.model_id, request.view, *tables} <= scope:
        raise ForbiddenError("分享链接只能查询这份报表用到的数据")
    if request.overlay is not None or request.post is not None:
        raise ForbiddenError("分享链接不支持临时成员和结果后处理")

    if request.query.ungrouped and not can_export:
        raise ForbiddenError("分享链接不能查询明细")


class Throttle:
    def __init__(self, limit: int, window: float = 60.0) -> None:
        self.limit, self.window = limit, window
        self.hits: dict[str, list[float]] = defaultdict(list)
        self.lock = threading.Lock()

    def full(self, key: str) -> bool:

        now = time.monotonic()
        with self.lock:
            return sum(1 for t in self.hits.get(key, ()) if now - t < self.window) >= self.limit

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self.lock:
            hits = [t for t in self.hits[key] if now - t < self.window]
            if len(hits) >= self.limit:
                self.hits[key] = hits
                return False
            hits.append(now)
            self.hits[key] = hits
            return True


embed_throttle = Throttle(EMBED_QUERIES_PER_MINUTE)


def device_of(user_agent: str) -> str:
    ua = user_agent.lower()
    system = next(
        (
            name
            for key, name in (
                ("iphone", "iPhone"),
                ("ipad", "iPad"),
                ("android", "Android"),
                ("windows", "Windows"),
                ("mac os", "macOS"),
                ("linux", "Linux"),
            )
            if key in ua
        ),
        "其他系统",
    )
    browser = next(
        (
            name
            for key, name in (
                ("micromessenger", "微信"),
                ("dingtalk", "钉钉"),
                ("edg/", "Edge"),
                ("firefox", "Firefox"),
                ("chrome", "Chrome"),
                ("safari", "Safari"),
            )
            if key in ua
        ),
        "其他浏览器",
    )
    return f"{system} · {browser}"


def _origin(url: str) -> str:
    try:
        parts = urlsplit(url)
    except ValueError:
        return ""
    return (
        f"{parts.scheme}://{parts.netloc}"
        if parts.scheme in ("http", "https") and parts.netloc
        else ""
    )


def record_view(
    session: Session,
    *,
    tenant_id: str,
    space_id: str,
    file_id: str,
    body: ReportViewIn,
    actor: Principal | None,
    share: ReportEmbedShare | None,
    ip: str,
    user_agent: str,
) -> None:
    anonymous = actor is None or (share is not None and share.mode == "sharer")
    visitor_key = (
        hashlib.sha256(f"{ip}|{user_agent}".encode()).hexdigest()[:32]
        if anonymous
        else (actor.actor_id if actor else "")
    )
    session.add(
        ReportAccessLog(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            space_id=space_id,
            file_id=file_id,
            channel=body.channel,
            share_id=share.id if share else None,
            share_mode=share.mode if share else None,
            actor_id=None if anonymous else (actor.actor_id if actor else None),
            actor_name="" if anonymous else (actor.display_name if actor else ""),
            visitor_key=visitor_key,
            parent_origin=_origin(body.parent_origin),
            referrer=body.referrer[:500],
            ip=ip,
            user_agent=user_agent[:400],
        )
    )


def record_app_view(
    session: Session,
    principal: Principal,
    space_id: str,
    file_id: str,
    body: ReportViewIn,
    *,
    ip: str,
    user_agent: str,
) -> None:
    _entry(session, principal, space_id, file_id)
    require_resource(session, principal, "report", file_id, "view")
    share = None
    if body.share_id:
        share = session.get(ReportEmbedShare, body.share_id)
        if share is None or share.file_id != file_id or share.mode != "viewer":
            share = None
    record_view(
        session,
        tenant_id=principal.tenant_id,
        space_id=space_id,
        file_id=file_id,
        body=body,
        actor=principal,
        share=share,
        ip=ip,
        user_agent=user_agent,
    )


def access_report(
    session: Session, principal: Principal, space_id: str, file_id: str, days: int
) -> AccessReport:

    _entry(session, principal, space_id, file_id)
    require_resource(session, principal, "report", file_id, "audit")
    since = _now() - timedelta(days=days)
    rows = session.scalars(
        select(ReportAccessLog)
        .where(
            ReportAccessLog.tenant_id == principal.tenant_id,
            ReportAccessLog.file_id == file_id,
            ReportAccessLog.occurred_at >= since,
        )
        .order_by(ReportAccessLog.occurred_at.desc())
    ).all()

    def visitor(row: ReportAccessLog) -> str:
        if row.actor_id:
            return row.actor_name or row.actor_id
        return f"免登录访客（{row.ip or '未知 IP'}）"

    def source(row: ReportAccessLog) -> str:
        if row.channel == "app":
            return "平台内打开"
        site = row.parent_origin or _origin(row.referrer)
        label = (
            "分享链接（按分享人权限）" if row.share_mode == "sharer" else "分享链接（按访问者权限）"
        )
        return f"{label} · {site}" if site else f"{label} · 直接打开"

    def counts(key: Callable[[ReportAccessLog], str]) -> list[AccessCount]:
        views: Counter[str] = Counter()
        people: dict[str, set[str]] = defaultdict(set)
        for row in rows:
            k = key(row)
            views[k] += 1
            people[k].add(row.visitor_key)
        return [
            AccessCount(key=k, views=n, visitors=len(people[k])) for k, n in views.most_common(50)
        ]

    by_day: dict[str, list[ReportAccessLog]] = defaultdict(list)
    for row in rows:
        by_day[
            row.occurred_at.astimezone(timezone(timedelta(hours=8))).strftime("%Y-%m-%d")
        ].append(row)
    today = _now().astimezone(timezone(timedelta(hours=8))).date()
    daily = []
    for i in range(days - 1, -1, -1):
        day = (today - timedelta(days=i)).isoformat()
        items = by_day.get(day, [])
        daily.append(
            AccessDay(day=day, views=len(items), visitors=len({r.visitor_key for r in items}))
        )
    channel_name = {"app": "平台内", "embed": "分享 / 嵌入"}
    return AccessReport(
        days=days,
        views=len(rows),
        visitors=len({r.visitor_key for r in rows}),
        last_view=rows[0].occurred_at if rows else None,
        daily=daily,
        by_channel=counts(lambda r: channel_name.get(r.channel, r.channel)),
        by_source=counts(source),
        by_visitor=counts(visitor),
        recent=[
            AccessLogEntry(
                occurred_at=r.occurred_at,
                channel=r.channel,
                share_id=r.share_id,
                share_mode=r.share_mode,
                visitor=visitor(r),
                parent_origin=r.parent_origin,
                referrer=r.referrer,
                ip=r.ip,
                device=device_of(r.user_agent),
            )
            for r in rows[:300]
        ],
    )
