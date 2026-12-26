from __future__ import annotations

from fastapi import Request
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, TenantSessionDep
from apps.api.routers.dataset_guards import require_builder_resource, require_hidden
from contracts.authorization import ResourceAction
from contracts.errors import AppError, ErrorCode, not_found
from db.models import SemanticModel
from modules.governance.authorization import is_signup
from modules.governance.spaces import require_space, require_user
from modules.governance.tokens import Principal


def check_model_space_access(session: Session, principal: Principal, space_id: str | None) -> None:

    if not space_id:
        return
    try:
        require_space(session, principal, space_id)
    except AppError:
        raise not_found(ErrorCode.INVALID_CONFIG, "语义模型不存在或不可访问") from None


def guard_model(request: Request, session: TenantSessionDep, principal: PrincipalDep) -> None:

    require_user(principal)
    model_id = request.path_params.get("model_id")
    if not model_id:
        return
    row = session.get(SemanticModel, model_id)
    if row is None:
        hidden = (ErrorCode.INVALID_CONFIG, "语义模型不存在或不可访问")
        require_hidden(session, principal, "model", SemanticModel, model_id, hidden)

        raise not_found(*hidden)
    if row.space_id is None and is_signup(session, principal):
        raise not_found(ErrorCode.INVALID_CONFIG, "语义模型不存在或不可访问")
    check_model_space_access(session, principal, row.space_id)

    action: ResourceAction = "view" if request.method == "GET" else "edit"
    require_builder_resource(
        session, principal, "model", model_id, action, write=request.method != "GET"
    )
