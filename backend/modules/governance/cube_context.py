from typing import TypedDict

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import ForbiddenError, NotFoundError
from core.settings import get_settings
from db.models import ApiClient, AppUser, ExportJobRecord, SemanticModel
from modules.cube_gateway.joining import TABLE_RESOLVER
from modules.data_platform.table_files import TableFile
from modules.governance import table_access, users
from modules.governance.authorization import require_controlled_inheritance, require_resource
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import DEV_PRINCIPAL, Principal


class TrustedCubeIdentity(TypedDict):
    tenant: str
    actor: str
    actor_type: str
    groups: list[str]
    spaces: list[str]


def bind(session: Session, principal: Principal) -> None:
    from modules.governance.execution import bind_credential_use

    bind_credential_use(session, principal)
    session.info["tenant_id"] = principal.tenant_id
    session.info["actor_id"] = principal.actor_id
    session.info["principal"] = principal
    session.info["cube_identity"] = {
        "tenant": principal.tenant_id,
        "actor": principal.actor_id,
        "actor_type": principal.actor_type,
        "groups": [principal.role],
        "spaces": sorted(reachable_ids(session, principal)),
    }

    def live(current: Session) -> Principal:
        if principal.actor_type == "user":
            state = users.live_state(current, principal.actor_id)
            if state is not None:
                return Principal(
                    actor_type="user",
                    actor_id=principal.actor_id,
                    role=state[0],
                    tenant_id=principal.tenant_id,
                    auth_version=state[1],
                )
        return principal

    def authorize_model(current: Session, model_id: str) -> None:
        current_principal = live(current)
        require_resource(current, current_principal, "model", model_id, "use")
        if current.info.get("cube_resource_action") == "export":
            require_resource(current, current_principal, "model", model_id, "export")

    def join_table(current: Session, table_id: str) -> TableFile:

        return table_access.table_file(current, live(current), table_id)

    session.info["authorize_model_use"] = authorize_model
    session.info[TABLE_RESOLVER] = join_table
    session.info.pop("cube_resource_action", None)


def authorize_export(session: Session, principal: Principal, record: ExportJobRecord) -> None:

    model_id = (record.query or {}).get("model_id")
    if not isinstance(model_id, str) or not model_id:
        raise ForbiddenError("导出任务缺少可授权的语义模型")
    require_resource(session, principal, "model", model_id, "use")
    require_resource(session, principal, "model", model_id, "export")


def authorize_internal_model(
    session: Session, *, tenant: str, actor: str, actor_type: str, model_id: str
) -> None:

    model = session.get(SemanticModel, model_id, populate_existing=True)
    if model is None or model.tenant_id != tenant or model.deleted_at is not None:
        raise ForbiddenError("语义模型不存在或不可访问")
    if actor == "cube-refresh" and actor_type == "user":
        if model.space_id:
            require_controlled_inheritance(session, model.space_id, "model", model_id)
        return
    principal = _callback_principal(session, tenant=tenant, actor=actor, actor_type=actor_type)
    require_resource(session, principal, "model", model_id, "use")


CODE_VIEW_ACTIONS = frozenset({"code.view", "code.edit", "code.review", "code.admin"})


def authorize_internal_preview(
    session: Session, *, tenant: str, actor: str, actor_type: str, space_id: str
) -> None:

    from modules.governance import spaces

    if actor_type != "user":
        raise ForbiddenError("变更预览只对登录用户开放")
    principal = _callback_principal(session, tenant=tenant, actor=actor, actor_type=actor_type)
    try:
        space = spaces.require_space(session, principal, space_id)
    except NotFoundError:
        raise ForbiddenError("没有这个空间代码仓库的读取权限") from None
    if not CODE_VIEW_ACTIONS & set(spaces.permissions(session, principal, space)):
        raise ForbiddenError("没有这个空间代码仓库的读取权限")


