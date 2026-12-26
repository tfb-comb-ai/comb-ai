from fastapi import APIRouter, File, Request, Response, UploadFile

from apps.api.deps import AdminDep, SessionDep
from contracts.errors import ErrorCode, InvalidRequestError, NotFoundError
from contracts.system_branding import CUSTOM_LOGO_MAX_BYTES, SystemBrandingOut, SystemBrandingSave
from db.models import SystemBranding
from modules.governance import system_branding
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/system-branding", tags=["system"])


_IMAGE_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache",
}


@router.get("", response_model=SystemBrandingOut, summary="当前品牌标识（登录页也用，无需登录）")
def get_branding(session: SessionDep) -> SystemBrandingOut:
    return system_branding.to_out(session.get(SystemBranding, 1))


@router.get("/logo", summary="自定义标识图片（无需登录）", response_class=Response)
def get_custom_logo(request: Request, session: SessionDep) -> Response:
    logo = system_branding.custom_logo(session)
    if logo is None:
        raise NotFoundError("还没有上传自定义标识图片")
    etag = f'"{logo.version}"'
    headers = {**_IMAGE_HEADERS, "ETag": etag}

    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=logo.data, media_type=logo.content_type, headers=headers)


@router.put("", response_model=SystemBrandingOut, summary="选择标识（管理员）")
def put_branding(
    payload: SystemBrandingSave, session: SessionDep, admin: AdminDep
) -> SystemBrandingOut:
    row = system_branding.select_logo(session, payload.logo, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="system_branding.update",
        resource="global",
        detail={"logo": row.logo},
    )
    return system_branding.to_out(row)


@router.put(
    "/custom-logo", response_model=SystemBrandingOut, summary="上传自定义标识图片（管理员）"
)
def put_custom_logo(
    session: SessionDep,
    admin: AdminDep,
    file: UploadFile = File(...),  # noqa: B008
) -> SystemBrandingOut:

    data = file.file.read(CUSTOM_LOGO_MAX_BYTES + 1)
    if not data:
        raise InvalidRequestError("没有收到图片内容", code=ErrorCode.INVALID_CONFIG)
    row, kind = system_branding.set_custom_logo(session, data, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="system_branding.custom_logo.upload",
        resource="global",
        detail={"version": row.custom_version, "content_type": kind, "bytes": len(data)},
    )
    return system_branding.to_out(row)


@router.delete(
    "/custom-logo", response_model=SystemBrandingOut, summary="移除自定义标识图片（管理员）"
)
def delete_custom_logo(session: SessionDep, admin: AdminDep) -> SystemBrandingOut:
    row = system_branding.clear_custom_logo(session, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="system_branding.custom_logo.delete",
        resource="global",
        detail={"logo": row.logo},
    )
    return system_branding.to_out(row)
