from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Literal, cast

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, PrincipalDep
from apps.api.deps import TenantSessionDep as SessionDep
from apps.api.routers.dataset_guards import (
    can_view_builder_resource,
    guard_dataset,
)
from apps.api.routers.downloads import owner_of
from apps.api.routers.recycle import DeleteDep
from contracts.dataset import DatasetSpec
from contracts.download import DownloadItem
from contracts.errors import ConflictError, InvalidRequestError
from contracts.version import VersionRef
from core.settings import get_settings
from db.models import AppUser, DataVersion, LandingJob, TableAsset
from db.space_models import Space
from modules.data_platform import downloads, repository, versioning
from modules.data_platform.usage import DirectoryUsage, directory_usage
from modules.governance import recycle
from modules.governance.audit import record as audit_record
from modules.governance.download_jobs import require_table_export
from modules.governance.spaces import reachable_ids
from modules.governance.storage_quota import version_rows

router = APIRouter(prefix="/datasets", tags=["datasets"], dependencies=[Depends(guard_dataset)])


@router.get("", response_model=list[DatasetSpec], summary="列出数据集")
def list_datasets(
    session: SessionDep,
    admin: PrincipalDep,
    uploaded_only: bool = False,
    include_internal: bool = False,
) -> list[DatasetSpec]:
    """默认只列共享表资产；`include_internal` 把数据集生成的内部表也列出来（数据工厂用）。

    内部表不是单独登记的资源：能不能看它，跟它所属的数据集走。"""
    reachable = reachable_ids(session, admin)
    return [
        d
        for d in repository.list_datasets(
            session, uploaded_only=uploaded_only, include_internal=include_internal
        )
        if (not d.space_id or d.space_id in reachable)
        and (
            can_view_builder_resource(session, admin, "collection", d.owner_dataset_id, d.space_id)
            if d.origin == "dataset_internal" and d.owner_dataset_id
            else can_view_builder_resource(session, admin, "table", d.id, d.space_id)
        )
    ]


SpaceKind = Literal["personal", "team"]


