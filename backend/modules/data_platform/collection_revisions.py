from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry
from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    not_found,
)
from db.models import (
    CollectionOutput,
    CollectionRevision,
    CollectionSnapshot,
    DatasetCollection,
    TableAsset,
)
from modules.data_platform import version_references, versioning


def require_revision(session: Session, collection_id: str, revision: int) -> CollectionRevision:
    item = session.get(CollectionRevision, (collection_id, revision))
    if item is None:
        raise ConflictError("数据集准备修订不存在，请先发布并重新选择")
    return item


def check_access(
    session: Session, collection_id: str, reachable: set[str] | None
) -> DatasetCollection:
    collection = session.get(DatasetCollection, collection_id)
    if collection is None or (
        collection.space_id and (reachable is None or collection.space_id not in reachable)
    ):
        raise ForbiddenError("数据集不存在或不可访问")
    return collection


def calculation(entry: DatasetTableEntry) -> dict:

    return entry.model_dump(
        mode="json",
        include={"id", "source", "prep_steps", "columns", "grain", "storage_mode"},
        exclude={"columns": {"__all__": {"label", "description", "localizations"}}},
    )


def output_for(
    session: Session,
    collection_id: str,
    revision: int,
    table_id: str,
    version: str | None = None,
    *,
    entry: DatasetTableEntry | None = None,
) -> CollectionOutput | None:
    if entry is None:
        stored = session.get(CollectionRevision, (collection_id, revision))
        if stored:
            definition = DatasetCollectionDraft.model_validate(stored.definition)
            entry = next((t for t in definition.tables if t.id == table_id), None)
    query = select(CollectionOutput).where(
        CollectionOutput.collection_id == collection_id,
        CollectionOutput.revision <= revision,
        CollectionOutput.table_id == table_id,
    )
    if version:
        query = query.where(CollectionOutput.version_id == version)
    for output in session.scalars(
        query.order_by(CollectionOutput.created_at.desc(), CollectionOutput.job_id.desc())
    ):
        if output.revision == revision or (
            entry is not None
            and entry.source.kind != "sql"
            and calculation(entry)
            == calculation(DatasetTableEntry.model_validate(output.definition))
        ):
            return output
    return None


MAX_LISTED_TABLES = 20


def _table_label(entry: DatasetTableEntry) -> str:
    return f"{entry.id}（{entry.name}）" if entry.name and entry.name != entry.id else entry.id


def format_tables(tables: list[DatasetTableEntry], *, limit: int = MAX_LISTED_TABLES) -> str:
    shown = "、".join(_table_label(t) for t in tables[:limit])
    return shown + (f" 等 {len(tables)} 张" if len(tables) > limit else "")


def available_tables_summary(
    tables: list[DatasetTableEntry], *, limit: int = MAX_LISTED_TABLES
) -> str:
    available = [t for t in tables if t.availability == "available"]
    if not available:
        return "当前没有可用表"
    return f"可用表：{format_tables(available, limit=limit)}"


def _match_by_name(tables: list[DatasetTableEntry], table: str) -> DatasetTableEntry | None:
    exact = [t for t in tables if t.name == table]
    if len(exact) == 1:
        return exact[0]
    if len(exact) > 1:
        raise InvalidRequestError(
            f"数据集这一版里有多张名为 {table} 的表，请改用表编号：{format_tables(exact)}"
        )
    folded = table.strip().casefold()
    if not folded:
        return None
    matched = [t for t in tables if t.name.strip().casefold() == folded]
    if len(matched) == 1:
        return matched[0]
    if len(matched) > 1:
        raise InvalidRequestError(
            f"数据集这一版里有多张名为 {table} 的表，请改用表编号：{format_tables(matched)}"
        )
    return None


def revision_entry(
    session: Session,
    collection_id: str,
    revision: int,
    table_id: str,
    *,
    reachable: set[str] | None,
    match_name: bool = False,
) -> DatasetTableEntry:

    check_access(session, collection_id, reachable)
    definition = DatasetCollectionDraft.model_validate(
        require_revision(session, collection_id, revision).definition
    )
    entry = next((t for t in definition.tables if t.id == table_id), None)
    if entry is None and match_name:
        entry = _match_by_name(definition.tables, table_id)
    if entry is None:
        raise not_found(
            ErrorCode.DATASET_NOT_FOUND,
            f"数据集这一版里没有表 {table_id}；{available_tables_summary(definition.tables)}",
        )
    if entry.availability != "available":
        reason = entry.unavailable_reason.strip()
        detail = f"（{reason}）" if reason else ""
        raise ConflictError(
            f"数据集这一版的表 {entry.id} 不可用{detail}，请修正准备定义并发布新修订"
        )
    return entry


def resolve_entry(
    session: Session,
    collection_id: str,
    revision: int,
    table_id: str,
    *,
    reachable: set[str] | None,
    version: str | None = None,
) -> tuple[DatasetTableEntry, str, str]:
    collection = check_access(session, collection_id, reachable)
    entry = revision_entry(session, collection_id, revision, table_id, reachable=reachable)
    if entry.storage_mode == "materialized":
        from modules.data_platform import collection_snapshots

        found = collection_snapshots.resolve_table(
            session, collection_id, revision, table_id, version
        )
        if found is not None:
            return entry, found[0], found[1]

        has_snapshots = session.scalar(
            select(CollectionSnapshot.id)
            .where(
                CollectionSnapshot.collection_id == collection_id,
                CollectionSnapshot.definition_revision == revision,
            )
            .limit(1)
        )
        output = (
            None
            if has_snapshots and not version
            else output_for(session, collection_id, revision, table_id, version)
        )
        if output is None:
            raise ConflictError("该定义修订还没有可用的数据版本，请发布或刷新数据集")
        return (
            DatasetTableEntry.model_validate(output.definition),
            output.asset_id,
            output.version_id,
        )
    if entry.source.kind != "table_asset" or entry.prep_steps:
        raise ConflictError("该查询引用包含准备计算，请明确选择物化并刷新后用于建模")
    source_id = entry.source.table_asset_id
    asset = session.get(TableAsset, source_id)

    if (
        asset is None
        or (asset.space_id and asset.space_id != collection.space_id)
        or (asset.origin == "dataset_internal" and asset.owner_dataset_id != collection_id)
    ):
        raise ForbiddenError("表资产不存在或不可访问")
    if entry.grain and set(entry.grain) != set(asset.primary_key):
        raise ConflictError("自定义粒度需物化后用于建模，查询引用只沿用来源表主键")
    resolved = versioning.resolve_version(session, source_id, version)
    return entry, source_id, resolved.version_id


def keep_inputs(session: Session, inputs: dict, owner: str) -> None:
    pairs = [(source, version) for source, version in inputs.items() if version]
    version_references.acquire(session, pairs, kind="collection_job", owner_id=owner)
