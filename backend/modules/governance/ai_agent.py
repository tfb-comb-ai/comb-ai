from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.ai_agent import (
    AiGatewaySettings,
    AiGatewaySettingsSave,
    AiModelChoice,
    AiModelCompat,
    AiModelOut,
    AiModelPrice,
    AiModelSave,
    AiModelThinking,
    AiProviderDiscovery,
    AiProviderOut,
    AiProviderSave,
    AiTenantPolicyOut,
    AiTenantPolicySave,
    AiThinkingOption,
    AiVisibility,
)
from contracts.errors import ForbiddenError, InvalidRequestError, NotFoundError
from core.crypto import get_cipher
from db.models import (
    AiModel,
    AiProvider,
    AiTenantPolicy,
    AppUser,
    SystemAiProvider,
    TenantSnapshotReader,
)
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url
from modules.governance import ai_catalog, ai_providers, ai_usage, content_guard
from modules.governance.tokens import Principal

NOT_CONFIGURED = "管理员还没有配置 AI 服务商"
TENANT_NOT_ENABLED = "本租户尚未开通 AI 助手，请联系平台运营方"


DEFAULT_TENANT = "default"


@dataclass(frozen=True)
class Resolved:
    model: AiModel
    provider: AiProvider


def _now() -> datetime:
    return datetime.now(timezone.utc)


def list_providers(session: Session) -> list[AiProvider]:
    return list(
        session.scalars(select(AiProvider).order_by(AiProvider.sort_order, AiProvider.id)).all()
    )


def _price(row: AiModel) -> AiModelPrice | None:
    return AiModelPrice(**row.price) if row.price else None


def _thinking(row: AiModel) -> AiModelThinking | None:
    return AiModelThinking(**row.thinking) if row.thinking else None


def _thinking_options(row: AiModel) -> dict[str, Any]:

    thinking = _thinking(row)
    if thinking is None:
        return {"thinking": [], "thinking_default": None}
    return {
        "thinking": [AiThinkingOption(id=lv.id, label=lv.label) for lv in thinking.levels],
        "thinking_default": thinking.default,
    }


def to_model_out(row: AiModel) -> AiModelOut:
    return AiModelOut(
        id=row.id,
        provider_id=row.provider_id,
        model=row.model,
        label=row.label,
        enabled=row.enabled,
        context_window=row.context_window,
        max_output_tokens=row.max_output_tokens,
        limits_mode=row.limits_mode,
        limits_source=row.limits_source,
        temperature=row.temperature,
        visibility=AiVisibility(**row.visibility),
        sort_order=row.sort_order,
        compat=AiModelCompat(**(row.compat or {})),
        price=_price(row),
        thinking=_thinking(row),
        input_modalities=row.input_modalities,
        updated_at=row.updated_at,
    )


