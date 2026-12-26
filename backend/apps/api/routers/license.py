from fastapi import APIRouter

from apps.api.deps import PrincipalDep, SessionDep
from contracts.license import LicenseStatus
from core import edition

router = APIRouter(prefix="/license", tags=["system"])


@router.get("", response_model=LicenseStatus, summary="当前版本与授权状态")
def get_license(session: SessionDep, principal: PrincipalDep) -> LicenseStatus:

    status = edition.status(session)
    if principal.is_admin:
        return status
    return LicenseStatus(edition=status.edition, state=status.state, features=status.features)
