from __future__ import annotations

import hashlib
import shutil
from datetime import datetime, timezone
from pathlib import Path

import duckdb
from sqlalchemy.orm import Session

from contracts.dataset import DatasetColumn, DatasetSpec
from contracts.dataset_collection import DatasetTableEntry
from contracts.errors import AppError, ConflictError
from contracts.version import VersionManifest
from core.sql_gate import assert_single_select
from db.models import CollectionRevision, DatasetCollection, TableAsset
from modules.data_platform import repository, versioning
from modules.data_platform.mapping import declare_nullability, duckdb_type, logical_type_name
from modules.data_platform.storage import VersionLayout, new_version_layout

_ID_PREFIX = "ta_int_"


def internal_asset_id(collection_id: str, entry_id: str) -> str:

    digest = hashlib.sha256(f"{collection_id}\0{entry_id}".encode()).hexdigest()
    return f"{_ID_PREFIX}{digest[:24]}"


def published_assets(session: Session, collection_id: str) -> set[str]:

    record = session.get(DatasetCollection, collection_id)
    if record is None or record.published_revision is None:
        return set()
    revision = session.get(CollectionRevision, (collection_id, record.published_revision))
    tables = (revision.definition if revision else {}).get("tables") or []
    return {
        internal_asset_id(collection_id, str(t.get("id")))
        for t in tables
        if t.get("storage_mode") == "materialized"
    }


def _internal_spec(
    session: Session,
    entry: DatasetTableEntry,
    columns: list[DatasetColumn],
    asset_id: str,
    space_id: str | None,
) -> tuple[DatasetSpec, bool]:

    existing = session.get(TableAsset, asset_id)
    shared = existing is not None and existing.origin == "shared"

    spec = DatasetSpec(
        id=asset_id,
        name=entry.name,
        description=entry.description,
        table=asset_id,
        primary_key=list(entry.grain),
        columns=columns,
        space_id=space_id,
        origin="shared" if shared else "dataset_internal",
    )

    if existing is not None:
        spec = spec.model_copy(
            update={
                "folder_id": existing.folder_id,
                "tags": existing.tags,
                "owner_id": existing.owner_id,
            }
        )
    if shared and existing is not None:
        spec = spec.model_copy(
            update={
                "space_id": existing.space_id,
                "name": existing.name,
                "description": existing.description,
            }
        )
    return spec, shared


def save_internal_asset(
    session: Session,
    *,
    entry: DatasetTableEntry,
    columns: list[DatasetColumn],
    collection_id: str,
    space_id: str | None,
) -> None:

    asset_id = internal_asset_id(collection_id, entry.id)
    spec, shared = _internal_spec(session, entry, columns, asset_id, space_id)
    record = repository.save_dataset(session, spec)
    record.origin = "shared" if shared else "dataset_internal"
    record.owner_dataset_id = None if shared else collection_id

    owner = session.get(DatasetCollection, collection_id)
    record.environment_id = owner.environment_id if owner is not None else None
    session.flush()


def relabel_internal_asset(
    session: Session, *, entry: DatasetTableEntry, collection_id: str
) -> None:

    record = session.get(TableAsset, internal_asset_id(collection_id, entry.id))
    if record is None:
        return
    declared = {c.column: c for c in entry.columns}
    columns = [
        {
            **c,
            "label": declared[c["column"]].label,
            "description": declared[c["column"]].description,
            "localizations": declared[c["column"]].model_dump(mode="json")["localizations"],
        }
        if c.get("column") in declared
        else c
        for c in record.columns or []
    ]
    shared = record.origin == "shared"
    name = record.name if shared else entry.name
    description = record.description if shared else entry.description
    if (columns, name, description) == (record.columns, record.name, record.description):
        return
    record.columns, record.name, record.description = columns, name, description
    record.revision = (record.revision or 0) + 1
    record.updated_by = session.info.get("actor_id", "system")
    record.updated_at = datetime.now(timezone.utc)
    session.flush()


