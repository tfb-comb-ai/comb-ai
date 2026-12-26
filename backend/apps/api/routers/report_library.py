from fastapi import APIRouter, Depends, Query

from apps.api.deps import PrincipalDep, TenantSessionDep
from apps.api.routers.recycle import DeleteDep
from contracts.errors import InvalidRequestError
from contracts.report_library import (
    LibraryAction,
    LibraryCreate,
    LibraryItem,
    LibraryMove,
    LibraryNameCheck,
    LibraryNameResult,
    LibraryPage,
    ReportCopySource,
    ReportDerive,
    ReportDocument,
    ReportFile,
    ReportGrant,
    ReportShare,
    ReportVersion,
    ReportVersionDetail,
    SharedReport,
)
from modules.governance import report_library as service
from modules.governance import report_sharing as sharing

router = APIRouter(prefix="/spaces/{space_id}/files", tags=["report-library"])


def library_managed(
    space_id: str, file_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.require_library_managed(session, principal, space_id, file_id)


def library_managed_unless_trashed(
    space_id: str, file_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    service.require_library_managed(session, principal, space_id, file_id, trashed_ok=True)


MANAGED = [Depends(library_managed)]

MANAGED_UNLESS_TRASHED = [Depends(library_managed_unless_trashed)]


@router.get("", response_model=LibraryPage)
def list_files(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    parent_id: str | None = None,
    trash: bool = False,
    search: str = "",
    kind: str | None = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    recursive: bool = False,
) -> LibraryPage:
    return service.list_items(
        session,
        principal,
        space_id,
        parent_id=parent_id,
        trash=trash,
        search=search,
        kind=kind,
        offset=offset,
        limit=limit,
        recursive=recursive,
    )


@router.get("/folders", response_model=list[LibraryItem])
def folders(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> list[LibraryItem]:
    return service.folders(session, principal, space_id)


@router.post("", response_model=ReportFile, status_code=201)
def create(
    space_id: str, body: LibraryCreate, session: TenantSessionDep, principal: PrincipalDep
) -> ReportFile:
    if body.kind == "graphic":
        raise InvalidRequestError(service.GRAPHIC_RETIRED)
    if body.kind in service.CODE_KINDS:
        raise InvalidRequestError(service.CODE_MANAGED)
    return service.create(session, principal, space_id, body)


@router.post("/name-check", response_model=LibraryNameResult)
def name_check(
    space_id: str, body: LibraryNameCheck, session: TenantSessionDep, principal: PrincipalDep
) -> LibraryNameResult:
    return service.check_name(session, principal, space_id, body)


@router.get("/shared", response_model=list[SharedReport])
def shared(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> list[SharedReport]:
    return sharing.shared_with_space(session, principal, space_id)


@router.get("/shared/{file_id}", response_model=ReportFile)
def preview_shared(
    space_id: str, file_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> ReportFile:
    return sharing.preview(session, principal, space_id, file_id)


@router.post("/derive", response_model=ReportFile, status_code=201)
def derive(
    space_id: str, body: ReportDerive, session: TenantSessionDep, principal: PrincipalDep
) -> ReportFile:
    return sharing.derive(session, principal, space_id, body)


@router.post("/copy-source", response_model=ReportDocument)
def copy_source(
    space_id: str, body: ReportCopySource, session: TenantSessionDep, principal: PrincipalDep
) -> ReportDocument:
    return sharing.copy_source(session, principal, space_id, body)


@router.get("/{file_id}/shares", response_model=list[ReportGrant])
def grants(
    space_id: str, file_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[ReportGrant]:
    return sharing.grants(session, principal, space_id, file_id)


@router.post("/{file_id}/shares", response_model=list[ReportGrant])
def share(
    space_id: str,
    file_id: str,
    body: ReportShare,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> list[ReportGrant]:
    return sharing.share(session, principal, space_id, file_id, body)


@router.delete("/{file_id}/shares/{target_id}", status_code=204)
def unshare(
    space_id: str,
    file_id: str,
    target_id: str,
    body: LibraryAction,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> None:
    sharing.revoke(session, principal, space_id, file_id, target_id, body.expected_revision)


@router.get("/{file_id}", response_model=ReportFile)
def get_file(
    space_id: str,
    file_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    published: bool = False,
) -> ReportFile:
    return service.get_file(session, principal, space_id, file_id, published=published)


@router.patch("/{file_id}", response_model=ReportFile, dependencies=MANAGED)
def move(
    space_id: str,
    file_id: str,
    body: LibraryMove,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> ReportFile:
    return service.move(session, principal, space_id, file_id, body)


@router.get("/{file_id}/versions", response_model=list[ReportVersion])
def versions(
    space_id: str,
    file_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
) -> list[ReportVersion]:
    return service.versions(session, principal, space_id, file_id, offset=offset, limit=limit)


@router.get("/{file_id}/versions/{version}", response_model=ReportVersionDetail)
def version_detail(
    space_id: str, file_id: str, version: int, session: TenantSessionDep, principal: PrincipalDep
) -> ReportVersionDetail:
    return service.version_detail(session, principal, space_id, file_id, version)


@router.delete("/{file_id}", status_code=204, dependencies=MANAGED_UNLESS_TRASHED)
def trash(
    space_id: str,
    file_id: str,
    body: LibraryAction,
    session: TenantSessionDep,
    principal: PrincipalDep,
    options: DeleteDep,
) -> None:
    service.delete_file(
        session,
        principal,
        space_id,
        file_id,
        body.expected_revision,
        recycle=options.recycle,
        confirmation=options.confirmation,
    )


@router.post("/{file_id}/restore", response_model=ReportFile, dependencies=MANAGED)
def restore(
    space_id: str,
    file_id: str,
    body: LibraryMove,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> ReportFile:
    return service.restore_trash(session, principal, space_id, file_id, body)
