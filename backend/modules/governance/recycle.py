from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

from sqlalchemy import delete, func, literal_column, select
from sqlalchemy.orm import Session

from contracts.authorization import ResourceKind
from contracts.errors import ConflictError, ForbiddenError, InvalidRequestError, NotFoundError
from contracts.recycle import DeleteOptions, RecycledItem
from db.asset_models import AssetDirectory
from db.models import (
    CapabilityProvider,
    CollectionReference,
    CubeModelArtifact,
    DataConnection,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    SemanticModelRelease,
    TableAsset,
    Workflow,
    WorkflowRun,
)
from db.recycle_models import RecycleEntry, RecycleFilePurge
from db.report_models import LibraryEntry
from db.variable_models import Variable, VariableGroup
from modules.data_platform import collections, repository, version_references
from modules.governance import spaces
from modules.governance.audit import record
from modules.governance.authorization import cleanup_resource_access, has_resource, require_resource
from modules.governance.tokens import Principal

MODELS: dict[str, Any] = {
    "version": DataVersion,
    "table": TableAsset,
    "collection": DatasetCollection,
    "model": SemanticModel,
    "workflow": Workflow,
    "connection": DataConnection,
    "capability": CapabilityProvider,
    "variable": Variable,
    "variable_group": VariableGroup,
}
RETENTION = timedelta(days=30)


@contextmanager
def including_recycled(session: Session) -> Iterator[None]:
    previous = session.info.get("include_recycled", False)
    session.info["include_recycled"] = True
    try:
        yield
    finally:
        session.info["include_recycled"] = previous


def _row(session: Session, kind: str, identifier: str, *, lock: bool = True) -> Any:
    if kind not in MODELS:
        raise InvalidRequestError("不支持的资产类型")
    model = MODELS[kind]
    conditions = [model.id == identifier]
    query = select(model).where(*conditions).execution_options(populate_existing=True)
    row = session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise NotFoundError("资产不存在或已移入回收站")
    return row


def _access(session: Session, principal: Principal, row: Any) -> tuple[str | None, str | None]:
    if isinstance(row, DataVersion):
        asset = session.get(TableAsset, row.source_id)
        if asset is None or asset.deleted_at is not None:
            raise ConflictError("请先恢复所属数据表")
        if not principal.is_admin:
            raise ForbiddenError("数据版本操作需要平台管理员")
        return _access(session, principal, asset)
    tenant = getattr(row, "tenant_id", "default")
    sid, owner = getattr(row, "space_id", None), None
    if isinstance(row, (Variable, VariableGroup)):
        spaces.require_user(principal)
        group = row if isinstance(row, VariableGroup) else session.get(VariableGroup, row.group_id)
        if group is None or (group is not row and group.deleted_at is not None):
            raise NotFoundError("请先恢复所属变量组")
        tenant = group.tenant_id
        owner = group.owner_id if group.scope == "personal" else None
        if group.scope == "space":
            sid = group.owner_id
    if tenant != principal.tenant_id or (owner and owner != principal.actor_id):
        raise NotFoundError("资产不存在或不可访问")
    resource_kind = (
        "variable_group"
        if isinstance(row, (Variable, VariableGroup))
        else next(
            (
                k
                for k in ("table", "collection", "model", "workflow", "connection")
                if isinstance(row, MODELS[k])
            ),
            None,
        )
    )
    if resource_kind:
        rid = (
            (row.id if isinstance(row, VariableGroup) else row.group_id)
            if isinstance(row, (Variable, VariableGroup))
            else row.id
        )
        require_resource(
            session,
            principal,
            cast(ResourceKind, resource_kind),
            rid,
            "delete",
            write=True,
            include_recycled=row.deleted_at is not None,
        )
    elif not owner and not principal.is_admin:
        raise ForbiddenError("该操作需要管理员权限")
    if sid:
        spaces.require_space(session, principal, sid, write=True)
    return sid, owner


