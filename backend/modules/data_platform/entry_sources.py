from __future__ import annotations

from pathlib import Path

import duckdb
import pyarrow as pa
from sqlalchemy.orm import Session

from contracts.dataset_collection import (
    DATE_TABLE_COLUMNS,
    NO_UPLOAD,
    DateTableSource,
    EntrySource,
    TableAssetSource,
    UploadSource,
)
from contracts.errors import AppError, ErrorCode
from core.settings import get_settings
from db.models import CollectionUpload, TableAsset
from modules.data_platform import tabular, versioning
from modules.data_platform.storage import VersionLayout


class SourceError(AppError):
    code = ErrorCode.INVALID_CONFIG
    http_status = 422


_GRAIN_TRUNC = {"day": "day", "month": "month", "quarter": "quarter", "year": "year"}


def load_source(
    conn: duckdb.DuckDBPyConnection,
    session: Session | None,
    *,
    source: EntrySource,
    view: str,
    limit: int | None = None,
    reachable_space_ids: set[str] | None = None,
    collection_id: str | None = None,
) -> None:

    if isinstance(source, DateTableSource):
        _load_date_table(conn, source, view)
        return
    if session is None:  # pragma: no cover - 调用方的编程错误
        raise SourceError(f"来源 {source.kind} 需要数据库会话")
    if isinstance(source, TableAssetSource):
        _load_table_asset(conn, session, source, view, limit, reachable_space_ids, collection_id)
        return
    if isinstance(source, UploadSource):
        _load_upload(conn, session, source, view, limit, reachable_space_ids)
        return
    raise SourceError(f"未知的来源类型: {source}")  # pragma: no cover


_DATE_SQL = {
    "date_key": "key::DATE",
    "year": "year(key)::INTEGER",
    "quarter": "quarter(key)::INTEGER",
    "month": "month(key)::INTEGER",
    "day": "day(key)::INTEGER",
    "year_quarter": "(strftime(key, '%Y') || 'Q' || quarter(key)::VARCHAR)::VARCHAR",
    "year_month": "strftime(key, '%Y-%m')::VARCHAR",
    "week_of_year": "week(key)::INTEGER",
    "year_week": "(isoyear(key)::VARCHAR || '-W' || lpad(week(key)::VARCHAR, 2, '0'))::VARCHAR",
    "weekday": "isodow(key)::INTEGER",
    "is_weekend": "(isodow(key) >= 6)::BOOLEAN",
    "week_start": "date_trunc('week', key)::DATE",
    "week_end": "(date_trunc('week', key) + INTERVAL 6 DAY)::DATE",
    "month_start": "date_trunc('month', key)::DATE",
    "month_end": "(date_trunc('month', key) + INTERVAL 1 MONTH - INTERVAL 1 DAY)::DATE",
    "quarter_start": "date_trunc('quarter', key)::DATE",
    "quarter_end": "(date_trunc('quarter', key) + INTERVAL 3 MONTH - INTERVAL 1 DAY)::DATE",
    "year_start": "date_trunc('year', key)::DATE",
    "year_end": "(date_trunc('year', key) + INTERVAL 1 YEAR - INTERVAL 1 DAY)::DATE",
}


def _load_date_table(conn: duckdb.DuckDBPyConnection, source: DateTableSource, view: str) -> None:

    unit = _GRAIN_TRUNC[source.grain]
    columns = ",\n            ".join(
        f'{_DATE_SQL[name]} AS "{name}"' for name, *_ in DATE_TABLE_COLUMNS[source.grain]
    )
    conn.execute(
        f"""
        CREATE TEMP VIEW {view} AS
        SELECT DISTINCT
            {columns}
        FROM (
            SELECT date_trunc('{unit}', d)::DATE AS key
            FROM range(DATE '{source.start.isoformat()}',
                       DATE '{source.end.isoformat()}' + INTERVAL 1 DAY,
                       INTERVAL 1 DAY) t(d)
        )
        ORDER BY 1
        """
    )


