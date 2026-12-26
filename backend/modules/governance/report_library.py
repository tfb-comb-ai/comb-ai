from __future__ import annotations

import copy
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import uuid4

from sqlalchemy import delete, func, select, true
from sqlalchemy.orm import Session, defer

from contracts.authorization import ResourceAction, ResourceKind
from contracts.errors import ConflictError, InvalidRequestError, NotFoundError
from contracts.report_library import (
    CHART_TIME_GRAINS,
    ChartConfig,
    DashboardConfig,
    DatasetBinding,
    LibraryCreate,
    LibraryItem,
    LibraryMove,
    LibraryNameCheck,
    LibraryNameResult,
    LibraryPage,
    ReportDocument,
    ReportFile,
    ReportVersion,
    ReportVersionDetail,
    SemanticViewBinding,
)
from contracts.semantic_model import PublishedSemanticModel, PublishedSemanticView
from db.models import (
    CubeModelArtifact,
    DatasetCollection,
    SemanticModel,
    SemanticModelRelease,
    TableAsset,
    Workflow,
)
from db.report_models import LibraryEntry, ReportRevision
from db.space_models import Space
from modules.cube_gateway.metadata import published_members
from modules.data_platform import version_references, warehouse
from modules.governance import report_details, spaces
from modules.governance.audit import record
from modules.governance.authorization import (
    Evaluation,
    cleanup_resource_access,
    has_resource,
    require_resource,
)
from modules.governance.tokens import Principal

RETENTION = timedelta(days=30)


CODE_KINDS = frozenset({"chart", "dashboard", "dataapp", "graphic", "perspective"})
CODE_MANAGED = "报表由空间代码仓库管理，请在代码变更里修改并部署"
GRAPHIC_RETIRED = "可视化图表已下线，不支持新建、保存、移动或导入；已有报表仅支持只读查看或删除"


def require_library_managed(
    session: Session,
    principal: Principal,
    space_id: str,
    file_id: str,
    *,
    trashed_ok: bool = False,
) -> None:

    row = session.execute(
        select(LibraryEntry.kind, LibraryEntry.source_file_id, LibraryEntry.deleted_at).where(
            LibraryEntry.space_id == space_id, LibraryEntry.id == file_id
        )
    ).first()
    if row is None or row.kind not in CODE_KINDS or row.source_file_id:
        return
    if trashed_ok and row.deleted_at is not None:
        return
    spaces.require_space(session, principal, space_id)
    raise InvalidRequestError(CODE_MANAGED)


def _entries(
    session: Session, space_id: str, *, folders_only: bool = False
) -> dict[str, LibraryEntry]:
    query = (
        select(LibraryEntry)
        .options(defer(LibraryEntry.document))
        .where(LibraryEntry.space_id == space_id)
    )
    if folders_only:
        query = query.where(LibraryEntry.kind == "folder")
    return {r.id: r for r in session.scalars(query)}


def _entry(session: Session, space_id: str, file_id: str, *, trash: bool = False) -> LibraryEntry:
    row = session.scalar(
        select(LibraryEntry).where(LibraryEntry.space_id == space_id, LibraryEntry.id == file_id)
    )
    if row is None or (row.deleted_at is not None and not trash):
        raise NotFoundError("文件不存在或已移入回收站")
    return row


def _path(row: LibraryEntry, entries: dict[str, LibraryEntry]) -> str:
    names = [row.name]
    parent = row.parent_id
    seen = {row.id}
    while parent and parent in entries and parent not in seen:
        seen.add(parent)
        names.append(entries[parent].name)
        parent = entries[parent].parent_id
    return "/" + "/".join(reversed(names))


def summary(
    row: LibraryEntry,
    entries: dict[str, LibraryEntry],
    *,
    document: dict | None = None,
    extra: dict[str, Any] | None = None,
) -> LibraryItem:
    return LibraryItem(
        **(extra or {}),
        localizations=(document or {}).get("localizations") or {},
        source_file_id=row.source_file_id,
        id=row.id,
        space_id=row.space_id,
        parent_id=row.parent_id,
        name=row.name,
        kind=row.kind,
        path=_path(row, entries),
        revision=row.revision,
        latest_version=row.latest_version,
        published_version=row.published_version,
        created_by=row.created_by,
        updated_by=row.updated_by,
        created_at=row.created_at,
        updated_at=row.updated_at,
        deleted_at=row.deleted_at,
        expires_at=row.deleted_at + RETENTION if row.deleted_at else None,
        trash_root_id=row.trash_root_id,
    )


