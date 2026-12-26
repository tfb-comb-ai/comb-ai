from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Path, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import CursorResult, delete, desc, select
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, SessionDep
from contracts.code import CodeKeyRotation, CodeKeyStatus, CodeKeyVersion
from contracts.errors import ErrorCode, InvalidRequestError, not_found
from contracts.identity_key import IdentityKeyOut, IdentityKeySave, KeyRuleIn
from contracts.oidc import (
    GENERIC,
    MATCH_EMAIL,
    MATCH_KEY_PREFIX,
    OIDC_PRESETS,
    PRESETS_BY_KIND,
    PROTOCOL_OAUTH2,
    TENANT_KEY,
    OidcPreset,
    OidcProbe,
    match_preset,
)
from contracts.sso_pending import (
    SsoBatchBind,
    SsoBatchResult,
    SsoBatchRow,
    SsoPendingBind,
    SsoPendingOut,
)
from core.crypto import get_cipher
from db.models import ApiClient, OidcProvider, SyncRun
from modules.codebase import keys as code_keys
from modules.data_platform import outbound_policy
from modules.governance import identity_keys, oauth2_login, oidc, sso_pending, users
from modules.governance.audit import record as audit_record
from modules.governance.authorization import has_resource, require_resource
from modules.governance.clients import CreatedClient, create_client

router = APIRouter(prefix="/admin", tags=["admin"])


class SyncRunSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    source_id: str
    status: str
    trigger_type: str
    started_at: datetime
    finished_at: datetime | None
    rows_fetched: int
    rows_written: int
    version_id: str | None
    error: str | None


@router.get("/runs", response_model=list[SyncRunSummary], summary="同步任务运行记录")
def list_runs(
    session: SessionDep, admin: AdminDep, limit: int = 50, source_id: str | None = None
) -> list[SyncRunSummary]:
    statement = select(SyncRun).order_by(desc(SyncRun.started_at)).limit(min(limit, 200))
    if source_id:
        require_resource(session, admin, "table", source_id, "view")
        statement = statement.where(SyncRun.source_id == source_id)
    else:
        visible = [
            identifier
            for identifier in session.scalars(select(SyncRun.source_id).distinct())
            if has_resource(session, admin, "table", identifier, "view")
        ]
        statement = statement.where(SyncRun.source_id.in_(visible))
    records = session.execute(statement).scalars()
    return [
        SyncRunSummary(
            id=r.id,
            source_id=r.source_id,
            status=r.status,
            trigger_type=r.trigger_type,
            started_at=r.started_at,
            finished_at=r.finished_at,
            rows_fetched=r.rows_fetched,
            rows_written=r.rows_written,
            version_id=r.version_id,
            error=r.error,
        )
        for r in records
    ]


class CreateClientRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=200)
    scopes: str = "query:read"


class CreateClientResponse(BaseModel):
    """client_secret 只有这一次能拿到，之后库里只有哈希。"""

    model_config = ConfigDict(extra="forbid")

    client_id: str
    client_secret: str
    name: str
    warning: str = "client_secret 只显示这一次，请立即保存"


class ClientSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    client_id: str
    scopes: str
    enabled: bool
    created_at: datetime
    last_used_at: datetime | None


@router.get("/clients", response_model=list[ClientSummary], summary="列出外部调用方")
def list_clients(session: SessionDep, admin: AdminDep) -> list[ClientSummary]:
    records = session.execute(select(ApiClient).order_by(ApiClient.created_at)).scalars()
    return [
        ClientSummary(
            id=r.id,
            name=r.name,
            client_id=r.client_id,
            scopes=r.scopes,
            enabled=r.enabled,
            created_at=r.created_at,
            last_used_at=r.last_used_at,
        )
        for r in records
    ]


@router.post("/clients", response_model=CreateClientResponse, summary="创建外部调用方")
def create_api_client(
    payload: CreateClientRequest, session: SessionDep, admin: AdminDep
) -> CreateClientResponse:
    created: CreatedClient = create_client(session, name=payload.name, scopes=payload.scopes)
    audit_record(
        session,
        actor=admin,
        action="client.create",
        resource=created.client_id,
        detail={"name": created.name, "scopes": payload.scopes},
    )
    return CreateClientResponse(
        client_id=created.client_id,
        client_secret=created.plaintext_secret,
        name=created.name,
    )