def _validate(session: Session, kind: str, row: Any) -> None:
    if kind == "version":
        version_references.lock_versions(session, [row.source_id])
        if row.is_current:
            raise ConflictError("当前版本不能删除，请先切换到其他版本")
        others = session.scalar(
            select(DataVersion.id)
            .where(
                DataVersion.source_id == row.source_id,
                DataVersion.id != row.id,
                DataVersion.status == "ready",
                DataVersion.deleted_at.is_(None),
            )
            .limit(1)
        )
        if row.status == "ready" and not others:
            raise ConflictError("唯一可用版本不能删除")
        version_references.release_orphans(session, row.source_id)
        now = datetime.now(timezone.utc)
        if row.version_id in version_references.protected(session, row.source_id, now=now):
            who = version_references.holders(
                session, row.source_id, now=now, version_id=row.version_id
            )
            raise ConflictError(f"版本仍被引用，不能删除：{'；'.join(who)}")
        if not version_references.writer_idle(session, row.source_id):
            raise ConflictError("数据表正在写入，请完成后再删除")
    if kind == "table":
        version_references.lock_versions(session, [row.id])
        if not version_references.writer_idle(session, row.id):
            raise ConflictError("数据表正在写入，请完成后再删除")

        version_references.release_orphans(session, row.id)
        now = datetime.now(timezone.utc)
        if version_references.protected(session, row.id, now=now):
            who = version_references.holders(session, row.id, now=now)
            raise ConflictError(f"数据表仍有版本被引用，不能删除：{'；'.join(who)}")
    if kind == "collection":
        assets = _assets(session, kind, row)
        version_references.lock_versions(session, [asset.id for asset in assets])
        savepoint = session.begin_nested()
        try:
            with including_recycled(session):
                collections.delete_collection(
                    session, row.id, ignore=version_references.RECYCLE_IGNORED
                )
                session.flush()
        finally:
            savepoint.rollback()
    if kind == "workflow" and session.scalar(
        select(WorkflowRun.id)
        .where(
            WorkflowRun.workflow_id == row.id,
            WorkflowRun.status.in_(["pending", "queued", "running"]),
        )
        .limit(1)
    ):
        raise ConflictError("工作流有未结束任务，请完成或停止任务后再删除")

    in_dashboard: Any = literal_column(
        "'$.config.charts.*.binding.model.id ? (@ == $id)'::jsonpath"
    )

    if kind == "model" and any(
        session.scalar(
            select(LibraryEntry.id).where(LibraryEntry.deleted_at.is_(None), condition).limit(1)
        )
        for condition in (
            LibraryEntry.document["binding"]["model"]["id"].astext == row.id,
            func.jsonb_path_exists(
                LibraryEntry.document, in_dashboard, func.jsonb_build_object("id", row.id)
            ),
        )
    ):
        raise ConflictError("语义模型仍被报表引用，请先处理这些报表")


def _assets(session: Session, kind: str, row: Any) -> list[TableAsset]:
    if kind == "table":
        return [row]
    if kind == "collection":
        return list(
            session.scalars(
                select(TableAsset).where(
                    TableAsset.owner_dataset_id == row.id, TableAsset.origin == "dataset_internal"
                )
            )
        )
    return []


def _deprecate_metrics(session: Session, row: SemanticModel, actor: str) -> None:

    from modules.metric_catalog import repository

    for metric in repository.by_model(session, row.tenant_id, row.id):
        if metric.status == "deprecated":
            continue
        metric.status = "deprecated"
        metric.replaced_by = None
        metric.featured = False
        metric.certified_by = metric.certified_at = metric.certified_fingerprint = None
        repository.record(session, metric, action="status", actor_id=actor, reason="模型已彻底删除")


def _forget_model_access(session: Session, row: SemanticModel, actor: str) -> None:

    from modules.cube_gateway.view_access import model_code
    from modules.governance import access_groups

    if row.environment_id is not None:
        return
    _deprecate_metrics(session, row, actor)
    code = model_code(row.id)
    others = session.scalars(
        select(SemanticModel.id).where(
            SemanticModel.space_id == row.space_id,
            SemanticModel.environment_id.is_(None),
            SemanticModel.id != row.id,
        )
    )
    if any(model_code(other) == code for other in others):
        return
    cleaned = access_groups.forget_model(session, row.tenant_id, row.space_id, code)
    if cleaned:
        record(
            session,
            actor=Principal(
                actor_type="user", actor_id=actor, role="viewer", tenant_id=row.tenant_id
            ),
            action="data_access_group.cleanup",
            resource=code,
            detail={"space_id": row.space_id, "model": row.id, **cleaned},
        )


