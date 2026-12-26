from fastapi import APIRouter

from apps.api.deps import AdminDep, PrincipalDep, SessionDep
from contracts.analytics import AnalyticsOut, AnalyticsPublic, AnalyticsSave
from modules.governance import analytics
from modules.governance.audit import record as audit_record

router = APIRouter(tags=["admin"])


@router.get("/admin/analytics", response_model=AnalyticsOut)
def get_settings(session: SessionDep, admin: AdminDep) -> AnalyticsOut:
    return analytics.get(session)


@router.put("/admin/analytics", response_model=AnalyticsOut)
def put_settings(payload: AnalyticsSave, session: SessionDep, admin: AdminDep) -> AnalyticsOut:
    before, after = analytics.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="analytics.update",
        resource="global",
        detail={"before": analytics.audit_view(before), "after": analytics.audit_view(after)},
    )
    return after


@router.get("/analytics/config", response_model=AnalyticsPublic, response_model_exclude_none=True)
def get_public(session: SessionDep, principal: PrincipalDep) -> AnalyticsPublic:
    return analytics.public(session)
