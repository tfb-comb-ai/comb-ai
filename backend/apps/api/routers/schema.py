from __future__ import annotations

from fastapi import APIRouter

from apps.api.deps import PrincipalDep, QueryServiceDep, TenantSessionDep
from contracts.semantic_model import SemanticModelMetadata
from modules.governance import metric_center

router = APIRouter(tags=["schema"])


@router.get(
    "/schema",
    response_model=SemanticModelMetadata,
    summary="读取授权后的语义模型元数据",
)
def describe_schema(
    model_id: str,
    session: TenantSessionDep,
    service: QueryServiceDep,
    principal: PrincipalDep,
    release_id: str | None = None,
    snapshot_set_id: str | None = None,
    view: str | None = None,
) -> SemanticModelMetadata:
    metadata = service.native_metadata(
        session,
        model_id,
        release_id=release_id,
        snapshot_set_id=snapshot_set_id,
        view=view,
    )

    badges = metric_center.badges(
        session, principal.tenant_id, model_id, metric_center.Access(session, principal)
    )

    metadata = metadata.model_copy(deep=True)
    for item in metadata.members:
        for measure in item.measures:
            measure.metric = badges.get((item.name, measure.name))
    return metadata