def new_layout(
    session: Session, data_root: Path, collection_id: str, entry_id: str
) -> VersionLayout:

    asset_id = internal_asset_id(collection_id, entry_id)
    layout = new_version_layout(data_root, asset_id, datetime.now(timezone.utc))
    layout.version_id = versioning.unique_version_id(session, asset_id, layout.version_id)
    return layout


def write_table_version(
    session: Session,
    *,
    entry: DatasetTableEntry,
    columns: list[DatasetColumn],
    collection_id: str,
    space_id: str | None,
    conn: duckdb.DuckDBPyConnection,
    view: str,
    layout: VersionLayout,
) -> tuple[str, str, int]:

    asset_id = internal_asset_id(collection_id, entry.id)
    if layout.source_id != asset_id:
        raise AppError(f"版本目录属于 {layout.source_id}，不是表入口 {entry.id} 的内部表资产")
    if session.get(TableAsset, asset_id) is None:
        save_internal_asset(
            session, entry=entry, columns=columns, collection_id=collection_id, space_id=space_id
        )
    started = datetime.now(timezone.utc)

    target = layout.table_path(asset_id)
    versioning.begin_version(session, source_id=asset_id, layout=layout)
    if layout.table_path(asset_id) != target:
        session.rollback()
        raise ConflictError("版本号冲突，请重试")
    session.commit()
    quoted = str(target).replace("'", "''")
    try:
        layout.ensure_directory()
        select = ", ".join(
            f'CAST("{c.column}" AS {duckdb_type(c)}) AS "{c.column}"' for c in columns
        )
        conn.execute(
            f"COPY (SELECT {select} FROM {view}) TO '{quoted}' (FORMAT PARQUET, COMPRESSION ZSTD)"
        )
        written = f"read_parquet('{quoted}')"
        counted = conn.execute(f"SELECT count(*) FROM {written}").fetchone()
        assert counted is not None
        rows = int(counted[0])
        for column in columns:
            if (
                not column.nullable
                and conn.execute(
                    f'SELECT 1 FROM {written} WHERE "{column.column}" IS NULL LIMIT 1'
                ).fetchone()
            ):
                raise ConflictError(f"非空列 {column.column} 实际存在空值")
        keys = ", ".join(f'"{k}"' for k in entry.grain)

        if (
            keys
            and conn.execute(
                f"SELECT 1 FROM {written} GROUP BY {keys} HAVING count(*) > 1 LIMIT 1"
            ).fetchone()
        ):
            raise ConflictError("声明的结果唯一键不唯一，请修正结果唯一键")
        if entry.tests:
            conn.execute(f'CREATE OR REPLACE TEMP VIEW "this" AS SELECT * FROM {written}')
            for test in entry.tests:
                assert_single_select(test.sql)
                found = conn.execute(f"SELECT count(*) FROM ({test.sql}) AS failing").fetchone()
                if found and found[0]:
                    raise ConflictError(f"数据测试「{test.name}」没通过：{found[0]} 行不符合")
        declare_nullability(target, columns)
        layout.write_manifest(
            VersionManifest(
                source_id=asset_id,
                version_id=layout.version_id,
                created_at=started,
                row_counts={asset_id: rows},
                schemas={asset_id: {c.column: logical_type_name(c) for c in columns}},
                synced_since=None,
                synced_until=started,
            )
        )
        versioning.publish_version(
            session,
            source_id=asset_id,
            version_id=layout.version_id,
            row_counts={asset_id: rows},
            current=False,
        )
    except Exception:
        if layout.exists():
            shutil.rmtree(layout.directory, ignore_errors=True)
        session.rollback()
        versioning.fail_version(session, source_id=asset_id, version_id=layout.version_id)
        session.commit()
        raise
    return asset_id, layout.version_id, rows


__all__ = [
    "internal_asset_id",
    "new_layout",
    "relabel_internal_asset",
    "save_internal_asset",
    "write_table_version",
]