def _revision(row: LibraryEntry, expected: int) -> None:
    if row.revision != expected:
        raise ConflictError("文件已被其他窗口更新；请重新打开后再编辑，当前改动未覆盖服务器")


def _authorize(
    session: Session,
    principal: Principal,
    row: LibraryEntry,
    action: ResourceAction = "view",
    *,
    write: bool = False,
    trash: bool = False,
) -> None:
    require_resource(
        session,
        principal,
        "folder" if row.kind == "folder" else "report",
        row.id,
        action,
        write=write,
        include_recycled=trash,
    )


def _parent_access(
    session: Session, principal: Principal, space_id: str, parent_id: str | None
) -> None:
    if parent_id:
        _authorize(session, principal, _entry(session, space_id, parent_id), "edit", write=True)


def _edit_action(row: LibraryEntry) -> str:
    return "folders.manage" if row.kind == "folder" else "reports.edit"


def _touch(row: LibraryEntry, principal: Principal) -> None:
    row.revision += 1
    row.updated_by = principal.actor_id
    row.updated_at = datetime.now(timezone.utc)


def _audit(session: Session, principal: Principal, action: str, row: LibraryEntry) -> None:
    record(
        session,
        actor=principal,
        action="library." + action,
        resource=row.id,
        detail={"space_id": row.space_id, "revision": row.revision},
    )


def _destination(
    session: Session,
    space_id: str,
    parent_id: str | None,
    name: str,
    file_id: str | None = None,
    *,
    keep_both: bool = False,
    environment_id: str | None = None,
) -> str:

    parent = parent_id
    seen = {file_id}
    depth = 0
    while parent:
        if parent in seen or depth >= 32:
            raise InvalidRequestError("目录不能形成循环或超过 32 层")
        seen.add(parent)
        node = _entry(session, space_id, parent)
        if node.kind != "folder":
            raise InvalidRequestError("目标路径必须是文件夹")
        parent = node.parent_id
        depth += 1
    names = set(
        session.scalars(
            select(LibraryEntry.name).where(
                LibraryEntry.space_id == space_id,
                LibraryEntry.parent_id == parent_id,
                LibraryEntry.deleted_at.is_(None),
                LibraryEntry.id != file_id if file_id else true(),
                LibraryEntry.environment_id.is_(None)
                if environment_id is None
                else LibraryEntry.environment_id == environment_id,
            )
        )
    )
    if name not in names:
        return name
    suffix = 2
    while True:
        ending = f" ({suffix})"
        suggested = name[: 200 - len(ending)] + ending
        if suggested not in names:
            break
        suffix += 1
    if not keep_both:
        raise ConflictError(f"此目录已有“{name}”，可保留两份使用“{suggested}”，或选择其他目录")
    return suggested


def check_name(
    session: Session, principal: Principal, space_id: str, body: LibraryNameCheck
) -> LibraryNameResult:
    spaces.require_space(session, principal, space_id)
    if body.parent_id:
        _authorize(session, principal, _entry(session, space_id, body.parent_id))
    suggested = _destination(
        session, space_id, body.parent_id, body.name, body.exclude_id, keep_both=True
    )
    return LibraryNameResult(conflict=suggested != body.name, suggested_name=suggested)


def _local_report(row: LibraryEntry) -> None:
    if row.source_file_id:
        raise InvalidRequestError("引用只能查看源发布版；请另存为副本后编辑")


def _visible_folders(
    session: Session, principal: Principal, space_id: str
) -> dict[str, LibraryEntry]:
    evaluation = Evaluation.load(
        session, principal, spaces.require_space(session, principal, space_id)
    )
    return {
        rid: row
        for rid, row in evaluation.folders.items()
        if any(
            d.action == "view" and d.allowed
            for d in evaluation.explain("folder", row, mask_sources=False)
        )
    }


def _people(session: Session, principal: Principal, row: LibraryEntry) -> dict[str, str | None]:

    names = report_details.people(session, principal.tenant_id, {row.created_by, row.updated_by})
    return {
        "created_by_name": names.get(row.created_by),
        "updated_by_name": names.get(row.updated_by),
    }


