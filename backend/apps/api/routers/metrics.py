from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Query

from apps.api.deps import PrincipalDep, TenantSessionDep
from contracts.code import CodeApplyRecord
from contracts.metric_catalog import (
    CompareType,
    MetricCodeCheck,
    MetricCodeFile,
    MetricCodeProblem,
    MetricCodeSave,
    MetricDefinitionDiff,
    MetricDomainOut,
    MetricDomainSave,
    MetricFeature,
    MetricKind,
    MetricOwnerHandover,
    MetricPatch,
    MetricRegister,
    MetricRevisionOut,
    MetricStatus,
    MetricStatusChange,
    MetricSummary,
    MetricUsage,
    MetricView,
    UnregisteredMeasure,
    ValueType,
)
from contracts.space import SpacePerson
from modules.governance import metric_center, metric_code
from modules.governance.audit import record as audit_record

router = APIRouter(tags=["metrics"])


@router.get("/metrics", response_model=list[MetricSummary], summary="指标目录")
def list_metrics(
    session: TenantSessionDep,
    principal: PrincipalDep,
    q: Annotated[str, Query(max_length=100)] = "",
    status: MetricStatus | None = None,
    kind: MetricKind | None = None,
    domain: Annotated[str | None, Query(max_length=36)] = None,
    model: Annotated[str | None, Query(max_length=128)] = None,
    compare_type: CompareType | None = None,
    value_type: ValueType | None = None,
    featured: bool | None = None,
    lost: bool | None = None,
    space_id: Annotated[str | None, Query(max_length=36)] = None,
) -> list[MetricSummary]:
    return metric_center.list_metrics(
        session,
        principal,
        q=q,
        status=status,
        kind=kind,
        domain=domain,
        model=model,
        compare_type=compare_type,
        value_type=value_type,
        featured=featured,
        lost=lost,
        space_id=space_id,
    )


@router.get(
    "/metrics/unregistered", response_model=list[UnregisteredMeasure], summary="待登记的度量"
)
def unregistered(
    session: TenantSessionDep,
    principal: PrincipalDep,
    model: Annotated[str | None, Query(max_length=128)] = None,
    space_id: Annotated[str | None, Query(max_length=36)] = None,
) -> list[UnregisteredMeasure]:
    return metric_center.unregistered(session, principal, model, space_id)


@router.get("/metrics/people", response_model=list[SpacePerson], summary="选负责人 / 认证人")
def people(
    session: TenantSessionDep,
    principal: PrincipalDep,
    q: Annotated[str, Query(max_length=100)] = "",
    space_id: Annotated[str | None, Query(max_length=36)] = None,
) -> list[SpacePerson]:
    return metric_center.people(session, principal, q, space_id)


@router.post("/metrics", response_model=list[MetricView], summary="登记指标（可批量）")
def register(
    body: MetricRegister, session: TenantSessionDep, principal: PrincipalDep
) -> list[MetricView]:
    saved = metric_center.register(session, principal, body.items, body.reason)
    for item in saved:
        audit_record(session, actor=principal, action="metric.create", resource=item.id)
    return saved


@router.get("/metric-code/{model_id}", response_model=MetricCodeFile, summary="模型的指标目录文件")
def code_file(model_id: str, session: TenantSessionDep, principal: PrincipalDep) -> MetricCodeFile:
    return metric_code.get_file(session, principal, model_id)


@router.post(
    "/metric-code/{model_id}/check",
    response_model=list[MetricCodeProblem],
    summary="检查指标目录（不写任何东西）",
)
def code_check(
    model_id: str, body: MetricCodeCheck, session: TenantSessionDep, principal: PrincipalDep
) -> list[MetricCodeProblem]:
    return metric_code.check(session, principal, model_id, body.text)