def _hard_delete(session: Session, kind: str, row: Any, actor: str) -> None:
    assets = _assets(session, kind, row)
    if kind in {"table", "collection", "model", "workflow", "connection", "variable_group"}:
        cleanup_resource_access(
            session, getattr(row, "tenant_id", "default"), cast(ResourceKind, kind), row.id
        )
    for asset in assets:
        cleanup_resource_access(session, asset.tenant_id, "table", asset.id)
    paths = (
        [row.path]
        if kind == "version"
        else list(
            session.scalars(
                select(DataVersion.path).where(
                    DataVersion.source_id.in_([asset.id for asset in assets])
                )
            )
        )
    )
    if paths:
        session.add(RecycleFilePurge(id=str(uuid4()), paths=paths))
    if kind == "table":
        repository.delete_dataset(session, row.id)
    elif kind == "collection":
        collections.delete_collection(session, row.id)
    elif kind == "model":
        artifacts = list(
            session.scalars(
                select(SemanticModelRelease.artifact_id).where(
                    SemanticModelRelease.model_id == row.id
                )
            )
        )
        version_references.release(session, kind="publication", owner_id=row.id)
        row.published_release_id = None
        session.flush()
        session.execute(delete(SemanticModelRelease).where(SemanticModelRelease.model_id == row.id))
        shared = set(
            session.scalars(
                select(SemanticModelRelease.artifact_id).where(
                    SemanticModelRelease.artifact_id.in_(artifacts)
                )
            )
        )
        exclusive = set(artifacts) - shared

        for artifact_id in exclusive:
            version_references.release(session, kind="query", owner_id=artifact_id)
        session.execute(
            delete(CollectionReference).where(CollectionReference.owner_id.in_(exclusive))
        )
        session.execute(delete(CubeModelArtifact).where(CubeModelArtifact.id.in_(exclusive)))
        _forget_model_access(session, row, actor)
        session.delete(row)
    elif kind == "variable_group":
        for child in session.scalars(select(Variable).where(Variable.group_id == row.id)):
            session.execute(
                delete(RecycleEntry).where(
                    RecycleEntry.kind == "variable",
                    RecycleEntry.resource_id == child.id,
                    RecycleEntry.tenant_id == row.tenant_id,
                )
            )
        session.delete(row)
    else:
        session.delete(row)
    session.flush()


def remove(
    session: Session,
    principal: Principal,
    kind: str,
    identifier: str,
    options: DeleteOptions,
    *,
    reason: str = "",
) -> None:
    if (
        not options.recycle
        and not principal.is_admin
        and kind not in {"variable", "variable_group"}
    ):
        raise ForbiddenError("彻底删除需要平台管理员")
    if not options.recycle and options.confirmation != "确认删除":
        raise InvalidRequestError("彻底删除需要输入“确认删除”")

    candidate = _row(session, kind, identifier, lock=False)
    _access(session, principal, candidate)
    row = _row(session, kind, identifier)
    sid, owner = _access(session, principal, row)
    _discard(session, principal, kind, identifier, row, sid, owner, options)


def _discard(
    session: Session,
    principal: Principal,
    kind: str,
    identifier: str,
    row: Any,
    sid: str | None,
    owner: str | None,
    options: DeleteOptions,
) -> None:
    _validate(session, kind, row)
    if kind in ("table", "collection"):
        from modules.governance import row_policy

        blocked = row_policy.table_blockers(
            session, principal, {asset.id: None for asset in _assets(session, kind, row)}
        )
        if blocked:
            raise ConflictError(blocked)
    if options.recycle:
        now = datetime.now(timezone.utc)
        entry = RecycleEntry(
            id=str(uuid4()),
            tenant_id=principal.tenant_id,
            kind=kind,
            resource_id=identifier,
            name=(
                f"{row.source_id} / {row.version_id}"
                if kind == "version"
                else getattr(row, "name", None)
                or getattr(row, "label", None)
                or getattr(row, "draft", {}).get("name", identifier)
            ),
            space_id=sid,
            owner_id=owner,
            deleted_by=principal.actor_id,
            deleted_at=now,
            expires_at=now + RETENTION,
        )
        session.add(entry)
        assets = _assets(session, kind, row)
        snapshots = [
            (v.source_id, v.version_id)
            for v in session.scalars(
                select(DataVersion).where(
                    DataVersion.source_id.in_([a.id for a in assets]), DataVersion.status == "ready"
                )
            )
        ]
        if kind == "version" and row.status == "ready":
            snapshots.append((row.source_id, row.version_id))
        version_references.acquire(session, snapshots, kind="recycle", owner_id=entry.id)
        for version in session.scalars(
            select(DataVersion).where(DataVersion.source_id.in_([asset.id for asset in assets]))
        ):
            version.deleted_at = now
        for asset in assets:
            asset.deleted_at = now
        if kind == "variable_group":
            for child in session.scalars(select(Variable).where(Variable.group_id == row.id)):
                child.deleted_at = now
        row.deleted_at = now
    else:
        with including_recycled(session):
            _hard_delete(session, kind, row, principal.actor_id)
    record(
        session,
        actor=principal,
        action="asset.recycle" if options.recycle else "asset.purge",
        resource=identifier,
        detail={"kind": kind},
    )
    session.flush()