def metadata_file(session: Session, principal: Principal, row: LibraryEntry) -> ReportFile:
    return ReportFile(
        **summary(
            row,
            _visible_folders(session, principal, row.space_id),
            document=row.document,
            extra=_people(session, principal, row),
        ).model_dump(),
        document=None,
    )


def _document(
    session: Session, principal: Principal, row: LibraryEntry, document: ReportDocument
) -> dict:

    if document.kind != row.kind:
        raise InvalidRequestError("报表文档的绘制方式与文件类型不一致")
    binding = document.binding
    snapshots: list[tuple[str, str]]
    if document.kind == "dataapp":
        saved, snapshots = document.model_dump(mode="json"), []
    elif document.kind == "dashboard":
        saved, snapshots = _dashboard_document(session, principal, row, document)
    elif isinstance(binding, DatasetBinding):
        saved, snapshots = _dataset_document(session, principal, document, binding)
    else:
        assert binding is not None
        saved, snapshots = _cube_document(session, principal, document, binding)
    if len(json.dumps(saved, ensure_ascii=False).encode()) > 2_000_000:
        raise InvalidRequestError("报表配置不能超过 2 MB")

    version_references.acquire(session, snapshots, kind="report", owner_id=row.id)
    return saved


def _dashboard_document(
    session: Session, principal: Principal, row: LibraryEntry, document: ReportDocument
) -> tuple[dict, list[tuple[str, str]]]:

    config = DashboardConfig.model_validate(document.config)
    charts: dict[str, Any] = {}
    snapshots: list[tuple[str, str]] = []
    views: dict[str, set[str]] = {}
    for key, chart in config.charts.items():
        saved_chart, chart_snapshots = _cube_document(
            session,
            principal,
            ReportDocument(kind="chart", binding=chart.binding, config=chart.config),
            chart.binding,
        )

        bound = saved_chart["binding"]["model"]
        view = saved_chart["binding"]["view_name"]
        fields = _view_fields(
            [PublishedSemanticView.model_validate(m) for m in bound.get("members") or []], view
        )
        current = _current_members(
            session, session.get(SemanticModel, bound["id"]), str(bound["release_id"])
        )
        if current is not None:
            fields &= _view_fields(current, view)
        views[view] = views[view] | fields if view in views else fields
        saved_chart["binding"]["model"]["members"] = []
        charts[key] = {"binding": saved_chart["binding"], "config": saved_chart["config"]}
        snapshots.extend(chart_snapshots)
    for tile in config.tiles:
        if tile.get("type") == "loom":
            raise InvalidRequestError("Loom 视频图块会嵌入外部网站，本系统不支持")
        if tile.get("type") != "saved_chart":
            continue
        props = tile.get("properties") or {}
        ref = str(props.get("savedChartUuid") or "")

        name = props.get("title") or props.get("chartName")
        which = f"图块「{name}」" if name else f"图块（{ref}）"
        if ref.startswith("~"):
            if ref[1:] not in charts:
                raise InvalidRequestError(f"{which}引用的内嵌图表不存在")
            continue
        target = session.get(LibraryEntry, ref) if ref else None
        if target is None or target.space_id != row.space_id or target.deleted_at is not None:
            raise InvalidRequestError(
                f"{which}引用的图表不存在或不在本空间（可能已删除），请移除这个图块后再保存"
            )
        _authorize(session, principal, target, "use")
        if target.kind != "chart":
            raise InvalidRequestError(f"图块引用的文件不是图表：{target.name}")
    _dashboard_filters(config, views)
    saved = document.model_dump(mode="json")
    saved["config"] = {**saved["config"], "charts": charts}
    return saved, snapshots


def _dashboard_filters(config: DashboardConfig, views: dict[str, set[str]]) -> None:

    for group in ("dimensions", "metrics"):
        for rule in config.filters.get(group) or []:
            target = rule.get("target") if isinstance(rule, dict) else None
            if not isinstance(target, dict):
                continue
            field, table = target.get("fieldId"), target.get("tableName")
            if (
                isinstance(table, str)
                and table in views
                and isinstance(field, str)
                and field not in views[table]
            ):
                raise InvalidRequestError(f"看板筛选用的字段「{field}」在视图「{table}」里找不到")


