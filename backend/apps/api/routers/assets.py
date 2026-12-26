from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from apps.api.deps import AdminDep, PrincipalDep, TenantSessionDep
from apps.api.routers.dataset_guards import can_view_builder_resource, guard_dataset
from contracts.asset import (
    AssetFolder,
    AssetStorageOverview,
    DatasetAsset,
    DatasetAssetPage,
    DatasetCollectionReference,
    FactoryMetadata,
)
from contracts.authorization import RESOURCE_ACTIONS, ResourceKind
from contracts.errors import ErrorCode, InvalidRequestError, not_found
from db.asset_models import AssetDirectory
from db.models import DataVersion, TableAsset
from modules.data_platform.collections import asset_references
from modules.data_platform.repository import dataset_spec
from modules.governance.audit import record as audit_record
from modules.governance.authorization import MODELS, has_resource
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal

router = APIRouter(tags=["assets"], dependencies=[Depends(guard_dataset)])


def can_view_reference(
    session: Session, principal: Principal, kind: ResourceKind, resource_id: str
) -> bool:
    row = session.get(MODELS[kind], resource_id)
    if row is None:
        return False
    if kind in {"table", "collection", "model"}:
        return can_view_builder_resource(session, principal, kind, resource_id, row.space_id)
    return has_resource(session, principal, kind, resource_id)


@router.get("/data-factory/metadata", response_model=list[FactoryMetadata])
def factory_metadata(session: TenantSessionDep, admin: PrincipalDep) -> list[FactoryMetadata]:
    from modules.governance.factory_catalog import metadata

    result = []
    for item in metadata(session, admin):
        kind = cast(ResourceKind, item.kind)
        if not can_view_reference(session, admin, kind, item.id):
            continue
        item.references = [
            reference
            for reference in item.references
            if reference.kind in RESOURCE_ACTIONS
            and can_view_reference(session, admin, cast(ResourceKind, reference.kind), reference.id)
        ]
        result.append(item)
    return result


def directories(session: Session, kind: str) -> list[dict[str, Any]]:
    rows = session.scalars(
        select(AssetDirectory)
        .where(
            AssetDirectory.tenant_id == session.info.get("tenant_id", "default"),
            AssetDirectory.kind == kind,
        )
        .order_by(AssetDirectory.id)
    )
    return [r.spec for r in rows]


@router.get("/asset-folders", response_model=list[AssetFolder])
def folders(session: TenantSessionDep, admin: AdminDep) -> list[dict[str, Any]]:
    return directories(session, "folder")


def put_directory(session: Session, kind: str, spec: AssetFolder, admin: Principal) -> AssetFolder:
    key = (admin.tenant_id, kind, spec.id)
    record = session.get(AssetDirectory, key)
    if record is None:
        record = AssetDirectory(tenant_id=admin.tenant_id, kind=kind, id=spec.id)
        session.add(record)
    record.spec = spec.model_dump(mode="json")
    audit_record(
        session, actor=admin, action=f"asset.{kind}.save", resource=spec.id, detail=record.spec
    )
    session.flush()
    return spec


@router.put("/asset-folders/{folder_id}", response_model=AssetFolder)
def save_folder(
    folder_id: str, spec: AssetFolder, session: TenantSessionDep, admin: AdminDep
) -> AssetFolder:
    if folder_id != spec.id:
        raise InvalidRequestError("分组编码无效")
    all_folders = {f["id"]: f for f in directories(session, "folder")}
    visited = {spec.id}
    parent = spec.parent_id
    while parent:
        if parent in visited or parent not in all_folders:
            raise InvalidRequestError("父分组不存在或形成循环")
        visited.add(parent)
        parent = all_folders[parent].get("parent_id")
    return put_directory(session, "folder", spec, admin)


