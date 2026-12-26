from __future__ import annotations

import hashlib
import json
from collections.abc import Collection
from datetime import datetime, timezone
from typing import Literal

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.asset import DatasetCollectionReference
from contracts.dataset_collection import (
    DatasetCollectionDraft,
    DatasetCollectionRecord,
    SqlSource,
)
from contracts.errors import ConflictError, ErrorCode, not_found
from db.models import (
    CollectionJob,
    CollectionOutput,
    CollectionReference,
    CollectionRevision,
    CollectionSnapshot,
    DataConnection,
    DatasetCollection,
    SemanticModel,
)


def unreachable_sources(session: Session, draft: DatasetCollectionDraft) -> dict[str, str]:

    from modules.data_platform.collection_plan import upstreams

    wanted = {
        cid
        for table in draft.tables
        if isinstance(table.source, SqlSource)
        for cid in table.source.connection_ids
    }
    present = (
        set(
            session.scalars(
                select(DataConnection.id).where(
                    DataConnection.id.in_(wanted),
                    DataConnection.tenant_id == session.info.get("tenant_id", "default"),
                    DataConnection.deleted_at.is_(None),
                )
            )
        )
        if wanted
        else set()
    )
    gone: dict[str, str] = {}
    for table in draft.tables:
        if isinstance(table.source, SqlSource):
            missing = sorted(table.source.connection_ids - present)
            if missing:
                gone[table.id] = f"数据源连接 {'、'.join(missing)} 在这个环境里没有"

    refs = {t.id for t in draft.tables if t.storage_mode != "materialized"}
    grew = True
    while grew:
        grew = False
        for table in draft.tables:
            if table.id in gone:
                continue
            upstream = next((u for u in upstreams(table) if u in gone and u in refs), None)
            if upstream:
                gone[table.id] = gone[upstream]
                grew = True
    return gone


def get_collection(session: Session, collection_id: str) -> DatasetCollectionRecord:
    record = _require(session, collection_id)
    return DatasetCollectionRecord(
        draft=DatasetCollectionDraft.model_validate(record.draft),
        draft_revision=record.draft_revision,
        published_revision=record.published_revision,
    )


def save_draft(
    session: Session, draft: DatasetCollectionDraft, *, expected_revision: int
) -> DatasetCollection:
    actor = session.info.get("actor_id", "system")
    tenant = session.info.get("tenant_id", "default")
    from modules.data_platform.collection_revisions import output_for

    entries = []
    for entry in draft.tables:
        if entry.storage_mode == "query_ref":
            entry = entry.model_copy(update={"readiness": "ready"})
        else:
            has_output = session.scalars(
                select(CollectionOutput)
                .where(
                    CollectionOutput.collection_id == draft.id,
                    CollectionOutput.table_id == entry.id,
                )
                .limit(1)
            ).first()
            matching = output_for(session, draft.id, expected_revision + 1, entry.id, entry=entry)
            entry = entry.model_copy(
                update={
                    "readiness": "ready"
                    if matching
                    else "stale"
                    if has_output
                    else "never_refreshed"
                }
            )
        entries.append(entry)
    draft = draft.model_copy(update={"tables": entries})
    payload = draft.model_dump(mode="json")
    now = datetime.now(timezone.utc)

    if expected_revision == 0:
        saved_id = session.execute(
            insert(DatasetCollection)
            .values(
                id=draft.id,
                tenant_id=tenant,
                draft=payload,
                draft_revision=1,
                space_id=draft.space_id,
                created_by=actor,
                updated_by=actor,
                updated_at=now,
            )
            .on_conflict_do_nothing(index_elements=["id"])
            .returning(DatasetCollection.id)
        ).scalar_one_or_none()
        if saved_id is None:
            raise ConflictError(
                f"集合 {draft.id} 已存在，expected_revision 应为它当前的修订号，不是 0"
            )
    else:
        saved_id = session.execute(
            update(DatasetCollection)
            .where(
                DatasetCollection.id == draft.id,
                DatasetCollection.draft_revision == expected_revision,
            )
            .values(
                draft=payload,
                draft_revision=expected_revision + 1,
                space_id=draft.space_id,
                updated_by=actor,
                updated_at=now,
            )
            .returning(DatasetCollection.id)
        ).scalar_one_or_none()
        if saved_id is None:
            raise ConflictError(
                f"集合 {draft.id} 已被改到别的版本，你手上是第 {expected_revision} 版。"
                "请重新拉取后再改。"
            )

    session.flush()

    record = session.get(DatasetCollection, draft.id, populate_existing=True)
    if record is None:  # pragma: no cover - 刚在同一事务里写入
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"集合不存在: {draft.id}")
    return record


