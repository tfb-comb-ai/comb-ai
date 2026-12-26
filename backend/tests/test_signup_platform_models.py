from uuid import uuid4

import pytest

from contracts.errors import ForbiddenError
from db.models import AppUser, ExportJobRecord, Metric, SemanticModel
from modules.cube_gateway.execution import _authorize_model
from modules.governance import cube_context
from modules.governance.authorization import has_resource
from modules.governance.metric_center import Access
from modules.governance.tokens import Principal
from tests import test_flow_execution_identity as base

engine = base.engine
session = base.session

pytestmark = pytest.mark.integration


def _user(session, *, role: str = "viewer", signup: bool = False) -> Principal:
    user = AppUser(code="su-" + uuid4().hex[:12], role=role, enabled=True, self_signup=signup)
    session.add(user)
    session.flush()
    return Principal(actor_type="user", actor_id=user.id, role=role)


def _platform_model(session) -> SemanticModel:
    model = SemanticModel(
        id="platform_model_" + uuid4().hex[:10], space_id=None, draft={"name": "p"}, revision=1
    )
    session.add(model)
    session.flush()
    return model


def _export(principal: Principal, model: SemanticModel) -> ExportJobRecord:
    return ExportJobRecord(
        id=str(uuid4()),
        tenant_id="default",
        actor_type="user",
        requested_by=principal.actor_id,
        query={"model_id": model.id},
    )


def test_signup_account_cannot_reach_platform_model(session):
    model = _platform_model(session)
    signup = _user(session, signup=True)
    for action in ("view", "use", "export"):
        assert not has_resource(session, signup, "model", model.id, action)

    cube_context.bind(session, signup)
    with pytest.raises(ForbiddenError):
        _authorize_model(session, model)
    with pytest.raises(ForbiddenError):
        cube_context.authorize_internal_model(
            session, tenant="default", actor=signup.actor_id, actor_type="user", model_id=model.id
        )
    with pytest.raises(ForbiddenError):
        cube_context.authorize_export(session, signup, _export(signup, model))


@pytest.mark.parametrize("role", ["viewer", "admin"])
def test_other_accounts_unchanged(session, role):
    model = _platform_model(session)
    who = _user(session, role=role)
    for action in ("view", "use", "export"):
        assert has_resource(session, who, "model", model.id, action)
    cube_context.bind(session, who)
    _authorize_model(session, model)
    cube_context.authorize_internal_model(
        session, tenant="default", actor=who.actor_id, actor_type="user", model_id=model.id
    )
    cube_context.authorize_export(session, who, _export(who, model))


def test_signup_account_promoted_to_admin_is_allowed(session):

    model = _platform_model(session)
    who = _user(session, role="admin", signup=True)
    assert has_resource(session, who, "model", model.id, "use")


def test_platform_metrics_hidden_from_signup_accounts(session):
    model = _platform_model(session)
    metric = Metric(model_id=model.id, space_id=None, sensitivity="internal")
    assert not Access(session, _user(session, signup=True)).visible(metric)
    assert Access(session, _user(session)).visible(metric)
