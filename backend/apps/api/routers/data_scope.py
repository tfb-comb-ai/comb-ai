from fastapi import APIRouter

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.errors import AppError
from contracts.row_policy import TABLE_SCOPE_OK, DataScopeOut, DataScopeRequest
from modules.governance import row_policy, spaces, table_access
from modules.governance.authorization import require_resource

router = APIRouter(prefix="/spaces/{space_id}", tags=["data-scope"])


@router.post("/data-scope", response_model=DataScopeOut)
def data_scope(
    space_id: str, body: DataScopeRequest, session: TenantSessionDep, principal: PrincipalDep
) -> DataScopeOut:
    """只回答调用者自己，不接受别的用户编号。空间读不了 → 404；某个模型没有“使用”权限、判定为空集
    或不可用 → 该模型是 `None`（当作和任何人都不相同），不报错——否则等于告诉调用者哪些模型存在。"""
    spaces.require_user(principal)
    spaces.require_space(session, principal, space_id)
    scopes: dict[str, str | None] = {}
    for model_id in dict.fromkeys(body.model_ids):
        try:
            require_resource(session, principal, "model", model_id, "use")
        except AppError:
            scopes[model_id] = None
            continue
        scopes[model_id] = row_policy.scope_fingerprint(
            session,
            tenant=principal.tenant_id,
            actor=principal.actor_id,
            actor_type=principal.actor_type,
            model_id=model_id,
        )

    tables = {
        table_id: TABLE_SCOPE_OK if table_access.can_use(session, principal, table_id) else None
        for table_id in dict.fromkeys(body.table_ids)
    }
    return DataScopeOut(scopes=scopes, tables=tables)
