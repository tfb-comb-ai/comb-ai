from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.errors import ErrorCode, ForbiddenError, not_found
from contracts.query import Column, QueryResult
from contracts.table_rows import TableProfile, TableRowsRequest
from core.settings import get_settings
from db.models import TableAsset
from db.report_models import LibraryEntry
from modules.data_platform import versioning
from modules.data_platform.storage import VersionLayout
from modules.data_platform.table_rows import read_parquet_page
from modules.governance import table_describe
from modules.governance.authorization import has_resource, require_resource
from modules.governance.spaces import reachable_ids

router = APIRouter(prefix="/table-data", tags=["table-data"])


class DatasetOption(BaseModel):
    """能拿来做探索的一张数据表。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    space_id: str | None
    current_version: str | None


def _reachable(session: TenantSessionDep, principal: PrincipalDep, dataset_id: str) -> TableAsset:

    asset = session.get(TableAsset, dataset_id)
    if asset is None:
        raise not_found(ErrorCode.DATASET_NOT_FOUND, f"数据表不存在：{dataset_id}")
    if asset.space_id is not None and asset.space_id not in reachable_ids(session, principal):
        raise ForbiddenError("无权访问这张数据表")
    require_resource(session, principal, "table", asset.id, "use")
    return asset


def _via_report(
    session: TenantSessionDep, principal: PrincipalDep, body: TableRowsRequest
) -> TableAsset | None:

    entry = session.get(LibraryEntry, body.report_id) if body.report_id else None
    if entry is None:
        return None
    require_resource(session, principal, "report", entry.id, "view")
    document = entry.document
    if not document and entry.source_file_id:
        source = session.get(LibraryEntry, entry.source_file_id)
        document = source.document if source is not None else None
    binding = (document or {}).get("binding") or {}
    if binding.get("kind") != "dataset" or binding.get("dataset_id") != body.dataset_id:
        return None
    pinned = binding.get("version")
    if pinned and body.version not in (None, pinned):
        return None
    return session.get(TableAsset, body.dataset_id)


@router.get("/datasets", response_model=list[DatasetOption], summary="能用来探索的数据表")
def list_datasets(session: TenantSessionDep, principal: PrincipalDep) -> list[DatasetOption]:
    reachable = reachable_ids(session, principal)
    rows = session.scalars(
        select(TableAsset)
        .where(TableAsset.space_id.is_(None) | TableAsset.space_id.in_(reachable))
        .order_by(TableAsset.name)
    ).all()
    options: list[DatasetOption] = []
    for asset in rows:
        if not has_resource(session, principal, "table", asset.id, "use"):
            continue
        try:
            current = versioning.resolve_version(session, asset.id, None).version_id
        except Exception:
            current = None
        options.append(
            DatasetOption(
                id=asset.id, name=asset.name, space_id=asset.space_id, current_version=current
            )
        )
    return options


@router.post("/rows", response_model=QueryResult, summary="读一张数据表的明细")
def read_rows(
    body: TableRowsRequest, session: TenantSessionDep, principal: PrincipalDep
) -> QueryResult:
    """物理明细，**不经过任何指标口径**。金额是字符串，不要 parseFloat。"""
    asset = _via_report(session, principal, body) or _reachable(session, principal, body.dataset_id)
    version = versioning.resolve_version(session, asset.id, body.version)
    layout = VersionLayout(get_settings().data_root, version.source_id, version.version_id)
    result = read_parquet_page(
        layout.table_path(asset.table_name or asset.id),
        limit=body.limit,
        offset=int(body.cursor or 0),
        version=version.version_id,
    )
    configured = {item["column"]: item for item in asset.columns or []}
    result.columns = [
        Column.model_validate(
            {
                **column.model_dump(mode="json"),
                "label": configured.get(column.name, {}).get("label") or column.label,
                "localizations": configured.get(column.name, {}).get("localizations") or {},
            }
        )
        for column in result.columns
    ]
    return result


@router.get(
    "/{table_id}/profile", response_model=TableProfile, summary="一张数据表的画像（表特征）"
)
def table_profile(
    table_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> TableProfile:
    """和给 AI 的 `table_describe` 是同一次计算（同一份权限：空间可达 + 表的「使用」）：
    页面上看到的表特征就是 AI 看到的那一份。打开也算用过（更新最近使用，同 `table_describe`）。"""
    return TableProfile.model_validate(
        table_describe.call(session, principal, {"table": table_id}, space_id=None)
    )