def definition_fingerprint(draft: DatasetCollectionDraft) -> str:

    payload = [
        {
            "id": t.id,
            "source": t.source.model_dump(mode="json"),
            "prep_steps": [s.model_dump(mode="json") for s in t.prep_steps],
            "grain": list(t.grain),
            "storage_mode": t.storage_mode,
        }
        for t in draft.tables
    ]
    text = json.dumps(payload, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def delete_collection(
    session: Session, collection_id: str, *, ignore: Collection[str] = ()
) -> None:

    from modules.data_platform import repository

    record = session.scalar(
        select(DatasetCollection)
        .where(DatasetCollection.id == collection_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if record is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "集合不存在")

    holders = session.scalars(
        select(SemanticModel.id)
        .join(
            CollectionReference,
            CollectionReference.owner_id == SemanticModel.published_artifact_id,
        )
        .where(
            CollectionReference.collection_id == collection_id,
            SemanticModel.deleted_at.is_(None),
        )
        .distinct()
    ).all()
    if holders:
        raise ConflictError(
            f"数据集 {collection_id} 还被线上的模型用着：{'、'.join(sorted(holders))}，"
            "先把模型改绑到别的数据集再删"
        )
    if session.scalars(
        select(CollectionJob)
        .where(
            CollectionJob.collection_id == collection_id,
            CollectionJob.status.in_(["queued", "running"]),
        )
        .limit(1)
    ).first():
        raise ConflictError("数据集有未结束作业，请完成后再删除")
    from modules.data_platform import version_references

    for output in session.scalars(
        select(CollectionOutput).where(CollectionOutput.collection_id == collection_id)
    ):
        version_references.release(session, kind="collection_output", owner_id=output.job_id)

    for job_id in session.scalars(
        select(CollectionJob.id).where(CollectionJob.collection_id == collection_id)
    ).all():
        version_references.release(session, kind="collection_job", owner_id=job_id)
    repository.delete_internal_assets(session, collection_id, ignore=ignore)
    session.execute(delete(CollectionOutput).where(CollectionOutput.collection_id == collection_id))
    session.execute(
        delete(CollectionRevision).where(CollectionRevision.collection_id == collection_id)
    )

    session.execute(
        delete(CollectionSnapshot).where(CollectionSnapshot.collection_id == collection_id)
    )

    session.execute(delete(CollectionJob).where(CollectionJob.collection_id == collection_id))
    session.delete(record)


def _require(session: Session, collection_id: str) -> DatasetCollection:
    record = session.get(DatasetCollection, collection_id)
    if record is None:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, f"集合不存在: {collection_id}")
    return record


def asset_references(
    session: Session, asset_id: str, *, reachable: set[str]
) -> list[DatasetCollectionReference]:

    records = {
        record.id: record
        for record in session.scalars(
            select(DatasetCollection)
            .where(
                DatasetCollection.deleted_at.is_(None),
                DatasetCollection.space_id.is_(None) | DatasetCollection.space_id.in_(reachable),
            )
            .order_by(DatasetCollection.id)
        )
    }
    result: list[DatasetCollectionReference] = []

    def collect(
        record: DatasetCollection,
        definition: dict,
        revision: int,
        stage: Literal["draft", "published", "historical"],
    ) -> None:
        draft = DatasetCollectionDraft.model_validate(definition)
        for entry in draft.tables:
            source = entry.source
            kind: Literal["table_asset", "sql_input"]
            if source.kind == "table_asset" and source.table_asset_id == asset_id:
                kind = "table_asset"
            elif source.kind in ("sql", "python") and any(
                item.table_asset_id == asset_id for item in source.inputs
            ):
                kind = "sql_input"
            else:
                continue
            result.append(
                DatasetCollectionReference(
                    collection_id=record.id,
                    collection_name=record.draft["name"],
                    table_id=entry.id,
                    table_name=entry.name,
                    reference_kind=kind,
                    stage=stage,
                    revision=revision,
                )
            )

    for record in records.values():
        collect(record, record.draft, record.draft_revision, "draft")
        if record.published_revision is not None and record.published_draft is not None:
            collect(record, record.published_draft, record.published_revision, "published")
    if records:
        for revision in session.scalars(
            select(CollectionRevision)
            .where(CollectionRevision.collection_id.in_(records))
            .order_by(CollectionRevision.collection_id, CollectionRevision.revision.desc())
        ):
            record = records[revision.collection_id]
            current = revision.revision == record.published_revision
            if current and record.published_draft is not None:
                continue
            collect(
                record,
                revision.definition,
                revision.revision,
                "published" if current else "historical",
            )
    return result
