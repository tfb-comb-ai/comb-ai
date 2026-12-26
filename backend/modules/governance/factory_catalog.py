from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from contracts.asset import FactoryMetadata, FactoryReference
from db.models import (
    CollectionOutput,
    CubeModelArtifact,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    TableAsset,
    Workflow,
    WorkflowLandBinding,
    WorkflowVersion,
)
from db.report_models import LibraryEntry, ReportRevision
from db.space_models import SpacePerson
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal


def metadata(session: Session, principal: Principal) -> list[FactoryMetadata]:
    reachable = reachable_ids(session, principal)
    tables = session.scalars(
        select(TableAsset).where(TableAsset.space_id.is_(None) | TableAsset.space_id.in_(reachable))
    ).all()
    collections = session.scalars(
        select(DatasetCollection).where(
            DatasetCollection.space_id.is_(None) | DatasetCollection.space_id.in_(reachable)
        )
    ).all()
    models = session.scalars(
        select(SemanticModel).where(
            SemanticModel.space_id.is_(None) | SemanticModel.space_id.in_(reachable)
        )
    ).all()
    people = {
        key: value
        for key, value in session.execute(
            select(SpacePerson.user_id, SpacePerson.display_name).where(
                SpacePerson.tenant_id == principal.tenant_id
            )
        ).all()
    }
    data_times = {
        key: value
        for key, value in session.execute(
            select(DataVersion.source_id, func.max(DataVersion.created_at))
            .where(DataVersion.status == "ready")
            .group_by(DataVersion.source_id)
        ).all()
    }
    output_times = {
        key: value
        for key, value in session.execute(
            select(CollectionOutput.collection_id, func.max(CollectionOutput.created_at)).group_by(
                CollectionOutput.collection_id
            )
        ).all()
    }
    result: dict[tuple[str, str], FactoryMetadata] = {}
    for kind, rows in (("table", tables), ("collection", collections), ("model", models)):
        for row in rows:
            result[kind, row.id] = FactoryMetadata(
                kind=kind,
                id=row.id,
                created_at=row.created_at,
                updated_at=row.updated_at,
                created_by=row.created_by,
                updated_by=row.updated_by,
                created_by_name=people.get(row.created_by),
                updated_by_name=people.get(row.updated_by),
                data_updated_at=(
                    data_times.get(row.id)
                    if kind == "table"
                    else output_times.get(row.id)
                    if kind == "collection"
                    else None
                ),
            )

    def add(target_kind: str, target_id: str | None, reference: FactoryReference) -> None:
        target = result.get((target_kind, target_id or ""))
        if target is not None and reference not in target.references:
            target.references.append(reference)

    for collection in collections:
        for stage, definition in (
            ("draft", collection.draft),
            ("published", collection.published_draft),
        ):
            if not definition:
                continue
            for entry in definition.get("tables", []):
                source = entry.get("source", {})
                targets = (
                    [source.get("table_asset_id")]
                    if source.get("kind") == "table_asset"
                    else [item.get("table_asset_id") for item in source.get("inputs", [])]
                    if source.get("kind") == "sql"
                    else []
                )
                for target in targets:
                    add(
                        "table",
                        target,
                        FactoryReference(
                            kind="collection",
                            id=collection.id,
                            name=collection.draft["name"],
                            stage=stage,
                            detail=(
                                f"{entry.get('name', entry['id'])} · "
                                f"{'SQL 输入' if source.get('kind') == 'sql' else '数据来源'}"
                            ),
                        ),
                    )

    published_models = {
        key: value
        for key, value in session.execute(
            select(CubeModelArtifact.id, CubeModelArtifact.definition).where(
                CubeModelArtifact.id.in_(
                    [m.published_artifact_id for m in models if m.published_artifact_id]
                )
            )
        ).all()
    }
    for model in models:
        for stage, definition in (
            ("draft", model.draft),
            ("published", published_models.get(model.published_artifact_id)),
        ):
            if not definition:
                continue

            direct_refs = definition.get("direct_sources") or {}
            for cube, binding in definition.get("bindings", {}).items():
                ref = direct_refs.get(cube) or binding
                kind = "collection" if ref.get("collection_id") else "table"
                add(
                    kind,
                    ref.get("collection_id") or ref.get("dataset_id"),
                    FactoryReference(
                        kind="model",
                        id=model.id,
                        name=model.draft["name"],
                        stage=stage,
                        detail=f"模型绑定 · {cube}",
                    ),
                )

    reports = session.scalars(
        select(LibraryEntry).where(
            LibraryEntry.space_id.in_(reachable),
            LibraryEntry.deleted_at.is_(None),
            LibraryEntry.kind != "folder",
        )
    ).all()
    published_reports = {
        key: value
        for key, value in session.execute(
            select(ReportRevision.file_id, ReportRevision.document)
            .join(
                LibraryEntry,
                (LibraryEntry.id == ReportRevision.file_id)
                & (LibraryEntry.published_version == ReportRevision.version),
            )
            .where(LibraryEntry.id.in_([r.id for r in reports]))
        ).all()
    }
    for report in reports:
        for stage, document in (
            ("draft", report.document),
            ("published", published_reports.get(report.id)),
        ):
            if not document:
                continue

            binding = document.get("binding")
            if not binding:
                continue
            kind = "model" if binding.get("kind") == "cube" else "table"
            target = (
                binding.get("model", {}).get("id") if kind == "model" else binding.get("dataset_id")
            )
            add(
                kind,
                target,
                FactoryReference(
                    kind="report", id=report.id, name=report.name, stage=stage, detail="报表数据源"
                ),
            )

    workflows = {
        w.id: w
        for w in session.scalars(
            select(Workflow).where(Workflow.space_id.is_(None) | Workflow.space_id.in_(reachable))
        )
    }
    landing = {
        (b.workflow_id, b.node_id): b.dataset_id
        for b in session.scalars(
            select(WorkflowLandBinding).where(
                WorkflowLandBinding.tenant_id == principal.tenant_id,
                WorkflowLandBinding.workflow_id.in_(workflows),
            )
        )
    }
    for version in session.scalars(
        select(WorkflowVersion)
        .join(Workflow)
        .where(
            Workflow.id.in_(workflows),
            or_(
                WorkflowVersion.version == 0, WorkflowVersion.version == Workflow.published_version
            ),
        )
    ):
        stage = "draft" if version.version == 0 else "published"
        for node in version.graph.get("nodes", []):
            if node.get("kind") != "land":
                continue
            target = landing.get((version.workflow_id, node["id"])) or node.get("config", {}).get(
                "dataset_id"
            )
            add(
                "table",
                target,
                FactoryReference(
                    kind="workflow",
                    id=version.workflow_id,
                    name=workflows[version.workflow_id].name,
                    stage=stage,
                    detail=f"写入目标 · {node.get('label', node['id'])}",
                ),
            )
    return list(result.values())