def _dataset_document(
    session: Session, principal: Principal, document: ReportDocument, binding: DatasetBinding
) -> tuple[dict, list[tuple[str, str]]]:

    asset = session.get(TableAsset, binding.dataset_id)
    if asset is None or asset.tenant_id != principal.tenant_id:
        raise InvalidRequestError("数据表不存在")
    if asset.space_id is not None and asset.space_id not in spaces.reachable_ids(
        session, principal
    ):
        raise InvalidRequestError("无权访问这张数据表")
    require_resource(session, principal, "table", binding.dataset_id, "use")
    snapshots = [(binding.dataset_id, binding.version)] if binding.version else []
    return document.model_dump(mode="json"), snapshots


def _view_fields(members: list[Any], view_name: str) -> set[str]:

    view = next((v for v in members if v.name == view_name), None)
    if view is None:
        return set()
    allowed = {f"{view.name}_{m.name}" for m in (*view.measures, *view.dimensions)}
    allowed |= {
        f"{view.name}_{d.name}_{grain}"
        for d in view.dimensions
        if d.type == "time"
        for grain in CHART_TIME_GRAINS
    }
    return allowed


def _current_members(session: Session, model: Any, release_id: str) -> list[Any] | None:

    if model is None or not model.published_release_id or model.published_release_id == release_id:
        return None
    release = session.scalar(
        select(SemanticModelRelease).where(SemanticModelRelease.id == model.published_release_id)
    )
    artifact = session.get(CubeModelArtifact, release.artifact_id) if release else None
    if release is None or artifact is None:
        return None
    views = [v["name"] for v in artifact.model.get("views", []) if v.get("public", True)]
    return published_members(release.cube_metadata, views, artifact.definition)


def _cube_document(
    session: Session, principal: Principal, document: ReportDocument, binding: SemanticViewBinding
) -> tuple[dict, list[tuple[str, str]]]:

    model = session.scalar(
        select(SemanticModel)
        .where(SemanticModel.id == binding.model.id, SemanticModel.tenant_id == principal.tenant_id)
        .with_for_update(read=True)
    )
    if (
        model is not None
        and model.space_id
        and model.space_id not in spaces.reachable_ids(session, principal)
    ):
        model = None
    if model is not None:
        require_resource(session, principal, "model", model.id, "use")
    release = session.get(SemanticModelRelease, (binding.model.id, binding.model.artifact_id))
    artifact = session.get(CubeModelArtifact, binding.model.artifact_id)
    if (
        model is None
        or release is None
        or artifact is None
        or release.id != binding.model.release_id
        or (release.semantic_revision != binding.model.semantic_revision)
    ):
        raise InvalidRequestError("模型发布版本不存在或不可访问")
    views = [v["name"] for v in artifact.model.get("views", []) if v.get("public", True)]
    members = published_members(release.cube_metadata, views, artifact.definition)

    current = _current_members(session, model, release.id)
    if binding.view_name not in {v.name for v in members} or (
        current is not None and binding.view_name not in {v.name for v in current}
    ):
        raise InvalidRequestError("所选视图不在模型的公开字段中")
    if document.kind == "chart" and document.config is not None:
        allowed = _view_fields(members, binding.view_name)
        if current is not None:
            allowed &= _view_fields(current, binding.view_name)
        query = ChartConfig.model_validate(document.config).metric_query
        unknown = query.field_ids() - allowed - query.custom_ids()
        if unknown:
            raise InvalidRequestError("字段不在所选视图中：" + "、".join(sorted(unknown)))
    saved = document.model_copy(
        update={
            "binding": binding.model_copy(
                update={
                    "model": PublishedSemanticModel(
                        id=model.id,
                        name=artifact.definition.get("name", binding.model.name),
                        description=artifact.definition.get("description", ""),
                        localizations=artifact.definition.get("localizations", {}),
                        release_id=release.id,
                        artifact_id=artifact.id,
                        semantic_revision=release.semantic_revision,
                        views=views,
                        members=members,
                        timezone=release.timezone or "UTC",
                    )
                }
            )
        }
    ).model_dump(mode="json")

    snapshots = warehouse.data_snapshots(artifact.definition.get("snapshots", {}))
    return saved, snapshots


