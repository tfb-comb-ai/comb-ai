from typing import Annotated

from fastapi import APIRouter, Depends

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.recycle import DeleteOptions, RecycledItem
from modules.governance import recycle

DeleteDep = Annotated[DeleteOptions, Depends()]
router = APIRouter(prefix="/recycle", tags=["recycle"])


@router.get("", response_model=list[RecycledItem])
def listing(session: TenantSessionDep, principal: PrincipalDep) -> list[RecycledItem]:
    return recycle.listing(session, principal)


@router.post("/{entry_id}/restore", status_code=204)
def restore(entry_id: str, session: TenantSessionDep, principal: PrincipalDep) -> None:
    recycle.restore(session, principal, entry_id)


@router.delete("/{entry_id}", status_code=204)
def purge(
    entry_id: str, session: TenantSessionDep, principal: PrincipalDep, options: DeleteDep
) -> None:
    recycle.purge(session, principal, entry_id, options)
