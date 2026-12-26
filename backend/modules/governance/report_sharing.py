from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import ForbiddenError, InvalidRequestError, NotFoundError
from contracts.report_library import (
    ReportCopySource,
    ReportDerive,
    ReportDocument,
    ReportFile,
    ReportGrant,
    ReportShare,
    SharedReport,
)
from db.report_models import LibraryEntry, ReportRevision, ReportShareGrant
from db.space_models import Space
from modules.governance import report_library as lib
from modules.governance import spaces
from modules.governance.authorization import require_resource, resource_access
from modules.governance.report_audience import audience_clause, audience_matches
from modules.governance.tokens import Principal


def _source(
    session: Session,
    principal: Principal,
    target: str,
    source_space: str,
    file_id: str,
    *,
    copy: bool = False,
) -> LibraryEntry:
    spaces.require_space(session, principal, target)
    origin = session.scalar(
        select(Space).where(Space.id == source_space, Space.tenant_id == principal.tenant_id)
    )
    grant = session.get(ReportShareGrant, (file_id, target))
    if (
        origin is None
        or grant is None
        or not audience_matches(grant.recipient_user_id, principal.actor_id)
    ):
        raise NotFoundError("共享已撤销或源文件不可访问")
    row = lib._entry(session, origin.id, file_id)
    if row.source_file_id or row.kind == "folder" or not row.published_version:
        raise NotFoundError("源报表尚未发布或不可访问")
    permissions = resource_access(session, principal, target, "report", row.id).allowed_actions
    if "view" not in permissions or (copy and "copy" not in permissions):
        raise ForbiddenError("没有共享报表的对应操作权限")
    if copy and not grant.allow_copy:
        raise ForbiddenError("共享方未允许另存副本")
    return row


def reference_localizations(session: Session, principal: Principal, row: LibraryEntry) -> dict:

    spaces.require_space(session, principal, row.space_id)
    labels = session.scalar(
        select(ReportRevision.document["localizations"])
        .join(
            LibraryEntry,
            (LibraryEntry.id == ReportRevision.file_id)
            & (LibraryEntry.published_version == ReportRevision.version),
        )
        .join(Space, LibraryEntry.space_id == Space.id)
        .join(ReportShareGrant, ReportShareGrant.file_id == LibraryEntry.id)
        .where(
            LibraryEntry.id == row.source_file_id,
            LibraryEntry.deleted_at.is_(None),
            LibraryEntry.source_file_id.is_(None),
            LibraryEntry.kind != "folder",
            Space.tenant_id == principal.tenant_id,
            ReportShareGrant.target_space_id == row.space_id,
            audience_clause(principal.actor_id),
        )
    )
    return labels or {}


def resolve_reference(session: Session, principal: Principal, row: LibraryEntry) -> ReportFile:
    require_resource(session, principal, "report", row.id, "view")
    source = session.get(LibraryEntry, row.source_file_id)
    if source is None:
        raise NotFoundError("源报表已删除；可删除此引用入口")
    source = _source(session, principal, row.space_id, source.space_id, source.id)
    version = session.get(ReportRevision, (source.id, source.published_version))
    if version is None:
        raise NotFoundError("源发布版不可访问")
    result = lib.metadata_file(session, principal, row)
    return result.model_copy(
        update={
            "document": ReportDocument.model_validate(version.document),
            "localizations": ReportDocument.model_validate(version.document).localizations,
            "published_version": source.published_version,
        }
    )