def list_items(
    session: Session,
    principal: Principal,
    space_id: str,
    *,
    parent_id: str | None = None,
    trash: bool = False,
    search: str = "",
    kind: str | None = None,
    offset: int = 0,
    limit: int = 100,
    recursive: bool = False,
) -> LibraryPage:
    space = spaces.require_space(session, principal, space_id)
    evaluation = Evaluation.load(session, principal, space, include_recycled=trash)
    entries = {
        rid: node
        for rid, node in evaluation.folders.items()
        if any(
            d.action == "view" and d.allowed
            for d in evaluation.explain("folder", node, mask_sources=False)
        )
    }
    conditions = [LibraryEntry.space_id == space_id]
    if parent_id and not trash and not search:
        parent = _entry(session, space_id, parent_id)
        if parent.kind != "folder":
            raise InvalidRequestError("该路径不是文件夹")
    if trash:
        conditions.extend(
            [LibraryEntry.deleted_at.is_not(None), LibraryEntry.trash_root_id == LibraryEntry.id]
        )
    else:
        conditions.append(LibraryEntry.deleted_at.is_(None))

    root_listing = not search and not trash and not recursive and parent_id is None
    if not search and not trash and not recursive and parent_id is not None:
        conditions.append(LibraryEntry.parent_id == parent_id)
    if search:
        value = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        conditions.append(LibraryEntry.name.ilike(f"%{value}%", escape="\\"))
    if kind:
        conditions.append(LibraryEntry.kind.in_(["folder", kind]))
    candidates = list(
        session.scalars(
            select(LibraryEntry)
            .options(defer(LibraryEntry.document))
            .where(*conditions)
            .order_by(
                (LibraryEntry.kind != "folder"), func.lower(LibraryEntry.name), LibraryEntry.id
            )
        )
    )
    visible = []
    permissions = {}
    for candidate in candidates:
        resource_kind: ResourceKind = "folder" if candidate.kind == "folder" else "report"
        allowed = {d.action for d in evaluation.explain(resource_kind, candidate) if d.allowed}
        permissions[candidate.id] = allowed
        if ("delete" if trash else "view") not in allowed:
            continue
        editable = bool(allowed.intersection({"edit", "publish"}))
        if (
            not trash
            and candidate.kind != "folder"
            and not candidate.source_file_id
            and not candidate.published_version
            and not editable
        ):
            continue

        if root_listing and candidate.parent_id in entries:
            continue
        visible.append(candidate)
    total = len(visible)
    rows = visible[offset : offset + limit]
    local_ids = [r.id for r in rows if r.kind != "folder" and not r.source_file_id]
    draft_ids = [rid for rid in local_ids if permissions[rid].intersection({"edit", "publish"})]
    details = report_details.listing_details(session, space_id, draft_ids, can_draft=True)
    details.update(
        report_details.listing_details(
            session, space_id, [rid for rid in local_ids if rid not in draft_ids], can_draft=False
        )
    )
    names = report_details.people(
        session,
        principal.tenant_id,
        {u for r in rows for u in (r.created_by, r.updated_by)},
    )
    return LibraryPage(
        items=[
            _visible_summary(session, principal, r, entries, details.get(r.id), names) for r in rows
        ],
        total=total,
        offset=offset,
        limit=limit,
    )


def _visible_summary(
    session: Session,
    principal: Principal,
    row: LibraryEntry,
    entries: dict[str, LibraryEntry],
    details: dict[str, Any] | None,
    names: dict[str, str],
) -> LibraryItem:
    people = {
        "created_by_name": names.get(row.created_by),
        "updated_by_name": names.get(row.updated_by),
    }
    if row.kind == "folder":
        return summary(row, entries, extra=people)
    if row.source_file_id:
        from modules.governance.report_sharing import reference_localizations

        return summary(
            row,
            entries,
            document={"localizations": reference_localizations(session, principal, row)},
            extra=people,
        )
    return summary(
        row,
        entries,
        document={"localizations": (details or {}).get("localizations")},
        extra={**people, **{k: v for k, v in (details or {}).items() if k != "localizations"}},
    )


def folders(session: Session, principal: Principal, space_id: str) -> list[LibraryItem]:
    spaces.require_space(session, principal, space_id)
    entries = _visible_folders(session, principal, space_id)
    rows = [
        r
        for r in entries.values()
        if r.kind == "folder"
        and r.deleted_at is None
        and has_resource(session, principal, "folder", r.id, "view")
    ]

    names = report_details.people(
        session, principal.tenant_id, {u for r in rows for u in (r.created_by, r.updated_by)}
    )
    return sorted(
        (
            summary(
                r,
                entries,
                extra={
                    "created_by_name": names.get(r.created_by),
                    "updated_by_name": names.get(r.updated_by),
                },
            )
            for r in rows
        ),
        key=lambda r: r.path,
    )


