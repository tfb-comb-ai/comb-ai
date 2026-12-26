from __future__ import annotations

from fastapi import APIRouter, Query, Request, Response

from apps.api.deps import PrincipalDep, SessionDep
from contracts.ai_clients import AiClientPackageKind, AiClientsInfo
from modules.governance import agent_skills, ai_clients, mcp_oauth

router = APIRouter(prefix="/integrations/ai-clients", tags=["ai-clients"])


def _request_origin(request: Request) -> str:

    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
    host = request.headers.get("x-forwarded-host", "").split(",")[0].strip()
    scheme = proto or request.url.scheme
    netloc = host or request.headers.get("host") or request.url.netloc
    return f"{scheme}://{netloc}"


@router.get("", response_model=AiClientsInfo)
def info(request: Request, session: SessionDep, _principal: PrincipalDep) -> AiClientsInfo:
    base, configured = ai_clients.resolve_base(_request_origin(request))
    return ai_clients.info(base, configured=configured, oauth_enabled=mcp_oauth.enabled(session))


@router.get("/package", response_class=Response)
def package(
    request: Request,
    _principal: PrincipalDep,
    client: AiClientPackageKind = Query(...),
) -> Response:
    base, _configured = ai_clients.resolve_base(_request_origin(request))
    name, data = ai_clients.package(client, base)
    return Response(
        data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{name}"'},
    )


@router.get("/logo.png", response_class=Response)
def logo() -> Response:
    return Response(
        agent_skills.LOGO.read_bytes(),
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=86400"},
    )
