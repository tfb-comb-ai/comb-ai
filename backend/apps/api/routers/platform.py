from __future__ import annotations

from pathlib import Path

import duckdb
import pyarrow.parquet as pq
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from apps.api.deps import AdminDep, PrincipalDep, SessionDep, parse_filters
from apps.api.routers.dataset_guards import guard_dataset
from contracts.connection import ColumnRef, TableDetail, TableRef
from contracts.dataset_collection import CollectionColumnValues, CollectionPreviewResult
from contracts.errors import ErrorCode, not_found
from core.settings import get_settings
from db.models import DataVersion
from modules.data_platform import collection_jobs, preview_store, repository
from modules.data_platform.connection import jsonable_row
from modules.data_platform.storage import read_manifest_at
from modules.data_platform.usage import directory_usage
from modules.governance.authorization import has_resource, require_resource
from modules.governance.spaces import reachable_ids
from modules.sql_console.sandbox import sandboxed

router = APIRouter(prefix="/platform", tags=["platform"], dependencies=[Depends(guard_dataset)])


class StorageBackend(BaseModel):
    """一种存储后端在**这套部署**上能不能用。"""

    model_config = ConfigDict(extra="forbid")

    kind: str
    label: str
    enabled: bool
    note: str = ""


class StorageDataset(BaseModel):
    """一个数据集在存储里占了什么。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    table: str
    current_version: str | None = None
    version_count: int = 0
    rows: int = 0
    bytes_total: int = 0


class StorageOverview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    backend: str
    backend_label: str
    engine: str
    data_root: str

    writable: bool
    dataset_count: int = 0
    version_count: int = 0
    bytes_total: int = 0
    datasets: list[StorageDataset] = Field(default_factory=list)
    backends: list[StorageBackend] = Field(default_factory=list)


def _backends() -> list[StorageBackend]:
    return [
        StorageBackend(
            kind="parquet",
            label="版本化 Parquet 目录",
            enabled=True,
            note="每次落地产出一个不可变目录快照，DuckDB 就地查。"
            "版本回滚、asof 时点查询、行数骤降拦截都建立在它上面。",
        ),
        StorageBackend(
            kind="clickhouse",
            label="ClickHouse",
            enabled=False,
            note="留给量级压过来的时候：亿行级聚合它比单机 DuckDB 快得多，"
            "版本用分区承载。需要先把存储层抽成接口——读路径现在直接写着 read_parquet()。",
        ),
        StorageBackend(
            kind="postgresql",
            label="PostgreSQL",
            enabled=False,
            note="留给「外部系统要 SQL 直连」的时候：控制平面已经是 PG，"
            "多一个独占库运维成本接近零，版本用「表名带版本号 + 视图切换」承载。"
            "同样等存储层抽象。",
        ),
    ]


@router.get("/storage", response_model=StorageOverview, summary="数据存储概况")
def storage_overview(session: SessionDep, admin: AdminDep) -> StorageOverview:
    settings = get_settings()
    root = Path(settings.data_root)

    versions = list(session.execute(select(DataVersion)).scalars())
    by_dataset: dict[str, list[DataVersion]] = {}
    for record in versions:
        by_dataset.setdefault(record.source_id, []).append(record)

    datasets: list[StorageDataset] = []
    total_bytes = 0

    reachable = reachable_ids(session, admin)
    for spec in repository.list_datasets(session):
        if spec.space_id and spec.space_id not in reachable:
            continue
        if not has_resource(session, admin, "table", spec.id, "view"):
            continue
        records = by_dataset.get(spec.id, [])
        current = next((r for r in records if r.is_current), None)

        size = sum(directory_usage(Path(r.path)).bytes_total for r in records if r.path)
        total_bytes += size
        datasets.append(
            StorageDataset(
                id=spec.id,
                name=spec.name,
                table=spec.table,
                current_version=current.version_id if current else None,
                version_count=len(records),
                rows=sum((current.row_counts or {}).values()) if current else 0,
                bytes_total=size,
            )
        )

    return StorageOverview(
        backend="parquet",
        backend_label="版本化 Parquet 目录",
        engine=f"DuckDB {duckdb.__version__}",
        data_root=str(root),
        writable=_writable(root),
        dataset_count=len(datasets),
        version_count=sum(d.version_count for d in datasets),
        bytes_total=total_bytes,
        datasets=sorted(datasets, key=lambda d: d.bytes_total, reverse=True),
        backends=_backends(),
    )


def _writable(root: Path) -> bool:
    probe = root / ".write-probe"
    try:
        root.mkdir(parents=True, exist_ok=True)
        probe.touch()
        probe.unlink()
    except OSError:
        return False
    return True


SAMPLE_ROWS = 20


FULL_TABLE_MAX_BYTES = 50 * 1024 * 1024


def _version_dir(session: SessionDep, dataset_id: str, version_id: str) -> Path:

    record = session.execute(
        select(DataVersion).where(
            DataVersion.source_id == dataset_id, DataVersion.version_id == version_id
        )
    ).scalar_one_or_none()
    if record is None or not record.path:
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"版本不存在: {dataset_id}/{version_id}")
    directory = Path(record.path)
    if not directory.is_dir():
        raise not_found(
            ErrorCode.VERSION_NOT_FOUND,
            f"版本 {version_id} 的目录已经不在了（多半是被保留策略清掉了）",
        )
    return directory


def _tables_in(directory: Path, dataset_id: str, version_id: str) -> dict[str, int]:

    manifest = read_manifest_at(Path(get_settings().data_root), dataset_id, version_id)
    if manifest and manifest.row_counts:
        return dict(manifest.row_counts)
    return {p.stem: 0 for p in sorted(directory.glob("*.parquet"))}


def _version_table_file(
    session: SessionDep, principal: PrincipalDep, dataset_id: str, version_id: str, table: str
) -> Path:

    require_resource(session, principal, "table", dataset_id, "preview")
    directory = _version_dir(session, dataset_id, version_id)
    if table not in _tables_in(directory, dataset_id, version_id):
        raise not_found(ErrorCode.VERSION_NOT_FOUND, f"这一版里没有表 {table}")
    return directory / f"{table}.parquet"


@router.get(
    "/storage/{dataset_id}/versions/{version_id}/tables",
    response_model=list[TableRef],
    summary="一个版本快照里有哪些表",
)
def version_tables(
    dataset_id: str, version_id: str, session: SessionDep, principal: PrincipalDep
) -> list[TableRef]:
    require_resource(session, principal, "table", dataset_id, "view", include_recycled=True)
    directory = _version_dir(session, dataset_id, version_id)
    return [
        TableRef(schema_name=version_id, name=name, comment=f"{count} 行" if count else "")
        for name, count in sorted(_tables_in(directory, dataset_id, version_id).items())
    ]


@router.get(
    "/storage/{dataset_id}/versions/{version_id}/tables/{table}",
    response_model=TableDetail,
    summary="版本快照里某张表的字段与样例",
)
def version_table_detail(
    dataset_id: str,
    version_id: str,
    table: str,
    session: SessionDep,
    principal: PrincipalDep,
    limit: int = Query(SAMPLE_ROWS, ge=1, le=500),
    full: bool = Query(
        False, description="表不超过 50 MB 就整份返回（忽略 limit），超过就按 limit 截断"
    ),
) -> TableDetail:
    """和外部库的「浏览库表」是同一件事，只是数据在我们自己的版本目录里。

    复用同一套 `TableDetail` 契约，前端也就能复用同一个浏览器组件——
    "看一张表长什么样"不该因为它存在哪儿而有两种界面。
    """
    file = _version_table_file(session, principal, dataset_id, version_id, table)
    root = Path(get_settings().data_root)

    schema = pq.read_schema(file)

    total_rows = pq.read_metadata(file).num_rows

    within_budget = full and file.stat().st_size <= FULL_TABLE_MAX_BYTES
    truncated = full and not within_budget

    escaped = str(file).replace("'", "''")
    sql = f"SELECT * FROM read_parquet('{escaped}')"
    if not within_budget:
        sql += f" LIMIT {limit}"
    with sandboxed(root, allowed_paths=[file]) as conn:
        cursor = conn.execute(sql)
        names = [c[0] for c in cursor.description or []]
        sample = [dict(zip(names, jsonable_row(row), strict=True)) for row in cursor.fetchall()]

    manifest = read_manifest_at(root, dataset_id, version_id)

    logical = (manifest.schemas.get(table, {}) if manifest else {}) or {}

    spec = repository.get_dataset(session, dataset_id)
    is_main = spec.table == table
    keys = set(spec.primary_key) if is_main else set()
    declared = {c.column: c for c in spec.columns} if is_main else {}
    columns = [
        ColumnRef(
            name=field.name,
            type=logical.get(field.name, str(field.type)),
            nullable=(declared[field.name].nullable if field.name in declared else field.nullable),
            comment="主键" if field.name in keys else "",
        )
        for field in schema
    ]
    return TableDetail(
        table=TableRef(schema_name=version_id, name=table),
        columns=columns,
        sample=sample,
        total_rows=total_rows,
        truncated=truncated,
    )


@router.get(
    "/storage/{dataset_id}/versions/{version_id}/tables/{table}/rows",
    response_model=CollectionPreviewResult,
    summary="版本快照里某张表按页读（服务端排序、筛选）",
)
def version_table_rows(
    dataset_id: str,
    version_id: str,
    table: str,
    session: SessionDep,
    principal: PrincipalDep,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=200, ge=1, le=preview_store.MAX_PAGE_SIZE),
    sort: str = Query(default="", max_length=128),
    direction: str = Query(default="asc", pattern="^(asc|desc)$"),
    filters: str = Query(default="", max_length=4000),
) -> CollectionPreviewResult:
    """数据集编辑页「正在用的这一版」的表格：和「按定义试跑」那张表一样能
    排序、筛选、翻页。形状、参数和试跑预览的 `/dataset-collections/jobs/{id}/rows` 一样，
    前端同一个表格组件。**排序和筛选在服务端算，跨整张表**，不是只排当前这一页。"""
    file = _version_table_file(session, principal, dataset_id, version_id, table)
    root = Path(get_settings().data_root)
    rows, matched, total = preview_store.read_stored_page(
        root,
        [file],
        page=page,
        page_size=page_size,
        sort=sort,
        descending=direction == "desc",
        filters=parse_filters(filters),
    )
    return CollectionPreviewResult(
        columns=preview_store.stored_columns(root, [file]),
        rows=collection_jobs._jsonable(rows),
        total_rows=total,
        matched_rows=matched,
        complete=True,
        available_rows=total,
        has_more=False,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/storage/{dataset_id}/versions/{version_id}/tables/{table}/values",
    response_model=CollectionColumnValues,
    summary="版本快照里某张表一列的取值清单（筛选器用）",
)
def version_table_values(
    dataset_id: str,
    version_id: str,
    table: str,
    session: SessionDep,
    principal: PrincipalDep,
    column: str = Query(max_length=128),
    search: str = Query(default="", max_length=200),
    limit: int = Query(default=200, ge=1, le=1000),
) -> CollectionColumnValues:
    """取值清单同样是数据，授权和读行同一道。"""
    file = _version_table_file(session, principal, dataset_id, version_id, table)
    values, distinct = preview_store.stored_distinct_values(
        Path(get_settings().data_root), [file], column=column, search=search, limit=limit
    )
    return CollectionColumnValues(
        column=column, values=values, distinct=distinct, truncated=distinct > len(values)
    )