class MyTable(BaseModel):
    """「我的数据表」里的一行：我上传过数据的一张表（AI 工作台资产库）。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    space_id: str | None = None
    space_name: str | None = None

    space_kind: SpaceKind | None = None

    rows: int | None = None

    uploaded_at: datetime | None = None

    last_used_at: datetime | None = None

    created_at: datetime | None = None
    created_by: str | None = None


@router.get("/mine", response_model=list[MyTable], summary="我上传过数据的表")
def my_tables(session: SessionDep, principal: PrincipalDep) -> list[MyTable]:
    """我上传过数据的表（落地记录里 `source=upload` 且提交人是我）：不在回收站、不是数据集内部表，
    只列我现在还看得见的（空间可达 + 表的查看，同 `GET /datasets`）。按最近上传排在前面。"""
    jobs = session.execute(
        select(
            LandingJob.dataset_id,
            func.max(LandingJob.finished_at).filter(LandingJob.status == "success"),
        )
        .where(LandingJob.source == "upload", LandingJob.actor_id == principal.actor_id)
        .group_by(LandingJob.dataset_id)
    ).all()
    uploaded = {dataset_id: at for dataset_id, at in jobs}
    if not uploaded:
        return []
    reachable = reachable_ids(session, principal)
    tables = [
        t
        for t in session.scalars(
            select(TableAsset).where(
                TableAsset.id.in_(uploaded), TableAsset.origin != "dataset_internal"
            )
        )
        if (not t.space_id or t.space_id in reachable)
        and can_view_builder_resource(session, principal, "table", t.id, t.space_id)
    ]
    current = {
        v.source_id: v
        for v in session.scalars(
            select(DataVersion).where(
                DataVersion.source_id.in_([t.id for t in tables]),
                DataVersion.is_current.is_(True),
                DataVersion.status == "ready",
            )
        )
    }
    spaces = {
        s.id: s
        for s in session.scalars(
            select(Space).where(Space.id.in_({t.space_id for t in tables if t.space_id}))
        )
    }

    creators = {
        u.id: u.display_name or u.code or u.email
        for u in session.scalars(
            select(AppUser).where(AppUser.id.in_({t.created_by for t in tables}))
        )
    }
    out = []
    for t in tables:
        space = spaces.get(t.space_id) if t.space_id else None
        out.append(
            MyTable(
                id=t.id,
                name=t.name,
                space_id=t.space_id,
                space_name=space.name if space else None,
                space_kind=cast(SpaceKind, space.kind) if space is not None else None,
                rows=version_rows(current.get(t.id), t),
                uploaded_at=uploaded.get(t.id),
                last_used_at=t.last_used_at,
                created_at=t.created_at,
                created_by=creators.get(t.created_by),
            )
        )

    out.sort(key=lambda m: (-m.uploaded_at.timestamp() if m.uploaded_at else float("inf"), m.name))
    return out


@router.get("/{dataset_id}", response_model=DatasetSpec, summary="取单个数据集")
def get_dataset(dataset_id: str, session: SessionDep, admin: PrincipalDep) -> DatasetSpec:
    return repository.get_dataset(session, dataset_id)


TABLE_CODE_MANAGED = "表资产由空间代码仓库管理：在代码变更里修改或删除它，部署后生效"

INTERNAL_TABLE_LOCKED = (
    "这张表是数据集生成的内部表，结构和数据随数据集的定义变化，不能单独修改或删除。"
    "要单独管理它，先「转为共享表资产」；要改内容，到所属数据集里改"
)


def _reject_internal(origin: str | None) -> None:
    if origin == "dataset_internal":
        raise ConflictError(INTERNAL_TABLE_LOCKED)


def _reject_internal_id(session: Session, dataset_id: str) -> None:
    _reject_internal(session.scalar(select(TableAsset.origin).where(TableAsset.id == dataset_id)))


@router.delete("/{dataset_id}", status_code=204, summary="删除数据集")
def delete_dataset(
    dataset_id: str, session: SessionDep, admin: PrincipalDep, options: DeleteDep
) -> None:

    _reject_internal_id(session, dataset_id)
    if session.scalar(select(TableAsset.code_managed).where(TableAsset.id == dataset_id)):
        raise InvalidRequestError(TABLE_CODE_MANAGED)
    recycle.remove(session, admin, "table", dataset_id, options)


@router.post(
    "/{dataset_id}/share", response_model=DatasetSpec, summary="把内部物化产物发布为独立共享表资产"
)
def share_dataset(dataset_id: str, session: SessionDep, admin: AdminDep) -> DatasetSpec:
    """规格 §7.5：显式发布为独立共享表资产**只改 `origin`，不搬数据**。

    集合物化出来的内部产物（`origin="dataset_internal"`）默认只能被它自己
    所属的集合引用（见 `entry_sources._load_table_asset` 的归属检查）。
    要让别的集合也能引用，就显式调这个接口——它做的事只是把 `origin` 翻成
    `shared`、清空 `owner_dataset_id`，版本目录、`DataVersion`、Parquet
    文件一个字节都不碰（`repository.share_dataset` 的说明）。
    这个操作挂在路由级依赖 `guard_dataset` 后面，和其它 `/datasets/{id}`
    入口一样按 `dataset.space_id` 做空间可达性检查，不需要额外重复。
    """
    record = repository.share_dataset(session, dataset_id)
    audit_record(session, actor=admin, action="dataset.share", resource=dataset_id)
    session.commit()
    return repository.dataset_spec(record)


class VersionSummary(BaseModel):
    """一个版本快照的概要。「平台 → 数据存储」按它渲染。"""

    model_config = ConfigDict(extra="forbid")

    version_id: str
    status: str
    created_at: datetime
    is_current: bool
    row_counts: dict[str, int] = Field(default_factory=dict)
    bytes_total: int = 0

    bytes_reclaimable: int = 0


@router.get(
    "/{dataset_id}/versions",
    response_model=list[VersionSummary],
    summary="列出某数据源的历史版本",
)
def list_versions(
    dataset_id: str, session: SessionDep, admin: PrincipalDep
) -> list[VersionSummary]:
    records = session.execute(
        select(DataVersion)
        .where(DataVersion.source_id == dataset_id)
        .order_by(desc(DataVersion.created_at))
        .limit(200)
    ).scalars()
    return [
        VersionSummary(
            version_id=r.version_id,
            status=r.status,
            is_current=r.is_current,
            created_at=r.created_at,
            row_counts=r.row_counts or {},
            bytes_total=_usage_of(r.path).bytes_total,
            bytes_reclaimable=_usage_of(r.path).bytes_reclaimable,
        )
        for r in records
    ]


def _usage_of(path: str | None) -> DirectoryUsage:

    return directory_usage(Path(path)) if path else DirectoryUsage(0, 0, 0)


@router.post(
    "/{dataset_id}/versions/{version_id}/export",
    response_model=DownloadItem,
    status_code=202,
    summary="把一个数据版本导出为 Parquet（进下载中心）",
)
def export_version(
    dataset_id: str, version_id: str, session: SessionDep, principal: PrincipalDep
) -> DownloadItem:
    """数据表的导出（代码管理阶段 2c 保留的数据导入导出）：定义在代码仓库里交换，
    数据按表、按版本导出；另一个环境用上传 .parquet 导入。生成时按提交者当下的身份再查一遍。"""
    require_table_export(session, principal, dataset_id)
    version = session.scalar(
        select(DataVersion).where(
            DataVersion.source_id == dataset_id, DataVersion.version_id == version_id
        )
    )
    if version is None or version.status != "ready":
        raise ConflictError("这个数据版本不存在或已过期")
    record = downloads.submit(
        session,
        owner=owner_of(principal),
        kind="table_data",
        title=f"{dataset_id}-{version_id}.parquet",
        fmt="parquet",
        request={"dataset_id": dataset_id, "version_id": version_id},
    )
    session.commit()
    return downloads.to_item(record, get_settings().export_ttl_hours)


@router.get(
    "/{dataset_id}/current-version",
    response_model=VersionRef,
    summary="取当前版本",
)
def current_version(dataset_id: str, session: SessionDep, admin: PrincipalDep) -> VersionRef:
    return versioning.current_version(session, dataset_id)


@router.post(
    "/{dataset_id}/versions/{version_id}/activate",
    response_model=VersionRef,
    summary="回滚：把当前版本切到指定的历史版本",
)
def activate_version(
    dataset_id: str, version_id: str, session: SessionDep, admin: AdminDep
) -> VersionRef:

    _reject_internal_id(session, dataset_id)
    ref = versioning.activate_version(session, source_id=dataset_id, version_id=version_id)

    audit_record(
        session,
        actor=admin,
        action="version.activate",
        resource=f"{dataset_id}/{version_id}",
    )
    session.commit()
    return ref


class PurgedVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_id: str

    reason: str
    bytes_total: int
    bytes_reclaimable: int


class PurgeResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    versions: list[PurgedVersion]
    bytes_reclaimable: int
    dry_run: bool

    deleted: list[str]


@router.post(
    "/{dataset_id}/purge",
    response_model=PurgeResult,
    summary="按保留策略清理过期版本（dry_run=true 只预览）",
)
def purge_versions(
    dataset_id: str,
    session: SessionDep,
    admin: AdminDep,
    dry_run: bool = False,
) -> PurgeResult:
    """清理过期版本。

    `dry_run=true` 只算清单不删任何东西——删历史数据是不可逆的，
    应该先让人看清楚"要删哪几版、能释放多少"再决定。预览和真删共用
    同一份计算（versioning.plan_purge），不会出现两边结果对不上。
    """
    spec = repository.get_dataset(session, dataset_id)
    if not dry_run:
        _reject_internal_id(session, dataset_id)

    root = get_settings().data_root
    if dry_run:
        plan = versioning.plan_purge(
            session, source_id=dataset_id, policy=spec.retention, root=root
        )
    else:
        plan = versioning.purge_expired(
            session, source_id=dataset_id, policy=spec.retention, root=root
        )
        if plan:
            audit_record(
                session,
                actor=admin,
                action="version.purge",
                resource=dataset_id,
                detail={
                    "versions": [c.version_id for c in plan],
                    "bytes_reclaimable": sum(c.bytes_reclaimable for c in plan),
                },
            )

    return PurgeResult(
        versions=[
            PurgedVersion(
                version_id=c.version_id,
                reason=c.reason,
                bytes_total=c.bytes_total,
                bytes_reclaimable=c.bytes_reclaimable,
            )
            for c in plan
        ],
        bytes_reclaimable=sum(c.bytes_reclaimable for c in plan),
        dry_run=dry_run,
        deleted=[c.version_id for c in plan],
    )


@router.delete(
    "/{dataset_id}/versions/{version_id}",
    response_model=PurgedVersion,
    summary="手动删除单个版本",
)
def delete_one_version(
    dataset_id: str,
    version_id: str,
    session: SessionDep,
    admin: AdminDep,
    options: DeleteDep,
) -> PurgedVersion:
    from contracts.errors import NotFoundError

    _reject_internal_id(session, dataset_id)
    row = session.scalar(
        select(DataVersion).where(
            DataVersion.source_id == dataset_id, DataVersion.version_id == version_id
        )
    )
    if row is None:
        raise NotFoundError("版本不存在")
    recycle.remove(session, admin, "version", row.id, options)
    return PurgedVersion(
        version_id=version_id,
        reason="recycled" if options.recycle else "deleted",
        bytes_total=0,
        bytes_reclaimable=0,
    )