def authorize_internal_profile(
    session: Session, *, tenant: str, actor: str, actor_type: str, space_id: str, target: dict
) -> None:

    from modules.governance import collection_execution, space_connections

    if actor_type != "user":
        raise ForbiddenError("数据摸底只对登录用户开放")
    principal = _callback_principal(session, tenant=tenant, actor=actor, actor_type=actor_type)
    if target.get("kind") == "dataset":
        collection_execution.require_dataset_action(session, principal, space_id, "preview")
    elif target.get("kind") == "warehouse":
        space_connections.require_preview(
            session,
            principal,
            space_id,
            str(target.get("registration")),
            str(target.get("schema") or ""),
            str(target.get("table")),
        )
    else:
        raise ForbiddenError("摸底产物缺少目标")


def _callback_principal(session: Session, *, tenant: str, actor: str, actor_type: str) -> Principal:
    if (
        actor_type == "user"
        and actor == DEV_PRINCIPAL.actor_id
        and tenant == DEV_PRINCIPAL.tenant_id
        and get_settings().dev_skip_auth
    ):
        principal = DEV_PRINCIPAL
    elif actor_type == "user":
        registered = session.get(AppUser, actor, populate_existing=True)
        state = users.live_state(session, actor)
        if state is None or registered is None or registered.tenant_id != tenant:
            raise ForbiddenError("查询调用者身份已失效")
        principal = Principal(
            actor_type="user",
            actor_id=actor,
            role=state[0],
            tenant_id=tenant,
            auth_version=state[1],
        )
    elif actor_type == "client" and tenant == "default":
        client = session.scalar(
            select(ApiClient)
            .where(ApiClient.client_id == actor, ApiClient.enabled.is_(True))
            .execution_options(populate_existing=True)
        )
        if client is None:
            raise ForbiddenError("查询调用方身份已失效")
        principal = Principal(
            actor_type="client", actor_id=actor, role="viewer", scopes=tuple(client.scopes.split())
        )
    else:
        raise ForbiddenError("查询调用方身份无效")
    return principal


def identity(session: Session) -> TrustedCubeIdentity:
    value = getattr(session, "info", {}).get("cube_identity")
    if not isinstance(value, dict):
        raise ForbiddenError("查询缺少服务端可信身份")
    tenant, actor = value.get("tenant"), value.get("actor")
    groups, spaces = value.get("groups"), value.get("spaces")
    if not isinstance(tenant, str) or not isinstance(actor, str):
        raise ForbiddenError("查询缺少服务端可信身份")
    if (
        not isinstance(groups, list)
        or not groups
        or not all(isinstance(group, str) for group in groups)
        or not isinstance(spaces, list)
        or not all(isinstance(space, str) for space in spaces)
    ):
        raise ForbiddenError("查询缺少服务端可信身份")
    actor_type = value.get("actor_type", "user")
    if actor_type not in ("user", "client"):
        raise ForbiddenError("查询缺少服务端可信身份")
    return {
        "tenant": tenant,
        "actor": actor,
        "actor_type": actor_type,
        "groups": groups,
        "spaces": spaces,
    }


def job_principal(session: Session, record: ExportJobRecord) -> Principal:

    actor = record.requested_by
    if not actor:
        raise ForbiddenError("导出任务缺少提交者身份")
    if (
        record.actor_type == "user"
        and actor == DEV_PRINCIPAL.actor_id
        and record.tenant_id == DEV_PRINCIPAL.tenant_id
        and get_settings().dev_skip_auth
    ):
        return DEV_PRINCIPAL
    if record.actor_type == "user":
        state = users.live_state(session, actor)
        if state is None or state[1] != record.auth_version:
            raise ForbiddenError("导出任务的登录授权已失效")
        principal = Principal(
            actor_type="user",
            actor_id=actor,
            role=state[0],
            tenant_id=record.tenant_id,
            auth_version=state[1],
        )
    elif record.actor_type == "client" and record.tenant_id == "default":
        client = session.scalar(
            select(ApiClient).where(ApiClient.client_id == actor, ApiClient.enabled.is_(True))
        )
        if client is None:
            raise ForbiddenError("导出任务的调用方授权已失效")
        principal = Principal(
            actor_type="client",
            actor_id=actor,
            role="viewer",
            scopes=tuple(client.scopes.split()),
        )
    else:
        raise ForbiddenError("导出任务的调用方身份无效")
    return principal


def bind_export(session: Session, record: ExportJobRecord) -> None:
    principal = job_principal(session, record)
    bind(session, principal)
    authorize_export(session, principal, record)
    session.info["cube_resource_action"] = "export"