@router.post(
    "/metric-code/{model_id}",
    response_model=CodeApplyRecord,
    summary="保存指标目录：能直接应用就应用，开了审批的空间提交审批",
)
def code_save(
    model_id: str, body: MetricCodeSave, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord:
    return metric_code.save(session, principal, model_id, body)


@router.post(
    "/metric-code/{model_id}/export",
    response_model=CodeApplyRecord | None,
    summary="首次同步：把库里的指标导出成这个模型的指标目录文件",
)
def code_export(
    model_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord | None:
    return metric_code.export(session, principal, model_id)


@router.get("/metrics/{metric_id}", response_model=MetricView, summary="指标详情")
def detail(metric_id: str, session: TenantSessionDep, principal: PrincipalDep) -> MetricView:
    return metric_center.view(session, principal, metric_id)


@router.patch("/metrics/{metric_id}", response_model=MetricView, summary="改口径等业务字段")
def patch(
    metric_id: str, body: MetricPatch, session: TenantSessionDep, principal: PrincipalDep
) -> MetricView:
    saved = metric_center.patch(session, principal, metric_id, body)
    audit_record(
        session,
        actor=principal,
        action="metric.update",
        resource=metric_id,
        detail={"reason": body.reason},
    )
    return saved


@router.post("/metrics/{metric_id}/status", response_model=MetricView, summary="认证 / 降级 / 废弃")
def change_status(
    metric_id: str, body: MetricStatusChange, session: TenantSessionDep, principal: PrincipalDep
) -> MetricView:
    saved = metric_center.change_status(session, principal, metric_id, body)
    audit_record(
        session,
        actor=principal,
        action="metric.status",
        resource=metric_id,
        detail={"to": body.to, "note": body.note},
    )
    return saved


@router.post(
    "/metrics/{metric_id}/featured", response_model=MetricView, summary="设 / 取消常用指标"
)
def set_featured(
    metric_id: str, body: MetricFeature, session: TenantSessionDep, principal: PrincipalDep
) -> MetricView:
    saved = metric_center.set_featured(session, principal, metric_id, body)
    audit_record(
        session,
        actor=principal,
        action="metric.featured",
        resource=metric_id,
        detail={"featured": body.featured, "note": body.note},
    )
    return saved


@router.post("/metrics/{metric_id}/owner", response_model=MetricView, summary="交接负责人")
def handover(
    metric_id: str, body: MetricOwnerHandover, session: TenantSessionDep, principal: PrincipalDep
) -> MetricView:
    saved = metric_center.handover(session, principal, metric_id, body)
    audit_record(
        session,
        actor=principal,
        action="metric.owner",
        resource=metric_id,
        detail={"owner_id": body.owner_id, "note": body.note},
    )
    return saved


@router.get("/metrics/{metric_id}/usage", response_model=MetricUsage, summary="被哪些报表使用")
def usage(metric_id: str, session: TenantSessionDep, principal: PrincipalDep) -> MetricUsage:
    return metric_center.usage(session, principal, metric_id)


@router.get(
    "/metrics/{metric_id}/definition",
    response_model=MetricDefinitionDiff,
    summary="认证时和现在的定义（治理页对比）",
)
def definition(
    metric_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> MetricDefinitionDiff:
    return metric_center.definition_diff(session, principal, metric_id)


@router.get(
    "/metrics/{metric_id}/revisions", response_model=list[MetricRevisionOut], summary="变更历史"
)
def revisions(
    metric_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[MetricRevisionOut]:
    return metric_center.revisions(session, principal, metric_id)


@router.get("/metric-domains", response_model=list[MetricDomainOut], summary="指标主题与认证人")
def domains(
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str | None, Query(max_length=36)] = None,
) -> list[MetricDomainOut]:
    return metric_center.domains(session, principal, space_id)


@router.put(
    "/metric-domains",
    response_model=list[MetricDomainOut],
    summary="保存主题树（带 space_id = 这个空间的，不带 = 平台级）",
)
def save_domains(
    body: MetricDomainSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
    space_id: Annotated[str | None, Query(max_length=36)] = None,
) -> list[MetricDomainOut]:
    saved = metric_center.save_domains(session, principal, body, space_id)
    audit_record(
        session,
        actor=principal,
        action="metric.domains",
        resource=space_id or "metric-domains",
        detail={"space_id": space_id},
    )
    return saved