@router.delete("/clients/{client_id}", status_code=204, summary="吊销外部调用方")
def revoke_client(client_id: str, session: SessionDep, admin: AdminDep) -> None:
    result: CursorResult = session.execute(  # type: ignore[assignment]
        delete(ApiClient).where(ApiClient.client_id == client_id)
    )
    if result.rowcount == 0:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"调用方不存在: {client_id}")
    audit_record(session, actor=admin, action="client.revoke", resource=client_id)


class OidcProviderUpsert(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    display_name: str = Field(min_length=1, max_length=120)
    issuer: str = Field(min_length=1)
    client_id: str = Field(min_length=1)

    client_secret: str | None = None
    scopes: str = "openid email profile"
    claim_map: dict[str, str] = Field(default_factory=dict)
    enabled: bool = True

    tenant_id: str = "default"

    auto_provision: bool = False

    key_map: dict[str, KeyRuleIn] = Field(default_factory=dict)

    protocol: Literal["oidc", "oauth2"] = "oidc"

    endpoints: dict[str, str] = Field(default_factory=dict)

    match: dict[str, str] = Field(default_factory=dict)

    match_linked: bool = False

    open_signup: bool = False


class OidcProviderOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    display_name: str
    issuer: str
    client_id: str
    scopes: str
    claim_map: dict[str, str]
    enabled: bool
    tenant_id: str = "default"
    auto_provision: bool = False
    key_map: dict[str, KeyRuleIn] = Field(default_factory=dict)
    protocol: str = "oidc"
    endpoints: dict[str, str] = Field(default_factory=dict)
    match: dict[str, str] = Field(default_factory=dict)
    match_linked: bool = False
    open_signup: bool = False

    match_linked_eligible: bool = False

    kind: str = GENERIC


@router.get("/oidc-presets", response_model=list[OidcPreset], summary="支持哪些登录方式")
def list_oidc_presets(admin: AdminDep) -> list[OidcPreset]:
    """配置页用它渲染"先选哪一家"那一步：issuer 长什么样、去哪儿登记应用、
    哪个 claim 要覆盖。

    **这不是每家一套代码**，代码路径只有一条通用 OIDC——这张表填的全是表单默认值，
    和 `GET /connections/kinds` 是同一个形状。

    路由放在 `/oidc-providers/{id}` 之前不是必须的（前缀不同），但和那一族放在
    一起读起来更清楚。
    """
    return OIDC_PRESETS


@router.get("/oidc-providers", response_model=list[OidcProviderOut], summary="列出登录提供商")
def list_providers(session: SessionDep, admin: AdminDep) -> list[OidcProviderOut]:
    records = session.execute(select(OidcProvider).order_by(OidcProvider.id)).scalars()
    return [
        OidcProviderOut(
            id=r.id,
            display_name=r.display_name,
            issuer=r.issuer,
            client_id=r.client_id,
            scopes=r.scopes,
            claim_map=r.claim_map or {},
            enabled=r.enabled,
            tenant_id=r.tenant_id,
            auto_provision=r.auto_provision,
            key_map=_key_map_out(r),
            protocol=r.protocol,
            endpoints=r.endpoints or {},
            match=r.match or {},
            match_linked=r.match_linked,
            open_signup=r.open_signup,
            match_linked_eligible=oidc.linked_claim_eligible(r),
            kind=match_preset(r.issuer, r.protocol),
        )
        for r in records
    ]


@router.post("/oidc-providers/check", response_model=OidcProbe, summary="试一下这套配置对不对")
def check_oidc_provider(
    payload: OidcProviderUpsert, session: SessionDep, admin: AdminDep
) -> OidcProbe:
    """拉一次 discovery，顺带验一下密钥。**不保存。**

    路由放在 `/{provider_id}` **之前**——否则 `check` 会被当成一个提供商 id。
    （连接那边的 `/kinds` 踩过同一个坑。）

    密钥留空时用**已存的那把**去验：编辑已有配置时人不会重填密钥，而"改了
    scope 之后还通不通"恰恰是这时候最想知道的。
    """
    secret = payload.client_secret or ""
    if not secret:
        record = session.get(OidcProvider, payload.id)
        if record is not None and record.client_secret_enc:
            secret = get_cipher().decrypt(record.client_secret_enc)
    if payload.protocol == PROTOCOL_OAUTH2:
        result = oauth2_login.probe(
            endpoints=payload.endpoints,
            client_id=payload.client_id,
            client_secret=secret,
            policy=outbound_policy.rules(session),
        )
    else:
        result = oidc.probe(
            issuer=payload.issuer,
            client_id=payload.client_id,
            client_secret=secret,
            scopes=payload.scopes,
            outbound_policy=outbound_policy.rules(session),
        )

    audit_record(
        session,
        actor=admin,
        action="oidc_provider.check",
        resource=payload.id or "(未命名)",
        detail={"issuer": payload.issuer, "ok": result.ok, "credentials_ok": result.credentials_ok},
    )
    return result


SIGNUP_KINDS = frozenset({"github", "google"})


_KEPT_WHEN_OMITTED = frozenset(
    {
        "scopes",
        "claim_map",
        "enabled",
        "tenant_id",
        "auto_provision",
        "protocol",
        "endpoints",
        "match_linked",
        "open_signup",
    }
)


@router.put(
    "/oidc-providers/{provider_id}",
    response_model=OidcProviderOut,
    summary="新建或更新登录提供商",
)
def save_provider(
    provider_id: str, payload: OidcProviderUpsert, session: SessionDep, admin: AdminDep
) -> OidcProviderOut:
    if payload.id != provider_id:
        raise InvalidRequestError("路径里的 id 与请求体里的 id 不一致")

    record = session.get(OidcProvider, provider_id)
    if record is not None:
        payload = payload.model_copy(
            update={
                name: getattr(record, name)
                for name in _KEPT_WHEN_OMITTED - payload.model_fields_set
            }
        )
    tenant = payload.tenant_id or "default"

    if payload.open_signup and tenant != "default":
        raise InvalidRequestError("开放注册的登录方式只能接在默认租户上")

    if payload.open_signup and match_preset(payload.issuer, payload.protocol) not in SIGNUP_KINDS:
        raise InvalidRequestError("只有 GitHub、Google 登录方式能用于开放注册")

    if tenant != "default" and (record is None or record.tenant_id != tenant):
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", tenant):
            raise InvalidRequestError("租户编号只能用字母、数字、- 和 _，最多 64 个字符")
        users.require_tenant_slot(session, tenant)
    if record is None:
        if not payload.client_secret:
            raise InvalidRequestError("新建提供商必须提供 client_secret")
        record = OidcProvider(id=provider_id, client_secret_enc="")
        session.add(record)

    record.display_name = payload.display_name
    record.protocol = payload.protocol
    record.endpoints = (
        oauth2_login.validate_endpoints(payload.endpoints)
        if payload.protocol == PROTOCOL_OAUTH2
        else {}
    )
    preset = PRESETS_BY_KIND[match_preset(payload.issuer, payload.protocol)]

    if payload.protocol == PROTOCOL_OAUTH2 and preset.tenant_claim:  # noqa: SIM102
        if not record.endpoints.get(TENANT_KEY):
            raise InvalidRequestError(
                f"{preset.label}登录方式必须填企业编号（{preset.tenant_claim}），"
                "只放这个企业的账号登录"
            )
    record.issuer = payload.issuer
    record.client_id = payload.client_id
    record.scopes = payload.scopes
    record.claim_map = payload.claim_map
    record.enabled = payload.enabled
    previous_tenant = record.tenant_id
    tenant_changed = previous_tenant is not None and previous_tenant != tenant
    record.tenant_id = tenant
    record.auto_provision = payload.auto_provision
    if "key_map" in payload.model_fields_set:
        key_map = {key_id: rule.model_dump() for key_id, rule in payload.key_map.items()}
        identity_keys.require_defined(session, record.tenant_id, list(key_map))
        record.key_map = key_map
    elif tenant_changed:
        record.key_map = {}
    if "match" in payload.model_fields_set:
        record.match = _valid_match(session, record.tenant_id, payload.match)
    elif tenant_changed and str((record.match or {}).get("target", "")).startswith(
        MATCH_KEY_PREFIX
    ):
        record.match = {}

    if payload.match_linked and not oidc.linked_claim_eligible(record):
        raise InvalidRequestError(
            "只有钉了企业编号、按企业管理员分配的邮箱（飞书企业邮箱）认账号的登录方式，"
            "才能自动认到已用其他方式登录过的账号"
        )
    record.match_linked = payload.match_linked
    record.open_signup = payload.open_signup
    secret_rotated = False
    if payload.client_secret:
        record.client_secret_enc = get_cipher().encrypt(payload.client_secret)
        secret_rotated = True
    session.flush()

    restamped = identity_keys.restamp_from_email(session, record)
    audit_record(
        session,
        actor=admin,
        action="oidc_provider.save",
        resource=provider_id,
        detail={
            "issuer": record.issuer,
            "client_id": record.client_id,
            "enabled": record.enabled,
            "previous_tenant_id": previous_tenant,
            "tenant_id": record.tenant_id,
            "auto_provision": record.auto_provision,
            "key_map": record.key_map or {},
            "protocol": record.protocol,
            "endpoints": record.endpoints or {},
            "match": record.match or {},
            "match_linked": record.match_linked,
            "open_signup": record.open_signup,
            "restamped": restamped,
            "secret_rotated": secret_rotated,
        },
    )

    return OidcProviderOut(
        id=record.id,
        display_name=record.display_name,
        issuer=record.issuer,
        client_id=record.client_id,
        scopes=record.scopes,
        claim_map=record.claim_map or {},
        enabled=record.enabled,
        tenant_id=record.tenant_id,
        auto_provision=record.auto_provision,
        key_map=_key_map_out(record),
        protocol=record.protocol,
        endpoints=record.endpoints or {},
        match=record.match or {},
        match_linked=record.match_linked,
        open_signup=record.open_signup,
        match_linked_eligible=oidc.linked_claim_eligible(record),
        kind=match_preset(record.issuer, record.protocol),
    )


def _valid_match(session: Session, tenant: str, raw: dict[str, str]) -> dict[str, str]:

    if not raw:
        return {}
    claim, target = (raw.get("claim") or "").strip(), (raw.get("target") or "").strip()
    if set(raw) - {"claim", "target"} or not claim:
        raise InvalidRequestError(
            "匹配规则只有 claim（用户信息里的字段）和 target 两项，claim 不能空"
        )
    if target.startswith(MATCH_KEY_PREFIX):
        identity_keys.require_defined(session, tenant, [target[len(MATCH_KEY_PREFIX) :]])
    elif target != MATCH_EMAIL:
        raise InvalidRequestError("匹配目标只能是 email（账号邮箱）或 key:<权限键编号>")
    return {"claim": claim, "target": target}


def _key_map_out(record: OidcProvider) -> dict[str, KeyRuleIn]:
    return {
        key_id: KeyRuleIn(claim=rule["claim"], take=rule["take"])
        for key_id, rule in identity_keys.rules_of(record).items()
    }


@router.get(
    "/sso-pending", response_model=list[SsoPendingOut], summary="自动认领被拒、等处理的登录"
)
def list_sso_pending(
    session: SessionDep, admin: AdminDep, provider_id: str | None = None
) -> list[SsoPendingOut]:
    return sso_pending.list_pending(session, provider_id)


@router.get(
    "/sso-pending/batch", response_model=list[SsoBatchRow], summary="按企业邮箱批量绑定：预览"
)
def preview_sso_batch(
    session: SessionDep, admin: AdminDep, provider_id: str | None = None
) -> list[SsoBatchRow]:
    return sso_pending.batch_preview(session, provider_id)


@router.post(
    "/sso-pending/batch", response_model=SsoBatchResult, summary="按企业邮箱批量绑定：确认"
)
def confirm_sso_batch(body: SsoBatchBind, session: SessionDep, admin: AdminDep) -> SsoBatchResult:
    result = sso_pending.batch_bind(session, body, admin.actor_id)
    audit_record(
        session,
        actor=admin,
        action="sso_pending.batch_bind",
        resource="sso-pending",
        detail={"bound": result.bound, "skipped": result.skipped, "admins": body.include_admins},
    )
    return result


@router.post("/sso-pending/{pending_id}/bind", status_code=204, summary="绑定到某个账号")
def bind_sso_pending(
    pending_id: str, body: SsoPendingBind, session: SessionDep, admin: AdminDep
) -> None:
    user = sso_pending.bind(session, pending_id, body.user_id, admin.actor_id)
    audit_record(
        session,
        actor=admin,
        action="sso_pending.bind",
        resource=user.code,
        detail={"pending": pending_id, "user": user.id},
    )


@router.post("/sso-pending/{pending_id}/create", status_code=204, summary="新建账号并绑定")
def create_from_sso_pending(pending_id: str, session: SessionDep, admin: AdminDep) -> None:
    user = sso_pending.create_account(session, pending_id, admin.actor_id)
    audit_record(
        session,
        actor=admin,
        action="sso_pending.create",
        resource=user.code,
        detail={"pending": pending_id, "user": user.id},
    )


@router.post("/sso-pending/{pending_id}/ignore", status_code=204, summary="忽略")
def ignore_sso_pending(pending_id: str, session: SessionDep, admin: AdminDep) -> None:
    sso_pending.ignore(session, pending_id, admin.actor_id)
    audit_record(session, actor=admin, action="sso_pending.ignore", resource=pending_id, detail={})


@router.delete("/oidc-providers/{provider_id}", status_code=204, summary="删除登录提供商")
def delete_provider(provider_id: str, session: SessionDep, admin: AdminDep) -> None:
    record = session.get(OidcProvider, provider_id)
    if record is None:
        raise not_found(ErrorCode.UNAUTHENTICATED, f"提供商不存在: {provider_id}")
    session.delete(record)
    audit_record(session, actor=admin, action="oidc_provider.delete", resource=provider_id)


TenantIdPath = Annotated[str, Path(pattern=r"^[A-Za-z0-9_-]{1,64}$")]


@router.get("/identity-keys", response_model=list[IdentityKeyOut], summary="列出租户的权限键")
def list_identity_keys(
    session: SessionDep,
    admin: AdminDep,
    tenant_id: Annotated[str | None, Query(pattern=r"^[A-Za-z0-9_-]{1,64}$")] = None,
) -> list[IdentityKeyOut]:
    return identity_keys.list_keys(session, tenant_id or admin.tenant_id)


@router.put(
    "/identity-keys/{tenant_id}/{key_id}",
    response_model=IdentityKeyOut,
    summary="新建权限键，或改名 / 设为默认",
)
def save_identity_key(
    tenant_id: TenantIdPath,
    key_id: str,
    body: IdentityKeySave,
    session: SessionDep,
    admin: AdminDep,
) -> IdentityKeyOut:
    """设成默认时，租户里原来的默认键同时取消（同一个事务）。编号建了不能改。"""
    saved = identity_keys.save_key(session, tenant_id, key_id, body, actor_id=admin.actor_id)
    audit_record(
        session,
        actor=admin,
        action="identity_key.save",
        resource=f"{tenant_id}/{key_id}",
        detail={"name": saved.name, "is_default": saved.is_default},
    )
    return saved


@router.delete(
    "/identity-keys/{tenant_id}/{key_id}", status_code=204, summary="删除权限键（被规则用着时 409）"
)
def delete_identity_key(
    tenant_id: TenantIdPath, key_id: str, session: SessionDep, admin: AdminDep
) -> None:
    purged = identity_keys.delete_key(session, tenant_id, key_id)
    audit_record(
        session,
        actor=admin,
        action="identity_key.delete",
        resource=f"{tenant_id}/{key_id}",
        detail={"purged": purged},
    )


def _jsonable(value: Any) -> Any:

    from datetime import date
    from decimal import Decimal

    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


@router.get("/code-key", response_model=CodeKeyStatus, summary="本租户代码对象加密的状态")
def get_code_key(admin: AdminDep) -> CodeKeyStatus:
    source, versions = code_keys.status(admin.tenant_id)
    return CodeKeyStatus(
        source=source,
        versions=[CodeKeyVersion(version=v, created_at=at) for v, at in versions],
    )


@router.post(
    "/code-key/rotate", response_model=CodeKeyRotation, summary="轮换本租户代码对象的数据密钥"
)
def rotate_code_key(session: SessionDep, admin: AdminDep) -> CodeKeyRotation:
    """新版本立即生效（别的进程最多晚一分钟）；旧版本保留，用它加密的对象照常可读。"""
    version = code_keys.rotate(admin.tenant_id)
    audit_record(
        session,
        actor=admin,
        action="code.key.rotate",
        resource=admin.tenant_id,
        detail={"version": version},
    )
    return CodeKeyRotation(version=version)
