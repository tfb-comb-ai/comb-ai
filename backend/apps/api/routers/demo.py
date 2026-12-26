from fastapi import APIRouter
from pydantic import BaseModel

from apps.api.deps import PrincipalDep, SessionDep
from core.settings import get_settings
from modules.demo import seeder

router = APIRouter(prefix="/demo", tags=["demo"])


class DemoStatus(BaseModel):
    enabled: bool
    ready: bool

    notes: list[str] = []


@router.get("/status", response_model=DemoStatus)
def status(session: SessionDep, principal: PrincipalDep) -> DemoStatus:
    enabled = get_settings().demo_mode
    notes = seeder.upgrade_notes(session) if enabled and principal.is_admin else []
    return DemoStatus(
        enabled=enabled, ready=enabled and seeder.is_done(lambda: session), notes=notes
    )
