from __future__ import annotations

from fastapi import APIRouter, Response

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.inbox import Inbox, InboxRead
from modules.codebase import inbox as service

router = APIRouter(prefix="/inbox", tags=["inbox"])


@router.get("", response_model=Inbox, summary="等我处理的事和我的通知（全部空间）")
def get_inbox(session: TenantSessionDep, principal: PrincipalDep, response: Response) -> Inbox:
    response.headers["Cache-Control"] = "private, no-store"
    return service.load(session, principal)


@router.post("/read", status_code=204, summary="把我的这些通知标成已读")
def mark_read(body: InboxRead, session: TenantSessionDep, principal: PrincipalDep) -> None:
    service.mark_read(session, principal, body.ids)
