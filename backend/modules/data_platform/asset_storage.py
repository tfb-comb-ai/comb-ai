from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.asset import (
    AssetSourceRecord,
    AssetStorageOverview,
    AssetStoredVersion,
    AssetUpdateEntry,
)
from contracts.dataset_collection import DatasetTableEntry
from db.models import (
    CollectionOutput,
    CubeSnapshotPublication,
    DatasetCollection,
    DataVersion,
    LandingJob,
    TableAsset,
    Workflow,
    WorkflowLandBinding,
    WorkflowVersion,
)
from modules.data_platform.repository import get_dataset


def overview(session: Session, dataset_id: str, *, reachable: set[str]) -> AssetStorageOverview:
    spec = get_dataset(session, dataset_id)
    tenant = session.info.get("tenant_id", "default")
    versions = list(
        session.scalars(
            select(DataVersion)
            .where(
                DataVersion.source_id == dataset_id,
                DataVersion.status == "ready",
            )
            .order_by(DataVersion.created_at.desc(), DataVersion.version_id)
        )
    )
    publications = {
        p.version_id: p
        for p in session.scalars(
            select(CubeSnapshotPublication).where(
                CubeSnapshotPublication.source_id == dataset_id,
            )
        )
    }
    current = next((v for v in versions if v.is_current), None)
    sources: list[AssetSourceRecord] = []
    updates: dict[tuple[str, str], AssetUpdateEntry] = {}
    for output, collection in session.execute(
        select(CollectionOutput, DatasetCollection)
        .join(DatasetCollection, DatasetCollection.id == CollectionOutput.collection_id)
        .where(
            CollectionOutput.asset_id == dataset_id,
            DatasetCollection.space_id.is_(None) | DatasetCollection.space_id.in_(reachable),
        )
        .order_by(CollectionOutput.created_at.desc())
    ):
        updates[("collection", collection.id)] = AssetUpdateEntry(
            kind="collection",
            resource_id=collection.id,
            name=collection.draft["name"],
            detail="曾产出此表；在数据集准备流程中修改来源并重新发布、刷新。",
        )
        if current and output.version_id == current.version_id:
            entry = DatasetTableEntry.model_validate(output.definition)
            label = {
                "sql": "SQL 准备",
                "upload": "上传文件",
                "date_table": "日期生成",
                "table_asset": "表资产准备",
            }[entry.source.kind]
            source = AssetSourceRecord(
                kind="collection",
                resource_id=collection.id,
                name=collection.draft["name"],
                detail=f"{entry.name} · 准备修订 r{output.revision} · {label}；来源详情见数据集。",
            )
            if source not in sources:
                sources.append(source)
    if current:
        for job in session.scalars(
            select(LandingJob).where(
                LandingJob.dataset_id == dataset_id,
                LandingJob.version_id == current.version_id,
                LandingJob.status == "success",
            )
        ):
            if job.source in ("upload", "push"):
                sources.append(
                    AssetSourceRecord(
                        kind="upload" if job.source == "upload" else "push",
                        name=(job.file_name or "上传文件")
                        if job.source == "upload"
                        else "接口推送",
                        detail="当前版本的成功落地记录；不代表后续更新已配置。",
                    )
                )
    record = session.get(TableAsset, dataset_id)
    bound_nodes = (
        {
            (binding.workflow_id, binding.node_id)
            for binding in session.scalars(
                select(WorkflowLandBinding).where(
                    WorkflowLandBinding.tenant_id == tenant,
                    WorkflowLandBinding.dataset_id == dataset_id,
                    WorkflowLandBinding.asset_created_at == record.created_at,
                )
            )
        }
        if record
        else set()
    )

    for flow, definition in session.execute(
        select(Workflow, WorkflowVersion)
        .join(WorkflowVersion, WorkflowVersion.workflow_id == Workflow.id)
        .where(
            Workflow.space_id.is_(None) | Workflow.space_id.in_(reachable),
            (WorkflowVersion.version == 0)
            | (WorkflowVersion.version == Workflow.published_version),
        )
        .order_by(Workflow.id, WorkflowVersion.version.desc())
    ):
        if any(
            node.get("kind") == "land"
            and (
                node.get("config", {}).get("dataset_id") == dataset_id
                or (
                    (node.get("config", {}).get("new_table") or {}).get("id") == dataset_id
                    and (flow.id, node.get("id")) in bound_nodes
                )
            )
            for node in definition.graph.get("nodes", [])
        ):
            stage = "草稿" if definition.version == 0 else "已发布"
            key = ("workflow", flow.id)
            if key not in updates:
                updates[key] = AssetUpdateEntry(
                    kind="workflow",
                    resource_id=flow.id,
                    name=flow.name,
                    detail=(
                        f"{stage}配置了写入此表"
                        f"{'（工作流已停用）' if not flow.enabled else ''}；"
                        "不证明当前版本来自该流程。"
                    ),
                )
    return AssetStorageOverview(
        sources=sources,
        updates=list(updates.values()),
        versions=[
            AssetStoredVersion(
                version_id=v.version_id,
                created_at=v.created_at,
                is_current=v.is_current,
                row_count=v.row_counts.get(spec.table),
                query_copy_at=publications[v.version_id].created_at
                if v.version_id in publications and spec.table in publications[v.version_id].tables
                else None,
            )
            for v in versions
        ],
    )
