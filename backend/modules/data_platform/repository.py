from __future__ import annotations

import hashlib
from collections.abc import Collection, Mapping
from datetime import datetime, timezone

from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from contracts.connection import ConnectionSpec
from contracts.dataset import DatasetSpec
from contracts.errors import ConflictError, ErrorCode, not_found
from db.models import DataConnection, LandingJob, TableAsset
from db.row_policy_models import RowPolicy


def list_connections(session: Session, *, only_enabled: bool = False) -> list[DataConnection]:
    statement = select(DataConnection).order_by(DataConnection.id)
    if only_enabled:
        statement = statement.where(DataConnection.enabled.is_(True))
    return list(session.scalars(statement))


def get_connection(session: Session, connection_id: str) -> DataConnection:
    record = session.get(DataConnection, connection_id)
    if record is None or record.tenant_id != session.info.get("tenant_id", "default"):
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"数据源不存在: {connection_id}")
    return record


def find_connection(session: Session, connection_id: str) -> DataConnection | None:

    record = session.get(DataConnection, connection_id)
    if record is None or record.tenant_id != session.info.get("tenant_id", "default"):
        return None
    return record


def code_taken(session: Session, tenant_id: str, space_id: str | None, code: str) -> bool:

    return (
        session.connection()
        .execute(
            text(
                "SELECT 1 FROM data_connection WHERE tenant_id = :t "
                "AND coalesce(space_id, '') = :s AND code = :c"
            ),
            {"t": tenant_id, "s": space_id or "", "c": code},
        )
        .first()
        is not None
    )


def platform_code_taken(session: Session, tenant_id: str, code: str) -> bool:

    return code_taken(session, tenant_id, None, code)


def new_connection_id(session: Session, tenant_id: str, space_id: str | None, code: str) -> str:

    free = (
        session.connection()
        .execute(text("SELECT 1 FROM data_connection WHERE id = :id"), {"id": code})
        .first()
        is None
    )
    if free:
        return code
    digest = hashlib.sha256(f"{tenant_id}\0{space_id or ''}".encode()).hexdigest()
    return f"{code}__{digest[:8]}"


def connection_codes(session: Session, tenant_id: str, space_id: str | None) -> dict[str, str]:

    rows = session.connection().execute(
        text(
            "SELECT code, id, space_id FROM data_connection WHERE tenant_id = :t "
            "AND (space_id IS NULL OR space_id = :s) AND deleted_at IS NULL"
        ),
        {"t": tenant_id, "s": space_id or ""},
    )
    out: dict[str, str] = {}
    for row in sorted(rows, key=lambda r: r.space_id is not None):
        out[row.code or row.id] = row.id
    return out


def connection_spec(record: DataConnection) -> ConnectionSpec:
    return ConnectionSpec(
        id=record.id,
        code=record.code or record.id,
        name=record.name,
        description=record.description,
        kind=record.kind,
        dsn=record.dsn,
        default_schema=record.default_schema,
        read_only=record.read_only,
        direct_query=record.direct_query,
        enabled=record.enabled,
        space_id=record.space_id,
        query_timeout=record.query_timeout,
        ssh=record.ssh,
        tls=record.tls,
    )


def save_connection(session: Session, spec: ConnectionSpec) -> DataConnection:
    record = session.get(DataConnection, spec.id)
    if record is None:
        record = DataConnection(
            id=spec.id, code=spec.code or spec.id, space_id=spec.space_id or None
        )
        session.add(record)
    record.name = spec.name
    record.description = spec.description
    record.kind = spec.kind
    record.dsn = spec.dsn
    record.default_schema = spec.default_schema
    record.read_only = spec.read_only
    record.direct_query = spec.direct_query
    record.enabled = spec.enabled
    record.query_timeout = spec.query_timeout
    record.ssh = spec.ssh.model_dump(mode="json") if spec.ssh else None
    record.tls = spec.tls.model_dump(mode="json") if spec.tls else None
    record.updated_at = datetime.now(timezone.utc)
    session.flush()
    return record


def record_check(session: Session, connection_id: str, *, ok: bool, error: str = "") -> None:
    record = get_connection(session, connection_id)
    record.last_checked_at = datetime.now(timezone.utc)
    record.last_check_ok = ok
    record.last_check_error = error[:500]
    session.flush()


def delete_connection(session: Session, connection_id: str) -> None:
    session.delete(get_connection(session, connection_id))


def list_datasets(
    session: Session,
    *,
    only_enabled: bool = False,
    uploaded_only: bool = False,
    include_internal: bool = False,
) -> list[DatasetSpec]:

    statement = select(TableAsset).order_by(TableAsset.id)
    if not include_internal:
        statement = statement.where(TableAsset.origin == "shared")
    if only_enabled:
        statement = statement.where(TableAsset.enabled.is_(True))
    if uploaded_only:
        statement = statement.where(
            or_(
                TableAsset.id.in_(
                    select(LandingJob.dataset_id).where(LandingJob.source == "upload").distinct()
                ),
                TableAsset.uploads_allowed.is_(True),
            )
        )
    return [dataset_spec(record) for record in session.scalars(statement)]


def get_dataset(session: Session, dataset_id: str) -> DatasetSpec:
    return dataset_spec(_require_dataset(session, dataset_id))


def dataset_exists(session: Session, dataset_id: str) -> bool:
    record = session.get(TableAsset, dataset_id)
    return record is not None and record.tenant_id == session.info.get("tenant_id", "default")


