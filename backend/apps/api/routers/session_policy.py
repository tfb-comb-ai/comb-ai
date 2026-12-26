from fastapi import APIRouter, Depends

from apps.api.deps import AdminDep, SessionDep
from contracts.errors import ForbiddenError
from contracts.session_policy import SessionPolicyOut, SessionPolicySave
from contracts.signup import SignupPolicyOut, SignupPolicySave
from modules.governance import session_policy, signup
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/admin/session-policy", tags=["admin"])

_FIELDS = {"session_idle_days", "session_max_days"}


@router.get("", response_model=SessionPolicyOut)
def get_policy(session: SessionDep, admin: AdminDep) -> SessionPolicyOut:
    return session_policy.get(session)


@router.put("", response_model=SessionPolicyOut)
def put_policy(
    payload: SessionPolicySave, session: SessionDep, admin: AdminDep
) -> SessionPolicyOut:
    before, after = session_policy.save(session, payload, actor=admin.actor_id or "")
    audit_record(
        session,
        actor=admin,
        action="session_policy.update",
        resource="global",
        detail={
            "before": before.model_dump(include=_FIELDS),
            "after": after.model_dump(include=_FIELDS),
        },
    )
    return after


def _platform_admin(admin: AdminDep) -> None:

    if admin.tenant_id != signup.TENANT:
        raise ForbiddenError("该操作需要管理员权限", message_key="errors.adminRequired")


signup_router = APIRouter(
    prefix="/admin/signup-policy", tags=["admin"], dependencies=[Depends(_platform_admin)]
)


@signup_router.get("", response_model=SignupPolicyOut)
def get_signup(session: SessionDep, admin: AdminDep) -> SignupPolicyOut:
    return signup.get(session)


def _versions(policy: SignupPolicyOut) -> dict[str, str]:

    return {"terms": policy.terms.version, "privacy": policy.privacy.version}


@signup_router.put("", response_model=SignupPolicyOut)
def put_signup(payload: SignupPolicySave, session: SessionDep, admin: AdminDep) -> SignupPolicyOut:
    before, after = signup.save(session, payload, actor=admin.actor_id or "")

    fields = {
        "enabled",
        "domain_restricted",
        "domains",
        "turnstile_enabled",
        "turnstile_site_key",
        "turnstile_secret_set",
        "legal_reconsent",
        "llm_daily_tokens",
        "llm_total_daily_tokens",
    }
    audit_record(
        session,
        actor=admin,
        action="signup_policy.update",
        resource="global",
        detail={
            "before": before.model_dump(include=fields) | {"legal": _versions(before)},
            "after": after.model_dump(include=fields) | {"legal": _versions(after)},
        },
    )
    return after
