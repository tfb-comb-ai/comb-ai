from fastapi import APIRouter

from apps.api.deps import AdminDep
from contracts.system_version import SystemVersionOut
from core.settings import get_settings

router = APIRouter(prefix="/system-version", tags=["system"])


@router.get("", response_model=SystemVersionOut, summary="平台当前在跑的版本")
def get_version(admin: AdminDep) -> SystemVersionOut:
    settings = get_settings()
    return SystemVersionOut(
        revision=settings.revision, version=settings.release_version, built_at=settings.built_at
    )