def to_provider_out(row: AiProvider) -> AiProviderOut:
    return AiProviderOut(
        id=row.id,
        name=row.name,
        base_url=row.base_url,
        has_key=bool(row.api_key_enc),
        enabled=row.enabled,
        sort_order=row.sort_order,
        models=[to_model_out(m) for m in row.models],
        kind=row.kind,
        preset_id=row.preset_id,
        api_format=row.api_format,
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


def _require_provider(session: Session, provider_id: int) -> AiProvider:
    row = session.get(AiProvider, provider_id)
    if row is None:
        raise NotFoundError("服务商不存在")
    return row


def discover_provider(session: Session, provider_id: int) -> AiProviderDiscovery:
    return ai_catalog.discover(session, _require_provider(session, provider_id))


def sync_provider(
    session: Session, provider_id: int, *, details: bool = True
) -> AiProviderDiscovery:
    provider = _require_provider(session, provider_id)
    result = ai_catalog.discover(session, provider, details=details)
    available = {m.model: m for m in result.models}
    for row in provider.models:
        spec = available.get(row.model)
        if (
            row.limits_mode == "auto"
            and spec
            and spec.context_window
            and spec.max_output_tokens
            and 0 < spec.max_output_tokens <= spec.context_window
        ):
            row.context_window, row.max_output_tokens = spec.context_window, spec.max_output_tokens
            row.limits_source = spec.source
    session.flush()
    return result


def _name_taken(session: Session, name: str, *, except_id: int | None = None) -> bool:
    found = session.scalar(select(AiProvider.id).where(AiProvider.name == name))
    return found is not None and found != except_id


def _base_url(payload: AiProviderSave) -> str:
    base = payload.base_url.strip().rstrip("/")
    try:
        parsed = urlsplit(base)
        _ = parsed.port
    except ValueError as exc:
        raise InvalidRequestError("服务商地址或端口不正确") from exc
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise InvalidRequestError("服务商地址不能包含账号、查询参数或片段")
    if payload.preset_id:
        preset = ai_providers.require(payload.preset_id)
        if preset.kind != payload.kind:
            raise InvalidRequestError("服务商预设与接入方式不一致")

        preset_url = preset.url_for(payload.api_format)
        expected = urlsplit(preset_url)
        if (
            preset_url
            and parsed.scheme == expected.scheme
            and parsed.netloc == expected.netloc
            and not parsed.path.strip("/")
        ):
            base = preset_url
    if payload.kind == "newapi" and not base.endswith("/v1"):
        base += "/v1"
    return base


def create_provider(session: Session, payload: AiProviderSave, *, actor: str) -> AiProvider:
    base = _base_url(payload)
    check_outbound_url(base, outbound_policy.rules(session))
    if _name_taken(session, payload.name):
        raise InvalidRequestError("已有同名的服务商")
    row = AiProvider(
        name=payload.name,
        base_url=base,
        kind=payload.kind,
        preset_id=payload.preset_id,
        api_format=payload.api_format,
        api_key_enc=get_cipher().encrypt(payload.api_key) if payload.api_key else "",
        enabled=payload.enabled,
        sort_order=payload.sort_order,
        updated_by=actor,
        updated_at=_now(),
    )
    session.add(row)
    session.flush()
    session.refresh(row)
    return row


def update_provider(
    session: Session, provider_id: int, payload: AiProviderSave, *, actor: str
) -> AiProvider:
    row = _require_provider(session, provider_id)
    base = _base_url(payload)
    old, new = urlsplit(row.base_url), urlsplit(base)
    if (
        row.api_key_enc
        and not payload.api_key
        and (old.scheme, old.hostname, old.port or (443 if old.scheme == "https" else 80))
        != (new.scheme, new.hostname, new.port or (443 if new.scheme == "https" else 80))
    ):
        raise InvalidRequestError("更换服务商地址需要重新填写 API Key")
    check_outbound_url(base, outbound_policy.rules(session))
    if _name_taken(session, payload.name, except_id=row.id):
        raise InvalidRequestError("已有同名的服务商")
    if (row.base_url, row.kind) != (base, payload.kind):
        for model in row.models:
            if model.limits_mode == "auto":
                model.limits_source, model.enabled = "", False
    row.name = payload.name
    row.base_url = base
    row.kind = payload.kind
    row.preset_id = payload.preset_id
    row.api_format = payload.api_format
    if payload.api_key:
        row.api_key_enc = get_cipher().encrypt(payload.api_key)
    row.enabled = payload.enabled
    row.sort_order = payload.sort_order
    row.updated_by, row.updated_at = actor, _now()
    session.flush()
    _drop_default_if_unusable(session)
    return row


def delete_provider(session: Session, provider_id: int) -> None:
    row = _require_provider(session, provider_id)
    session.delete(row)
    session.flush()
    _drop_default_if_unusable(session)


def _require_model(session: Session, model_id: int) -> AiModel:
    row = session.get(AiModel, model_id)
    if row is None:
        raise NotFoundError("模型不存在")
    return row


def _apply(session: Session, row: AiModel, payload: AiModelSave, actor: str) -> None:
    context, output, source = payload.context_window, payload.max_output_tokens, ""
    if payload.limits_mode == "auto":
        if (
            row.limits_mode == "auto"
            and row.model == payload.model
            and row.limits_source
            and 0 < row.max_output_tokens <= row.context_window
        ):
            context, output, source = row.context_window, row.max_output_tokens, row.limits_source
        else:
            provider = _require_provider(session, row.provider_id)
            discovered = ai_catalog.discover(session, provider, details=False)
            matched = next((m for m in discovered.models if m.model == payload.model), None)
            if (
                matched is None
                or matched.context_window is None
                or matched.max_output_tokens is None
            ):
                raise InvalidRequestError("这个大模型的规格未确认，请核对型号或使用手动覆盖")
            context, output, source = (
                matched.context_window,
                matched.max_output_tokens,
                matched.source,
            )
    if not 0 < output <= context:
        raise InvalidRequestError("最大输出必须是正整数，且不能超过上下文长度")
    row.model = payload.model
    row.label = payload.label or payload.model
    row.enabled = payload.enabled
    row.context_window = context
    row.max_output_tokens = output
    row.limits_mode = payload.limits_mode
    row.limits_source = source
    row.temperature = payload.temperature
    row.visibility = {
        "roles": sorted(set(payload.visibility.roles)),
        "user_ids": list(dict.fromkeys(payload.visibility.user_ids)),
    }
    row.sort_order = payload.sort_order
    row.compat = payload.compat.model_dump()
    row.price = payload.price.model_dump(mode="json") if payload.price else None
    row.thinking = payload.thinking.model_dump(mode="json") if payload.thinking else None
    row.input_modalities = list(dict.fromkeys(payload.input_modalities)) or ["text"]
    row.updated_by, row.updated_at = actor, _now()


def _flush_model(session: Session) -> None:
    try:
        session.flush()
    except IntegrityError as exc:
        session.rollback()
        raise InvalidRequestError("这个服务商下已有同名的模型") from exc


def add_model(session: Session, provider_id: int, payload: AiModelSave, *, actor: str) -> AiModel:
    _require_provider(session, provider_id)
    row = AiModel(provider_id=provider_id)
    _apply(session, row, payload, actor)
    session.add(row)
    _flush_model(session)
    session.refresh(row)
    return row


def update_model(session: Session, model_id: int, payload: AiModelSave, *, actor: str) -> AiModel:
    row = _require_model(session, model_id)
    _apply(session, row, payload, actor)
    _flush_model(session)
    _drop_default_if_unusable(session)
    return row


def delete_model(session: Session, model_id: int) -> None:
    session.delete(_require_model(session, model_id))
    session.flush()
    _drop_default_if_unusable(session)


def _settings_row(session: Session) -> SystemAiProvider | None:
    return session.get(SystemAiProvider, 1)


def get_settings(session: Session) -> AiGatewaySettings:
    row = _settings_row(session)
    if row is None:
        return AiGatewaySettings()
    return AiGatewaySettings(
        default_model_id=row.default_model_id,
        daily_token_quota=row.daily_token_quota,
        mcp_disabled_tools=list(row.mcp_disabled_tools or []),
        mcp_people_info=bool(row.mcp_people_info),
        content_guard=content_guard.public(row.content_guard or {}),
        updated_by=row.updated_by,
        updated_at=row.updated_at,
    )


def mcp_disabled_tools(session: Session) -> set[str]:

    row = _settings_row(session)
    return set(row.mcp_disabled_tools or []) if row is not None else set()


def mcp_settings(session: Session) -> tuple[set[str], bool]:

    row = _settings_row(session)
    if row is None:
        return set(), False
    return set(row.mcp_disabled_tools or []), bool(row.mcp_people_info)


def save_settings(
    session: Session, payload: AiGatewaySettingsSave, *, actor: str
) -> AiGatewaySettings:

    row = _settings_row(session)
    if row is None:
        row = SystemAiProvider(id=1)
        session.add(row)
    if "default_model_id" in payload.model_fields_set:
        if payload.default_model_id is not None:
            model = _require_model(session, payload.default_model_id)
            if not model.enabled or not model.provider.enabled:
                raise InvalidRequestError("默认模型必须是已启用的模型")
        row.default_model_id = payload.default_model_id
    if "daily_token_quota" in payload.model_fields_set:
        row.daily_token_quota = payload.daily_token_quota
    if "mcp_disabled_tools" in payload.model_fields_set:
        row.mcp_disabled_tools = sorted(set(payload.mcp_disabled_tools or []))
    if "mcp_people_info" in payload.model_fields_set and payload.mcp_people_info is not None:
        row.mcp_people_info = payload.mcp_people_info
    if payload.content_guard is not None:
        row.content_guard = content_guard.merged(
            session, dict(row.content_guard or {}), payload.content_guard
        )
    row.updated_by, row.updated_at = actor, _now()
    session.flush()
    return get_settings(session)


def _drop_default_if_unusable(session: Session) -> None:

    row = _settings_row(session)
    if row is None or row.default_model_id is None:
        return
    alive = session.scalar(
        select(AiModel.id)
        .join(AiProvider, AiProvider.id == AiModel.provider_id)
        .where(
            AiModel.id == row.default_model_id,
            AiModel.enabled.is_(True),
            AiProvider.enabled.is_(True),
        )
    )
    if alive is None:
        row.default_model_id = None
        session.flush()


def tenant_policy(session: Session, tenant_id: str) -> AiTenantPolicy | None:
    return session.get(AiTenantPolicy, tenant_id)


def require_tenant_enabled(session: Session, principal: Principal) -> AiTenantPolicy | None:

    if principal.tenant_id == DEFAULT_TENANT:
        return None
    policy = tenant_policy(session, principal.tenant_id)
    if policy is None or not policy.enabled:
        raise ForbiddenError(TENANT_NOT_ENABLED)
    return policy


_TENANT_ID = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def _policy_outs(session: Session, rows: list[AiTenantPolicy]) -> list[AiTenantPolicyOut]:

    if not rows:
        return []
    tenants = [r.tenant_id for r in rows]
    alive = set(session.scalars(select(AiModel.id)))
    used = ai_usage.tenants_used_today(session, tenants)
    with_users = set(
        session.scalars(select(AppUser.tenant_id).where(AppUser.tenant_id.in_(tenants)).distinct())
    )
    ready = set(
        session.scalars(
            select(TenantSnapshotReader.tenant_id).where(
                TenantSnapshotReader.tenant_id.in_(tenants)
            )
        )
    )
    return [
        AiTenantPolicyOut(
            tenant_id=r.tenant_id,
            enabled=r.enabled,
            model_ids=[i for i in r.model_ids if i in alive],
            daily_token_quota=r.daily_token_quota,
            used_today=used.get(r.tenant_id, 0),
            has_users=r.tenant_id in with_users,
            query_replica_ready=r.tenant_id in ready,
            updated_by=r.updated_by,
            updated_at=r.updated_at,
        )
        for r in rows
    ]


def list_tenant_policies(session: Session) -> list[AiTenantPolicyOut]:
    rows = session.scalars(select(AiTenantPolicy).order_by(AiTenantPolicy.tenant_id)).all()
    return _policy_outs(session, list(rows))


def save_tenant_policy(
    session: Session, tenant_id: str, payload: AiTenantPolicySave, *, actor: str
) -> AiTenantPolicyOut:

    if tenant_id == DEFAULT_TENANT:
        raise InvalidRequestError("默认租户（平台运营方自己）不需要开通")
    if not _TENANT_ID.fullmatch(tenant_id):
        raise InvalidRequestError("租户编号只能用字母、数字、下划线、点和连字符，最长 64 个字符")
    wanted = list(dict.fromkeys(payload.model_ids))
    if payload.enabled:
        if not wanted:
            raise InvalidRequestError("开通前至少选一个大模型")
        alive = set(session.scalars(select(AiModel.id).where(AiModel.id.in_(wanted))))
        missing = [i for i in wanted if i not in alive]
        if missing:
            raise InvalidRequestError(f"这些大模型不存在：{', '.join(str(i) for i in missing)}")
    row = session.get(AiTenantPolicy, tenant_id)
    if row is None:
        row = AiTenantPolicy(tenant_id=tenant_id)
        session.add(row)
    row.enabled = payload.enabled
    row.model_ids = wanted
    row.daily_token_quota = payload.daily_token_quota
    row.updated_by, row.updated_at = actor, _now()
    session.flush()
    return _policy_outs(session, [row])[0]


def delete_tenant_policy(session: Session, tenant_id: str) -> None:

    row = session.get(AiTenantPolicy, tenant_id)
    if row is not None:
        session.delete(row)
        session.flush()


def _allowed_ids(session: Session, principal: Principal, *, strict: bool) -> set[int] | None:

    if principal.tenant_id == DEFAULT_TENANT:
        return None
    if strict:
        policy = require_tenant_enabled(session, principal)
    else:
        policy = tenant_policy(session, principal.tenant_id)
        if policy is not None and not policy.enabled:
            policy = None
    return set(policy.model_ids) if policy is not None else set()


def is_visible(model: AiModel, principal: Principal) -> bool:

    if principal.is_admin and principal.tenant_id == DEFAULT_TENANT:
        return True
    roles, user_ids = model.visibility.get("roles", []), model.visibility.get("user_ids", [])
    if not roles and not user_ids:
        return True
    return principal.role in roles or principal.actor_id in user_ids


def _usable(session: Session) -> list[Resolved]:

    rows = session.execute(
        select(AiModel, AiProvider)
        .join(AiProvider, AiProvider.id == AiModel.provider_id)
        .where(
            AiModel.enabled.is_(True), AiProvider.enabled.is_(True), AiProvider.api_key_enc != ""
        )
        .order_by(AiProvider.sort_order, AiProvider.id, AiModel.sort_order, AiModel.id)
    ).all()
    return [Resolved(model=m, provider=p) for m, p in rows]


def visible_models(session: Session, principal: Principal) -> list[Resolved]:
    allowed = _allowed_ids(session, principal, strict=False)
    return [
        r
        for r in _usable(session)
        if (allowed is None or r.model.id in allowed) and is_visible(r.model, principal)
    ]


def resolve(session: Session, principal: Principal, requested: str | None) -> Resolved:

    allowed = _allowed_ids(session, principal, strict=True)
    usable = _usable(session)

    scoped = usable if allowed is None else [r for r in usable if r.model.id in allowed]
    if requested in (None, "", "default"):
        if not scoped:
            raise InvalidRequestError(NOT_CONFIGURED, params={"reason": "llm_not_configured"})
        visible = [r for r in scoped if is_visible(r.model, principal)]
        if not visible:
            raise InvalidRequestError("没有可供你使用的模型，请联系管理员")
        default_id = get_settings(session).default_model_id
        return next((r for r in visible if r.model.id == default_id), visible[0])
    if not requested.isdigit():
        raise InvalidRequestError("模型不可用")
    wanted = int(requested)
    found = next((r for r in usable if r.model.id == wanted), None)
    if found is None:
        raise InvalidRequestError("模型不可用")
    if (allowed is not None and found.model.id not in allowed) or not is_visible(
        found.model, principal
    ):
        raise ForbiddenError("你没有使用这个模型的权限")
    return found


def choices(session: Session, principal: Principal) -> list[AiModelChoice]:

    visible = visible_models(session, principal)
    if not visible:
        return []
    default_id = resolve(session, principal, None).model.id
    return [
        AiModelChoice(
            id=str(r.model.id),
            label=r.model.label or r.model.model,
            provider=r.provider.name,
            context_window=r.model.context_window,
            max_output_tokens=r.model.max_output_tokens,
            is_default=r.model.id == default_id,
            price=_price(r.model),
            input_modalities=r.model.input_modalities,
            **_thinking_options(r.model),
        )
        for r in visible
    ]