def shared_with_space(session: Session, principal: Principal, space_id: str) -> list[SharedReport]:
    spaces.require_space(session, principal, space_id)
    rows = session.execute(
        select(LibraryEntry, Space, ReportShareGrant, ReportRevision.document["localizations"])
        .join(
            ReportRevision,
            (ReportRevision.file_id == LibraryEntry.id)
            & (ReportRevision.version == LibraryEntry.published_version),
        )
        .join(Space, LibraryEntry.space_id == Space.id)
        .join(ReportShareGrant, ReportShareGrant.file_id == LibraryEntry.id)
        .where(
            ReportShareGrant.target_space_id == space_id,
            audience_clause(principal.actor_id),
            Space.tenant_id == principal.tenant_id,
            LibraryEntry.deleted_at.is_(None),
            LibraryEntry.source_file_id.is_(None),
            LibraryEntry.published_version.is_not(None),
        )
        .order_by(LibraryEntry.name, LibraryEntry.id)
    )

    return [
        SharedReport(
            file=lib.summary(
                row,
                {},
                document={"localizations": labels or {}},
            ),
            source_space_name=origin.name,
            source_owner_id=origin.owner_id,
            allow_copy=grant.allow_copy,
        )
        for row, origin, grant, labels in rows
    ]


def grants(
    session: Session, principal: Principal, space_id: str, file_id: str
) -> list[ReportGrant]:
    spaces.require_space(session, principal, space_id)
    require_resource(session, principal, "report", file_id, "share")
    row = lib._entry(session, space_id, file_id)
    lib._local_report(row)
    return [
        ReportGrant(
            target_space_id=target.id,
            target_space_name=target.name,
            target_owner_id=target.owner_id,
            recipient_user_id=grant.recipient_user_id,
            allow_copy=grant.allow_copy,
        )
        for grant, target in session.execute(
            select(ReportShareGrant, Space)
            .join(Space, ReportShareGrant.target_space_id == Space.id)
            .where(ReportShareGrant.file_id == file_id, Space.tenant_id == principal.tenant_id)
        )
    ]


def share(
    session: Session, principal: Principal, space_id: str, file_id: str, body: ReportShare
) -> list[ReportGrant]:
    spaces.require_space(session, principal, space_id, write=True)
    require_resource(session, principal, "report", file_id, "share", write=True)
    row = lib._entry(session, space_id, file_id)
    lib._local_report(row)
    lib._revision(row, body.expected_revision)
    if row.kind == "folder" or not row.published_version:
        raise InvalidRequestError("请先发布报表再共享")
    if bool(body.target_space_id) == bool(body.recipient_user_id):
        raise InvalidRequestError("请选择一个目标空间或接收用户")
    query = select(Space).where(Space.tenant_id == principal.tenant_id, Space.archived.is_(False))
    if body.recipient_user_id:
        query = query.where(Space.kind == "personal", Space.owner_id == body.recipient_user_id)
    else:
        query = query.where(Space.id == body.target_space_id)

        spaces.require_space(session, principal, body.target_space_id or "")
    target = session.scalar(query)
    if target is None or target.id == space_id:
        raise InvalidRequestError("接收用户或目标空间不可用；接收用户需先登录创建个人空间")
    grant = session.get(ReportShareGrant, (file_id, target.id))
    if grant is None:
        grant = ReportShareGrant(
            file_id=file_id, target_space_id=target.id, created_by=principal.actor_id
        )
        session.add(grant)
    grant.recipient_user_id = body.recipient_user_id
    grant.allow_copy = body.allow_copy
    lib._touch(row, principal)
    session.flush()
    lib._audit(session, principal, "share", row)
    return grants(session, principal, space_id, file_id)


def revoke(
    session: Session,
    principal: Principal,
    space_id: str,
    file_id: str,
    target_id: str,
    expected: int,
) -> None:
    spaces.require_space(session, principal, space_id, write=True)
    require_resource(session, principal, "report", file_id, "share", write=True)
    row = lib._entry(session, space_id, file_id)
    lib._revision(row, expected)
    grant = session.get(ReportShareGrant, (file_id, target_id))
    if grant:
        session.delete(grant)
        lib._touch(row, principal)
        session.flush()
        lib._audit(session, principal, "unshare", row)


