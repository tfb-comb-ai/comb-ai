from fastapi import APIRouter

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.codes import NewCodes, NewCodesRequest
from modules.codebase import new_codes

router = APIRouter(prefix="/codes", tags=["codes"])


@router.post("", response_model=NewCodes)
def allocate(body: NewCodesRequest, session: TenantSessionDep, principal: PrincipalDep) -> NewCodes:
    return new_codes.allocate(session, principal, body)