@router.get("/dataset-assets", response_model=DatasetAssetPage)
def list_assets(
    session: TenantSessionDep,
    admin: PrincipalDep,
    search: str = "",
    folder_id: str | None = None,
    tag: str | None = None,
    created_by: str | None = None,
    owner_id: str | None = None,
    sort: Literal["updated_at", "created_at", "name", "data_updated_at"] = "updated_at",
    direction: Literal["asc", "desc"] = "desc",
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
) -> DatasetAssetPage:
    refreshed = (
        select(func.max(DataVersion.created_at))
        .where(DataVersion.source_id == TableAsset.id, DataVersion.status == "ready")
        .correlate(TableAsset)
        .scalar_subquery()
    )
    conditions: list[ColumnElement[bool]] = []
    reachable = reachable_ids(session, admin)
    conditions.append(TableAsset.space_id.is_(None) | TableAsset.space_id.in_(reachable))
    visible = [
        rid
        for rid, sid in session.execute(
            select(TableAsset.id, TableAsset.space_id).where(*conditions)
        )
        if can_view_builder_resource(session, admin, "table", rid, sid)
    ]
    conditions.append(TableAsset.id.in_(visible))
    if search:
        value = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        conditions.append(
            TableAsset.name.ilike(f"%{value}%", escape="\\")
            | TableAsset.id.ilike(f"%{value}%", escape="\\")
        )
    for key, filter_value in (
        ("folder_id", folder_id),
        ("created_by", created_by),
        ("owner_id", owner_id),
    ):
        if filter_value is not None:
            conditions.append(getattr(TableAsset, key) == filter_value)
    if tag:
        conditions.append(TableAsset.tags.contains([tag]))
    total = session.scalar(select(func.count()).select_from(TableAsset).where(*conditions)) or 0
    ordering = refreshed if sort == "data_updated_at" else getattr(TableAsset, sort)
    ordering = ordering.asc() if direction == "asc" else ordering.desc()
    rows = session.execute(
        select(TableAsset, refreshed)
        .where(*conditions)
        .order_by(ordering.nulls_last(), TableAsset.id)
        .offset(offset)
        .limit(limit)
    )
    return DatasetAssetPage(
        items=[
            DatasetAsset(
                dataset=dataset_spec(r),
                tenant_id=r.tenant_id,
                created_by=r.created_by,
                updated_by=r.updated_by,
                created_at=r.created_at,
                updated_at=r.updated_at,
                data_updated_at=updated,
                revision=r.revision,
            )
            for r, updated in rows
        ],
        total=total,
        offset=offset,
        limit=limit,
    )


@router.get("/dataset-assets/{dataset_id}", response_model=DatasetAsset)
def get_asset(dataset_id: str, session: TenantSessionDep, admin: PrincipalDep) -> DatasetAsset:
    record = session.get(TableAsset, dataset_id)
    if record is None:
        raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据集不存在")
    refreshed = session.scalar(
        select(func.max(DataVersion.created_at)).where(
            DataVersion.source_id == dataset_id, DataVersion.status == "ready"
        )
    )
    return DatasetAsset(
        dataset=dataset_spec(record),
        tenant_id=record.tenant_id,
        created_by=record.created_by,
        updated_by=record.updated_by,
        created_at=record.created_at,
        updated_at=record.updated_at,
        data_updated_at=refreshed,
        revision=record.revision,
    )


@router.get(
    "/dataset-assets/{dataset_id}/collection-references",
    response_model=list[DatasetCollectionReference],
)
def collection_references(
    dataset_id: str, session: TenantSessionDep, admin: PrincipalDep
) -> list[DatasetCollectionReference]:
    if session.get(TableAsset, dataset_id) is None:
        raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据表不存在或不可访问")
    return [
        reference
        for reference in asset_references(
            session, dataset_id, reachable=reachable_ids(session, admin)
        )
        if can_view_reference(session, admin, "collection", reference.collection_id)
    ]


@router.get("/dataset-assets/{dataset_id}/storage", response_model=AssetStorageOverview)
def asset_storage(
    dataset_id: str, session: TenantSessionDep, admin: PrincipalDep
) -> AssetStorageOverview:
    from modules.data_platform.asset_storage import overview

    result = overview(session, dataset_id, reachable=reachable_ids(session, admin))
    result.sources = [
        source
        for source in result.sources
        if source.kind != "collection"
        or (
            source.resource_id
            and can_view_reference(session, admin, "collection", source.resource_id)
        )
    ]
    result.updates = [
        update
        for update in result.updates
        if can_view_reference(session, admin, update.kind, update.resource_id)
    ]
    return result