def save_dataset(session: Session, spec: DatasetSpec, *, create_only: bool = False) -> TableAsset:
    record = None if create_only else session.get(TableAsset, spec.id)
    if record is not None:
        lost = {str(c.get("column")) for c in record.columns or []} - {
            c.column for c in spec.columns
        }
        rules = row_policies_on(session, {record.id: lost} if lost else {})
        if rules:
            mine = [r.name for r in rules if r.space_id == record.space_id]
            others = len(rules) - len(mine)
            raise ConflictError(
                f"表 {record.name or record.id} 去掉的列「{'、'.join(sorted(lost))}」"
                "还被行权限规则用着："
                + "、".join(f"「{n}」" for n in mine)
                + (f"{'，另有' if mine else ''} {others} 条别的空间的规则" if others else "")
                + "。先把规则换到别的列或别的权限表"
            )
    if record is None:
        record = TableAsset(
            id=spec.id, created_by=session.info.get("actor_id", "system"), revision=0
        )
        session.add(record)
    record.name = spec.name
    record.description = spec.description
    record.knowledge = spec.knowledge
    record.value_labels = spec.value_labels
    record.localizations = {
        k: v.model_dump(mode="json", exclude_none=True) for k, v in spec.localizations.items()
    }
    record.folder_id = spec.folder_id
    record.tags = spec.tags
    record.owner_id = spec.owner_id
    record.space_id = spec.space_id
    record.updated_by = session.info.get("actor_id", "system")
    record.revision = (record.revision or 0) + 1
    record.table_name = spec.table
    record.primary_key = list(spec.primary_key)
    record.columns = [c.model_dump(mode="json") for c in spec.columns]
    record.retention = spec.retention.model_dump(mode="json")
    record.enabled = spec.enabled
    record.uploads_allowed = spec.uploads
    record.updated_at = datetime.now(timezone.utc)
    session.flush()
    return record


def row_policies_on(
    session: Session, gone: Mapping[str, set[str] | None], *, lock: bool = True
) -> list[RowPolicy]:

    if not gone:
        return []
    ids = sorted(gone)
    if lock:
        session.execute(
            select(TableAsset.id)
            .where(TableAsset.id.in_(ids))
            .order_by(TableAsset.id)
            .with_for_update()
        )
    rules = session.scalars(
        select(RowPolicy)
        .where(RowPolicy.dataset_id.in_(ids))
        .order_by(RowPolicy.name, RowPolicy.id)
    ).all()
    return [
        r
        for r in rules
        if (cols := gone[r.dataset_id]) is None or {r.user_column, r.value_column} & cols
    ]


def share_dataset(session: Session, dataset_id: str) -> TableAsset:

    record = _require_dataset(session, dataset_id)

    record.origin = "shared"
    record.owner_dataset_id = None
    session.flush()
    return record


def delete_dataset(session: Session, dataset_id: str) -> None:
    from modules.data_platform import version_references

    record = _require_dataset(session, dataset_id)
    version_references.lock_versions(session, [dataset_id])
    version_references.release_orphans(session, dataset_id)
    now = datetime.now(timezone.utc)
    if version_references.protected(session, dataset_id, now=now):
        who = version_references.holders(session, dataset_id, now=now)
        raise ConflictError(f"数据集仍有版本被引用，不能删除配置：{'；'.join(who)}")
    session.delete(record)


def delete_internal_assets(
    session: Session, owner_dataset_id: str, *, ignore: Collection[str] = ()
) -> None:

    from modules.data_platform import version_references

    assets = list(
        session.scalars(
            select(TableAsset).where(
                TableAsset.origin == "dataset_internal",
                TableAsset.owner_dataset_id == owner_dataset_id,
            )
        )
    )
    if not assets:
        return
    asset_ids = [asset.id for asset in assets]
    version_references.lock_versions(session, asset_ids)
    now = datetime.now(timezone.utc)
    pinned = sorted(
        asset_id
        for asset_id in asset_ids
        if version_references.protected(session, asset_id, now=now, ignore=ignore)
    )
    if pinned:
        who = list(
            dict.fromkeys(
                holder
                for asset_id in pinned
                for holder in version_references.holders(session, asset_id, now=now, ignore=ignore)
                if not holder.startswith("等共 ")
            )
        )
        shown = who[:5] + ([f"等共 {len(who)} 处"] if len(who) > 5 else [])
        raise ConflictError(
            f"数据集的表还有版本被引用，不能删除：{'；'.join(shown)}（表 {', '.join(pinned)}）"
        )
    for asset in assets:
        session.delete(asset)


def _require_dataset(session: Session, dataset_id: str) -> TableAsset:
    record = session.get(TableAsset, dataset_id)
    if record is None or record.tenant_id != session.info.get("tenant_id", "default"):
        raise not_found(ErrorCode.DATASET_NOT_FOUND, f"数据集不存在: {dataset_id}")
    return record


def dataset_spec(record: TableAsset) -> DatasetSpec:
    return DatasetSpec.model_validate(
        {
            "id": record.id,
            "name": record.name,
            "description": record.description,
            "knowledge": record.knowledge or "",
            "value_labels": record.value_labels or {},
            "localizations": record.localizations or {},
            "folder_id": record.folder_id,
            "tags": record.tags or [],
            "owner_id": record.owner_id,
            "space_id": record.space_id,
            "table": record.table_name,
            "primary_key": record.primary_key,
            "columns": record.columns,
            "retention": record.retention,
            "enabled": record.enabled,
            "uploads": record.uploads_allowed,
            "origin": record.origin,
            "owner_dataset_id": record.owner_dataset_id,
        }
    )


__all__ = [
    "connection_spec",
    "dataset_exists",
    "dataset_spec",
    "delete_connection",
    "delete_dataset",
    "find_connection",
    "get_connection",
    "get_dataset",
    "list_connections",
    "list_datasets",
    "record_check",
    "save_connection",
    "save_dataset",
]