def copy_source(
    session: Session, principal: Principal, space_id: str, body: ReportCopySource
) -> ReportDocument:

    spaces.require_space(session, principal, space_id)
    document: dict | None
    if body.source_space_id == space_id:
        source = lib._entry(session, space_id, body.source_file_id)
        require_resource(session, principal, "report", source.id, "copy")
        if source.source_file_id:
            original = session.get(LibraryEntry, source.source_file_id)
            if original is None:
                raise NotFoundError("源报表不可访问")
            source = _source(
                session, principal, space_id, original.space_id, original.id, copy=True
            )
            version = session.get(ReportRevision, (source.id, source.published_version))
            document = version.document if version else None
        else:
            saved = lib.get_file(session, principal, space_id, source.id).document
            document = saved.model_dump(mode="json") if saved else None
    else:
        source = _source(
            session, principal, space_id, body.source_space_id, body.source_file_id, copy=True
        )
        version = session.get(ReportRevision, (source.id, source.published_version))
        document = version.document if version else None
    if source.kind == "graphic":
        raise InvalidRequestError(lib.GRAPHIC_RETIRED)
    if source.kind != "perspective" or document is None:
        raise InvalidRequestError("只能复制有效的透视表")
    return ReportDocument.model_validate(document)


def derive(session: Session, principal: Principal, space_id: str, body: ReportDerive) -> ReportFile:

    space = spaces.require_space(session, principal, space_id)
    create_action = (
        "reports.edit"
        if "reports.edit" in spaces.permissions(session, principal, space)
        else "reports.create"
    )
    spaces.require_space(session, principal, space_id, create_action)
    source_space, source_id = body.source_space_id, body.source_file_id
    if source_space == space_id:
        candidate = lib._entry(session, space_id, source_id)
        require_resource(session, principal, "report", candidate.id, "view")
        original = (
            session.get(LibraryEntry, candidate.source_file_id)
            if candidate.source_file_id
            else None
        )
        if original is None:
            raise InvalidRequestError("当前空间的报表无需添加引用")
        source_space, source_id = original.space_id, original.id

    list(
        session.scalars(
            select(Space)
            .where(
                Space.id.in_({space_id, source_space}),
                Space.tenant_id == principal.tenant_id,
            )
            .order_by(Space.id)
            .with_for_update()
        )
    )
    spaces.require_space(session, principal, space_id, create_action, write=True)
    source = _source(session, principal, space_id, source_space, source_id)
    version = session.get(ReportRevision, (source.id, source.published_version))
    if source.kind == "graphic":
        raise InvalidRequestError(lib.GRAPHIC_RETIRED)
    if source.kind != "perspective" or version is None:
        raise InvalidRequestError("只能引用有效报表")
    lib._parent_access(session, principal, space_id, body.parent_id)
    name = lib._destination(session, space_id, body.parent_id, body.name, keep_both=body.keep_both)
    row = LibraryEntry(
        id=str(uuid4()),
        space_id=space_id,
        parent_id=body.parent_id,
        name=name,
        kind=source.kind,
        source_file_id=source.id,
        created_by=principal.actor_id,
        updated_by=principal.actor_id,
    )
    session.add(row)
    session.flush()
    lib._audit(session, principal, "reference", row)
    return lib.metadata_file(session, principal, row)


def preview(session: Session, principal: Principal, space_id: str, file_id: str) -> ReportFile:
    spaces.require_space(session, principal, space_id)
    original = session.get(LibraryEntry, file_id)
    if original is None:
        raise NotFoundError("共享报表不可访问")
    source = _source(session, principal, space_id, original.space_id, file_id)
    version = session.get(ReportRevision, (source.id, source.published_version))
    if version is None:
        raise NotFoundError("源发布版不可访问")
    return ReportFile(
        **lib.summary(source, {}, document=version.document)
        .model_copy(update={"source_file_id": source.id})
        .model_dump(),
        document=version.document,
    )
