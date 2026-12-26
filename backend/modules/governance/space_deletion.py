from __future__ import annotations

from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement
from sqlalchemy.sql.selectable import FromClause, Select

from contracts.errors import ConflictError, ForbiddenError, InvalidRequestError
from contracts.space import SpaceDelete, SpaceDeletionBlocker, SpaceDeletionPreview
from db.models import (
    CollectionJob,
    CollectionUpload,
    CredentialGrant,
    DataConnection,
    DatasetCollection,
    ExportJobRecord,
    FlowCredential,
    LandingJob,
    Metric,
    SemanticModel,
    TableAsset,
    Workflow,
    WorkflowRun,
)
from db.recycle_models import RecycleEntry
from db.report_models import LibraryEntry, ReportShareGrant
from db.row_policy_models import RowPolicy
from db.space_connection_models import SpaceConnection, SpaceConnectionGrant
from db.space_models import Space
from db.variable_models import VariableGroup
from modules.governance.audit import record
from modules.governance.authorization import acts_as_owner
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal


def _count(session: Session, table: FromClause, *conditions: ColumnElement[bool]) -> int:

    return int(session.scalar(select(func.count()).select_from(table).where(*conditions)) or 0)


def _blockers(session: Session, space: Space) -> list[SpaceDeletionBlocker]:
    counts: dict[str, int] = {}
    for kind, model in (
        ("table", TableAsset),
        ("collection", DatasetCollection),
        ("model", SemanticModel),
        ("workflow", Workflow),
        ("connection", DataConnection),
        ("credential", FlowCredential),
        ("row_policy", RowPolicy),
        ("upload", CollectionUpload),
    ):
        table = model.__table__
        counts[kind] = _count(session, table, table.c.space_id == space.id)

    variables = VariableGroup.__table__
    counts["variable_group"] = _count(
        session,
        variables,
        variables.c.tenant_id == space.tenant_id,
        variables.c.scope == "space",
        variables.c.owner_id == space.id,
    )
    files = LibraryEntry.__table__
    counts["folder"] = _count(
        session, files, files.c.space_id == space.id, files.c.kind == "folder"
    )
    counts["report"] = _count(
        session, files, files.c.space_id == space.id, files.c.kind != "folder"
    )
    recycled = RecycleEntry.__table__
    counts["recycle"] = _count(
        session, recycled, recycled.c.tenant_id == space.tenant_id, recycled.c.space_id == space.id
    )

    counts["references"] = sum(
        _count(session, model.__table__, model.__table__.c[column] == space.id)
        for model, column in (
            (SpaceConnection, "space_id"),
            (SpaceConnectionGrant, "target_space_id"),
            (CredentialGrant, "space_id"),
            (ReportShareGrant, "target_space_id"),
        )
    )

    def owned_ids(table: FromClause) -> Select[tuple[Any]]:
        return select(table.c.id).where(table.c.space_id == space.id)

    workflow_runs = WorkflowRun.__table__
    collection_jobs = CollectionJob.__table__
    landing = LandingJob.__table__
    exports = ExportJobRecord.__table__

    counts["jobs"] = sum(
        (
            _count(
                session,
                workflow_runs,
                workflow_runs.c.workflow_id.in_(owned_ids(Workflow.__table__)),
                workflow_runs.c.status.in_(("queued", "running", "waiting")),
            ),
            _count(
                session,
                collection_jobs,
                collection_jobs.c.collection_id.in_(owned_ids(DatasetCollection.__table__)),
                collection_jobs.c.status.in_(("queued", "running")),
            ),
            _count(
                session,
                landing,
                landing.c.status.in_(("queued", "running")),
                or_(
                    landing.c.dataset_id.in_(owned_ids(TableAsset.__table__)),
                    (landing.c.request["_authorization"]["space_id"].astext == space.id)
                    & (landing.c.request["_authorization"]["tenant_id"].astext == space.tenant_id),
                ),
            ),
            _count(
                session,
                exports,
                exports.c.query["model_id"].astext.in_(owned_ids(SemanticModel.__table__)),
                exports.c.status.in_(("pending", "running")),
            ),
        )
    )
    order = (
        "table",
        "collection",
        "model",
        "workflow",
        "connection",
        "credential",
        "variable_group",
        "folder",
        "report",
        "row_policy",
        "upload",
        "recycle",
        "references",
        "jobs",
    )
    return [SpaceDeletionBlocker(kind=kind, count=counts[kind]) for kind in order if counts[kind]]


def _owned_team(
    session: Session, principal: Principal, space_id: str, *, lock: bool = False
) -> Space:

    space = require_space(session, principal, space_id, "space.manage", lock=lock)

    if not acts_as_owner(principal, space):
        raise ForbiddenError(
            "只有团队空间所有者可以永久删除空间", message_key="errors.spaceDeleteOwnerRequired"
        )
    if space.kind != "team":
        raise InvalidRequestError("个人空间不能删除", message_key="errors.spaceDeleteTeamOnly")
    return space


def deletion_preview(session: Session, principal: Principal, space_id: str) -> SpaceDeletionPreview:
    space = _owned_team(session, principal, space_id)
    blockers = _blockers(session, space)
    return SpaceDeletionPreview(
        space_id=space.id,
        name=space.name,
        revision=space.revision,
        archived=space.archived,
        can_delete=space.archived and not blockers,
        blockers=blockers,
    )


def delete_space(session: Session, principal: Principal, space_id: str, body: SpaceDelete) -> None:
    space = _owned_team(session, principal, space_id, lock=True)
    if space.revision != body.expected_revision:
        raise ConflictError(
            "空间已更新，请重新检查删除条件", message_key="errors.spaceDeleteChanged"
        )
    if space.name != body.confirmation_name:
        raise ConflictError(
            "确认名称与空间名称不一致", message_key="errors.spaceDeleteConfirmationName"
        )
    if not space.archived:
        raise ConflictError("请先归档团队空间再删除", message_key="errors.spaceDeleteArchiveFirst")
    blockers = _blockers(session, space)
    if blockers:
        raise ConflictError(
            "空间尚未清空，请先恢复空间并清理资源、引用及回收站",
            message_key="errors.spaceDeleteBlocked",
            params={"blockers": [item.model_dump() for item in blockers]},
        )
    record(
        session,
        actor=principal,
        action="space.delete",
        resource=space.id,
        detail={
            "name": space.name,
            "tenant_id": space.tenant_id,
            "owner_id": space.owner_id,
            "kind": space.kind,
            "revision": space.revision,
        },
    )

    session.execute(delete(Metric).where(Metric.space_id == space.id))

    session.delete(space)
    session.flush()