def retire(session: Session, principal: Principal, kind: str, identifier: str) -> None:

    row = _row(session, kind, identifier)
    recycle = kind in ("collection", "table", "workflow")
    options = DeleteOptions(recycle=recycle, confirmation=None if recycle else "确认删除")
    _discard(session, principal, kind, identifier, row, row.space_id, None, options)


def drop(session: Session, principal: Principal, kind: str, identifier: str) -> None:

    row = _row(session, kind, identifier)
    options = DeleteOptions(recycle=False, confirmation="确认删除")
    _discard(session, principal, kind, identifier, row, row.space_id, None, options)


def revive(session: Session, kind: str, identifier: str, tenant_id: str) -> None:

    entry = session.scalar(
        select(RecycleEntry)
        .where(
            RecycleEntry.tenant_id == tenant_id,
            RecycleEntry.kind == kind,
            RecycleEntry.resource_id == identifier,
        )
        .with_for_update()
    )
    if entry is None:
        return
    with including_recycled(session):
        _revive(session, entry, _row(session, kind, identifier))


def _revive(session: Session, entry: RecycleEntry, row: Any) -> None:
    restored_assets = _assets(session, entry.kind, row)
    for version in session.scalars(
        select(DataVersion).where(
            DataVersion.source_id.in_([asset.id for asset in restored_assets]),
            DataVersion.deleted_at == entry.deleted_at,
        )
    ):
        version.deleted_at = None
    for asset in restored_assets:
        asset.deleted_at = None
    if entry.kind == "variable_group":
        for child in session.scalars(
            select(Variable).where(
                Variable.group_id == row.id, Variable.deleted_at == entry.deleted_at
            )
        ):
            child.deleted_at = None
    row.deleted_at = None
    version_references.release(session, kind="recycle", owner_id=entry.id)
    session.delete(entry)
    session.flush()


def _can_entry(session: Session, principal: Principal, entry: RecycleEntry) -> bool:
    if entry.tenant_id != principal.tenant_id:
        return False
    if entry.owner_id and entry.owner_id != principal.actor_id:
        return False
    if entry.space_id and entry.space_id not in spaces.reachable_ids(session, principal):
        return False
    if entry.kind == "variable":
        with including_recycled(session):
            variable = session.get(Variable, entry.resource_id)
            return variable is not None and has_resource(
                session,
                principal,
                "variable_group",
                variable.group_id,
                "delete",
                include_recycled=True,
            )
    if entry.kind == "version":
        with including_recycled(session):
            version = session.get(DataVersion, entry.resource_id)
            return (
                version is not None
                and principal.is_admin
                and has_resource(
                    session, principal, "table", version.source_id, "delete", include_recycled=True
                )
            )
    if entry.kind in {"table", "collection", "model", "workflow", "connection", "variable_group"}:
        with including_recycled(session):
            return has_resource(
                session,
                principal,
                cast(ResourceKind, entry.kind),
                entry.resource_id,
                "delete",
                include_recycled=True,
            )
    return entry.owner_id == principal.actor_id or principal.is_admin


def listing(session: Session, principal: Principal) -> list[RecycledItem]:
    rows = session.scalars(
        select(RecycleEntry)
        .where(RecycleEntry.tenant_id == principal.tenant_id)
        .order_by(RecycleEntry.deleted_at.desc())
    )
    return [RecycledItem.model_validate(r) for r in rows if _can_entry(session, principal, r)]