def _load_table_asset(
    conn: duckdb.DuckDBPyConnection,
    session: Session,
    source: TableAssetSource,
    view: str,
    limit: int | None,
    reachable_space_ids: set[str] | None,
    collection_id: str | None = None,
) -> None:

    path = table_asset_path(session, source, reachable_space_ids, collection_id)
    escaped = str(path).replace("'", "''")

    tail = f" LIMIT {int(limit)}" if limit is not None else ""
    conn.execute(f"CREATE TEMP VIEW {view} AS SELECT * FROM read_parquet('{escaped}'){tail}")


def table_asset_path(
    session: Session,
    source: TableAssetSource,
    reachable_space_ids: set[str] | None,
    collection_id: str | None,
) -> Path:
    asset = session.get(TableAsset, source.table_asset_id)
    if asset is None:
        raise SourceError(f"表资产不存在或不可访问: {source.table_asset_id}")

    if asset.space_id is not None and (
        reachable_space_ids is None or asset.space_id not in reachable_space_ids
    ):
        raise SourceError(f"表资产不存在或不可访问: {source.table_asset_id}")

    if asset.origin == "dataset_internal" and asset.owner_dataset_id != collection_id:
        raise SourceError(f"表资产不存在或不可访问: {source.table_asset_id}")
    try:
        pinned = session.info.get("collection_input_versions")
        if pinned is not None and not pinned.get(asset.id):
            raise SourceError(f"入队时表资产没有合格快照: {asset.id}")
        published = (
            versioning.resolve_version(session, asset.id, pinned[asset.id])
            if pinned is not None
            else versioning.current_version(session, asset.id)
        )
    except AppError as exc:
        raise SourceError(f"表资产没有可用的已发布版本: {asset.id}") from exc
    path = VersionLayout(get_settings().data_root, asset.id, published.version_id).table_path(
        asset.table_name
    )
    if not path.is_file():
        raise SourceError(f"已发布版本的 Parquet 不存在: {path.name}")
    return path


def _load_upload(
    conn: duckdb.DuckDBPyConnection,
    session: Session,
    source: UploadSource,
    view: str,
    limit: int | None,
    reachable_space_ids: set[str] | None,
) -> None:

    if source.upload_id == NO_UPLOAD:
        raise SourceError("这张表还没有上传文件，请先上传文件")
    record = session.get(CollectionUpload, source.upload_id)
    if record is None:
        raise SourceError(f"上传文件不存在或已过期: {source.upload_id}")
    _check_upload_reachable(session, record, reachable_space_ids)
    sheets = tabular.parse(record.file, record.file_name)
    if not sheets:
        raise SourceError(f"这个文件里没有可用的表: {record.file_name}")
    if source.sheet:
        chosen = next((s for s in sheets if s.name == source.sheet), None)
        if chosen is None:
            names = [s.name for s in sheets]
            raise SourceError(f"文件里没有名为 {source.sheet} 的表，可选: {names}")
    else:
        chosen = sheets[0]
    rows = chosen.rows[: int(limit)] if limit is not None else chosen.rows

    header = [c.column for c in chosen.columns]

    table = pa.table({name: pa.array([_text(r.get(name)) for r in rows]) for name in header})
    conn.register(f"{view}_raw", table)
    conn.execute(f"CREATE TEMP VIEW {view} AS SELECT * FROM {view}_raw")


def _check_upload_reachable(
    session: Session,
    record: CollectionUpload,
    reachable_space_ids: set[str] | None,
) -> None:

    tenant = session.info.get("tenant_id", "default")
    actor = session.info.get("actor_id", "system")
    reachable = record.tenant_id == tenant and (
        record.created_by == actor
        or (
            record.space_id is not None
            and reachable_space_ids is not None
            and record.space_id in reachable_space_ids
        )
    )
    if not reachable:
        raise SourceError(f"上传文件不存在或已过期: {record.id}")


def _text(value: object) -> str | None:
    if value is None:
        return None
    return str(value)


__all__ = ["SourceError", "load_source"]