def get_file(
    session: Session, principal: Principal, space_id: str, file_id: str, *, published: bool = False
) -> ReportFile:
    spaces.require_space(session, principal, space_id)
    row = _entry(session, space_id, file_id)
    _authorize(session, principal, row)
    can_edit = has_resource(
        session, principal, "folder" if row.kind == "folder" else "report", row.id, "edit"
    ) or (row.kind != "folder" and has_resource(session, principal, "report", row.id, "publish"))
    if row.source_file_id:
        from modules.governance.report_sharing import resolve_reference

        return resolve_reference(session, principal, row)
    document = row.document
    if row.kind != "folder" and (published or not can_edit):
        if not row.published_version:
            raise NotFoundError("报表尚未发布")
        version = session.get(ReportRevision, (row.id, row.published_version))
        assert version
        document = version.document
    return ReportFile(
        **summary(
            row,
            _visible_folders(session, principal, space_id),
            document=document,
            extra=_people(session, principal, row),
        ).model_dump(),
        document=document,
    )


def create(
    session: Session,
    principal: Principal,
    space_id: str,
    body: LibraryCreate,
    *,
    identifier: str | None = None,
    environment_id: str | None = None,
) -> ReportFile:

    action = "folders.manage" if body.kind == "folder" else "reports.edit"
    space = spaces.require_space(session, principal, space_id, write=True)
    permissions = spaces.permissions(session, principal, space)
    create_action = "folders.create" if body.kind == "folder" else "reports.create"
    spaces.require_space(
        session, principal, space_id, action if action in permissions else create_action, write=True
    )
    _parent_access(session, principal, space_id, body.parent_id)
    name = _destination(
        session,
        space_id,
        body.parent_id,
        body.name,
        keep_both=body.keep_both,
        environment_id=environment_id,
    )
    row = LibraryEntry(
        id=identifier or str(uuid4()),
        space_id=space_id,
        parent_id=body.parent_id,
        name=name,
        kind=body.kind,
        environment_id=environment_id,
        created_by=principal.actor_id,
        updated_by=principal.actor_id,
    )
    if body.kind != "folder":
        if body.document is not None:
            row.document = _document(session, principal, row, body.document)
    elif body.document is not None:
        raise InvalidRequestError("文件夹不能保存报表配置")
    session.add(row)
    session.flush()
    _audit(session, principal, "create", row)
    return get_file(session, principal, space_id, row.id)


def move(
    session: Session, principal: Principal, space_id: str, file_id: str, body: LibraryMove
) -> ReportFile:
    spaces.require_space(session, principal, space_id, write=True)
    row = _entry(session, space_id, file_id)
    _authorize(session, principal, row, "edit", write=True)
    _parent_access(session, principal, space_id, body.parent_id)
    _revision(row, body.expected_revision)
    name = _destination(
        session, space_id, body.parent_id, body.name, row.id, keep_both=body.keep_both
    )
    row.parent_id, row.name = body.parent_id, name
    _touch(row, principal)
    session.flush()
    _audit(session, principal, "move", row)
    return (
        metadata_file(session, principal, row)
        if row.source_file_id
        else get_file(session, principal, space_id, file_id)
    )


def _checkpoint(
    session: Session,
    row: LibraryEntry,
    principal: Principal,
    note: str,
    reason: Literal["save", "publish", "restore"],
) -> None:
    if row.document is None or row.document.get("config") is None:
        raise InvalidRequestError("请先等待编辑器加载并保存有效配置")
    row.latest_version += 1
    session.add(
        ReportRevision(
            file_id=row.id,
            version=row.latest_version,
            document=copy.deepcopy(row.document),
            note=note,
            actor_id=principal.actor_id,
            reason=reason,
        )
    )