def _entry(session: Session, principal: Principal, identifier: str) -> RecycleEntry:
    entry = session.scalar(
        select(RecycleEntry)
        .where(RecycleEntry.id == identifier, RecycleEntry.tenant_id == principal.tenant_id)
        .with_for_update()
    )
    if entry is None or not _can_entry(session, principal, entry):
        raise NotFoundError("回收项不存在或不可访问")
    return entry


def restore(session: Session, principal: Principal, identifier: str) -> None:
    entry = _entry(session, principal, identifier)
    if entry.kind == "collection":
        raise ConflictError(
            "数据集由空间代码仓库管理：把它加回仓库并部署，就会连同历史数据版本恢复"
        )
    if entry.kind in ("table", "workflow"):
        model = TableAsset if entry.kind == "table" else Workflow
        with including_recycled(session):
            managed = session.scalar(
                select(model.code_managed).where(model.id == entry.resource_id)
            )
        if managed:
            raise ConflictError(
                "这项由空间代码仓库管理：把它加回仓库并部署，就会恢复（数据版本、运行记录都还在）"
            )
    if entry.expires_at <= datetime.now(timezone.utc):
        raise ConflictError("已超过 30 天保留期，不能恢复")
    with including_recycled(session):
        candidate = _row(session, entry.kind, entry.resource_id, lock=False)
        _access(session, principal, candidate)
        row = _row(session, entry.kind, entry.resource_id)
        _access(session, principal, row)
        folder_id = getattr(row, "folder_id", None) or getattr(row, "draft", {}).get("folder_id")
        if folder_id:
            folder = session.get(LibraryEntry, folder_id)
            physical_folder = (
                folder is None
                and entry.kind in {"table", "collection", "model"}
                and session.get(AssetDirectory, (entry.tenant_id, "folder", folder_id)) is not None
            )
            if not physical_folder and (
                folder is None
                or folder.deleted_at
                or folder.kind != "folder"
                or folder.space_id != entry.space_id
            ):
                raise ConflictError("原目录已回收或不可用，请先恢复原目录再恢复资源")
        _revive(session, entry, row)
    record(
        session,
        actor=principal,
        action="asset.restore",
        resource=entry.resource_id,
        detail={"kind": entry.kind},
    )


def _purge(session: Session, entry: RecycleEntry) -> None:
    with including_recycled(session):
        try:
            row = _row(session, entry.kind, entry.resource_id)
        except NotFoundError:
            row = None
        version_references.release(session, kind="recycle", owner_id=entry.id)
        if row is not None:
            _validate(session, entry.kind, row)
            _hard_delete(session, entry.kind, row, entry.deleted_by)
        session.delete(entry)
        session.flush()


def purge(session: Session, principal: Principal, identifier: str, options: DeleteOptions) -> None:

    if options.confirmation != "确认删除":
        raise InvalidRequestError("彻底删除需要输入“确认删除”")
    entry = _entry(session, principal, identifier)
    if not principal.is_admin and not entry.owner_id:
        raise ForbiddenError("彻底删除需要平台管理员")
    with including_recycled(session):
        candidate = _row(session, entry.kind, entry.resource_id, lock=False)
        _access(session, principal, candidate)
    _purge(session, entry)
    record(
        session,
        actor=principal,
        action="asset.purge",
        resource=entry.resource_id,
        detail={"kind": entry.kind},
    )


def purge_expired(session: Session, now: datetime | None = None) -> int:
    count = 0
    ids = list(
        session.scalars(
            select(RecycleEntry.id).where(
                RecycleEntry.expires_at <= (now or datetime.now(timezone.utc)),
                RecycleEntry.tenant_id == session.info.get("tenant_id", "default"),
            )
        )
    )
    for identifier in ids:
        entry = session.scalar(
            select(RecycleEntry)
            .where(RecycleEntry.id == identifier)
            .with_for_update(skip_locked=True)
        )
        if entry is None:
            continue
        try:
            with session.begin_nested():
                _purge(session, entry)
            count += 1
        except (ConflictError, InvalidRequestError) as exc:
            entry.error = str(exc)[:1000]
    return count


def purge_files(session: Session, root: Path) -> int:

    from modules.data_platform.versioning import _remove_directory

    count = 0
    for task in session.scalars(select(RecycleFilePurge).with_for_update(skip_locked=True)):
        try:
            for path in task.paths:
                _remove_directory(root, path)
            session.delete(task)
            count += 1
        except (OSError, ConflictError) as exc:
            task.error = str(exc)[:1000]
    return count