def versions(
    session: Session,
    principal: Principal,
    space_id: str,
    file_id: str,
    *,
    offset: int = 0,
    limit: int = 50,
) -> list[ReportVersion]:
    spaces.require_space(session, principal, space_id)
    _authorize(session, principal, _entry(session, space_id, file_id), "edit")
    _local_report(_entry(session, space_id, file_id))
    rows = session.scalars(
        select(ReportRevision)
        .options(defer(ReportRevision.document))
        .where(ReportRevision.file_id == file_id)
        .order_by(ReportRevision.version.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    names = report_details.people(session, principal.tenant_id, {r.actor_id for r in rows})
    return [
        ReportVersion(
            version=r.version,
            note=r.note,
            actor_id=r.actor_id,
            actor_name=names.get(r.actor_id),
            created_at=r.created_at,
            reason=r.reason,
        )
        for r in rows
    ]


def version_detail(
    session: Session, principal: Principal, space_id: str, file_id: str, version: int
) -> ReportVersionDetail:
    spaces.require_space(session, principal, space_id)
    _authorize(session, principal, _entry(session, space_id, file_id), "edit")
    _local_report(_entry(session, space_id, file_id))
    row = session.get(ReportRevision, (file_id, version))
    if row is None:
        raise NotFoundError("历史版本不存在")
    return ReportVersionDetail(
        version=row.version,
        note=row.note,
        actor_id=row.actor_id,
        actor_name=report_details.people(session, principal.tenant_id, {row.actor_id}).get(
            row.actor_id
        ),
        created_at=row.created_at,
        reason=row.reason,
        document=ReportDocument.model_validate(row.document),
    )


def trash(
    session: Session, principal: Principal, space_id: str, file_id: str, expected: int
) -> None:
    spaces.require_space(session, principal, space_id, write=True)
    row = _entry(session, space_id, file_id)
    _authorize(session, principal, row, "delete", write=True, trash=row.deleted_at is not None)
    _revision(row, expected)
    entries = _entries(session, space_id)
    selected = {row.id}
    while True:
        children = {r.id for r in entries.values() if r.parent_id in selected and not r.deleted_at}
        if children <= selected:
            break
        selected |= children

    if row.kind == "folder":
        for model, folder_column in [
            (TableAsset, TableAsset.folder_id),
            (DatasetCollection, DatasetCollection.draft["folder_id"].astext),
            (SemanticModel, SemanticModel.draft["folder_id"].astext),
            (Workflow, Workflow.folder_id),
        ]:
            if session.scalar(
                select(model)
                .where(folder_column.in_(selected))
                .limit(1)
                .execution_options(include_recycled=True)
            ):
                raise ConflictError("目录包含数据资源或工作流（包括回收项），请先移出或彻底删除")
    for identifier in selected:
        _authorize(session, principal, entries[identifier], "delete", write=True)
    now = datetime.now(timezone.utc)
    for identifier in selected:
        node = entries[identifier]
        node.deleted_at, node.trash_root_id = now, row.id
        _touch(node, principal)
    session.flush()
    _audit(session, principal, "trash", row)


def restore_trash(
    session: Session, principal: Principal, space_id: str, file_id: str, body: LibraryMove
) -> ReportFile:
    spaces.require_space(session, principal, space_id, write=True)
    row = _entry(session, space_id, file_id, trash=True)
    _authorize(session, principal, row, "delete", write=True, trash=row.deleted_at is not None)
    _revision(row, body.expected_revision)
    if row.deleted_at is None or row.trash_root_id != row.id:
        raise InvalidRequestError("请从回收站恢复整个删除项")
    if row.deleted_at + RETENTION <= datetime.now(timezone.utc):
        raise ConflictError("已超过 30 天保留期，不能恢复")
    _parent_access(session, principal, space_id, body.parent_id)
    name = _destination(
        session, space_id, body.parent_id, body.name, row.id, keep_both=body.keep_both
    )
    nodes = list(
        session.scalars(
            select(LibraryEntry).where(
                LibraryEntry.space_id == space_id, LibraryEntry.trash_root_id == row.id
            )
        )
    )
    for node in nodes:
        _authorize(session, principal, node, "delete", write=True, trash=True)
    row.parent_id, row.name = body.parent_id, name
    for node in nodes:
        node.deleted_at = None
        node.trash_root_id = None
        _touch(node, principal)
    session.flush()
    _audit(session, principal, "restore_trash", row)
    return (
        metadata_file(session, principal, row)
        if row.source_file_id
        else get_file(session, principal, space_id, file_id)
    )


def purge_expired(session: Session, *, now: datetime | None = None) -> int:

    deadline = (now or datetime.now(timezone.utc)) - RETENTION
    space_ids = list(
        session.scalars(
            select(LibraryEntry.space_id).where(LibraryEntry.deleted_at <= deadline).distinct()
        )
    )
    count = 0
    for sid in sorted(space_ids):
        space = session.scalar(select(Space).where(Space.id == sid).with_for_update())
        if space is None:
            continue
        expired = list(
            session.scalars(
                select(LibraryEntry).where(
                    LibraryEntry.space_id == sid, LibraryEntry.deleted_at <= deadline
                )
            )
        )
        ids = {r.id for r in expired}

        folders = {
            row.id: row
            for row in session.scalars(
                select(LibraryEntry)
                .options(defer(LibraryEntry.document))
                .where(LibraryEntry.space_id == sid, LibraryEntry.kind == "folder")
                .execution_options(include_recycled=True)
            )
        }
        referenced: set[str] = set()
        for model in (TableAsset, DatasetCollection, SemanticModel, Workflow):
            table = model.__table__
            folder_column = (
                table.c.folder_id if "folder_id" in table.c else table.c.draft["folder_id"].astext
            )
            referenced.update(
                value
                for value in session.scalars(
                    select(folder_column).where(folder_column.in_(folders))
                )
                if value is not None
            )
        protected: set[str] = set()
        for referenced_id in referenced.intersection(folders):
            parent_id: str | None = referenced_id
            seen: set[str] = set()
            while parent_id and parent_id in folders and parent_id not in seen:
                seen.add(parent_id)
                protected.add(parent_id)
                parent_id = folders[parent_id].parent_id
        expired = [row for row in expired if row.id not in protected]
        ids = {row.id for row in expired}

        for node in session.scalars(
            select(LibraryEntry).where(
                LibraryEntry.space_id == sid, LibraryEntry.parent_id.in_(ids)
            )
        ):
            node.parent_id = None
        session.flush()
        for row in expired:
            cleanup_resource_access(
                session,
                space.tenant_id,
                "folder" if row.kind == "folder" else "report",
                row.id,
            )
            version_references.release(session, kind="report", owner_id=row.id)
        if ids:
            session.execute(delete(LibraryEntry).where(LibraryEntry.id.in_(ids)))
        count += len(ids)
    return count


def delete_file(
    session: Session,
    principal: Principal,
    space_id: str,
    file_id: str,
    expected: int,
    *,
    recycle: bool = True,
    confirmation: str | None = None,
) -> None:
    if recycle:
        trash(session, principal, space_id, file_id, expected)
        return
    if confirmation != "确认删除":
        raise InvalidRequestError("彻底删除需要输入“确认删除”")
    spaces.require_space(session, principal, space_id, write=True)
    row = _entry(session, space_id, file_id, trash=True)
    _authorize(session, principal, row, "delete", write=True, trash=row.deleted_at is not None)
    _revision(row, expected)
    if row.deleted_at is None:
        trash(session, principal, space_id, file_id, expected)
    elif row.trash_root_id != row.id:
        raise InvalidRequestError("请从回收站删除整个删除项")
    nodes = list(
        session.scalars(
            select(LibraryEntry).where(
                LibraryEntry.space_id == space_id, LibraryEntry.trash_root_id == row.id
            )
        )
    )
    ids = {n.id for n in nodes}
    for node in nodes:
        _authorize(session, principal, node, "delete", write=True, trash=True)

    from modules.governance.recycle import including_recycled

    with including_recycled(session):
        for model, column in [
            (TableAsset, TableAsset.folder_id),
            (DatasetCollection, DatasetCollection.draft["folder_id"].astext),
            (SemanticModel, SemanticModel.draft["folder_id"].astext),
            (Workflow, Workflow.folder_id),
        ]:
            if session.scalar(select(model).where(column.in_(ids)).limit(1)):
                raise ConflictError(
                    "目录仍有数据资源或工作流（包括回收项），请先移出或彻底删除这些资源"
                )
    for child in session.scalars(
        select(LibraryEntry).where(
            LibraryEntry.space_id == space_id, LibraryEntry.parent_id.in_(ids)
        )
    ):
        child.parent_id = None
    session.flush()
    for node in nodes:
        cleanup_resource_access(
            session, principal.tenant_id, "folder" if node.kind == "folder" else "report", node.id
        )
        version_references.release(session, kind="report", owner_id=node.id)
    _audit(session, principal, "purge", row)
    session.execute(delete(LibraryEntry).where(LibraryEntry.id.in_(ids)))
