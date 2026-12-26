from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import insert

from apps.api.deps import get_session
from apps.api.main import create_app
from db.authorization_models import ResourcePolicy, SpaceMemberRole, SpaceRole
from db.models import SemanticModel
from db.space_models import SpaceMember
from modules.governance import row_policy
from modules.governance.tokens import issue_token
from tests import test_row_policy_values as base
from tests.test_row_policy_decision import artifact
from tests.test_row_policy_values import TENANT, Env

env = base.env

pytestmark = pytest.mark.integration


@pytest.fixture
def api(env: Env):  # noqa: F811
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    with TestClient(app) as client:
        yield client


def headers(env: Env, who: str, tenant: str = TENANT) -> dict[str, str]:
    token = issue_token(
        actor_type="user", actor_id=env.users[who].id, role="viewer", tenant_id=tenant
    )
    return {"Authorization": f"Bearer {token}"}


def allow(env: Env, who: str, actions: list[str]) -> None:

    user = env.users[who].id
    if env.s.get(SpaceMember, (env.space.id, user)) is None:
        env.s.add(SpaceMember(space_id=env.space.id, user_id=user, actions=[]))
        env.s.flush()
    role = SpaceRole(
        space_id=env.space.id, id=f"role_{uuid4().hex[:8]}", name=f"r{who}", actions=actions
    )
    env.s.add(role)
    env.s.flush()
    env.s.add(SpaceMemberRole(space_id=env.space.id, user_id=user, role_id=role.id))
    env.s.flush()


def publish_model(env: Env, choice: dict | None) -> str:

    built = artifact(env, choice)
    model = env.s.get(SemanticModel, f"m_{env.tag}")
    model.space_id = env.space.id
    model.published_artifact_id = built.id
    env.s.flush()
    return model.id


def scope(api: TestClient, env: Env, who: str, models: list[str], space: str | None = None):
    return api.post(
        f"/api/v1/spaces/{space or env.space.id}/data-scope",
        json={"model_ids": models},
        headers=headers(env, who),
    )


def restricted(env: Env) -> str:
    return publish_model(env, {"policy_id": env.policy().id, "member": "company.id"})


def test_same_row_policy_values_give_the_same_fingerprint(env: Env, api: TestClient) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "C1")])
    model = restricted(env)
    for who in ("zhang", "li"):
        allow(env, who, ["models.use"])
    a = scope(api, env, "zhang", [model])
    b = scope(api, env, "li", [model])
    assert a.status_code == b.status_code == 200, (a.text, b.text)
    fingerprint = a.json()["scopes"][model]
    assert fingerprint and fingerprint not in ("all",) and len(fingerprint) == 64
    assert b.json()["scopes"][model] == fingerprint


def test_narrower_values_give_a_different_fingerprint(env: Env, api: TestClient) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "C1"), (f"lisi{t}", "C2")])
    model = restricted(env)
    for who in ("zhang", "li"):
        allow(env, who, ["models.use"])
    narrow = scope(api, env, "zhang", [model]).json()["scopes"][model]
    wide = scope(api, env, "li", [model]).json()["scopes"][model]
    assert narrow and wide and narrow != wide


def test_model_without_policy_is_all(env: Env, api: TestClient) -> None:
    allow(env, "zhang", ["models.use"])
    unrestricted = publish_model(env, None)
    assert scope(api, env, "zhang", [unrestricted]).json()["scopes"] == {unrestricted: "all"}


def test_a_star_row_means_all(env: Env, api: TestClient) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "*")])
    allow(env, "zhang", ["models.use"])
    model = restricted(env)
    assert scope(api, env, "zhang", [model]).json()["scopes"] == {model: "all"}


def test_no_use_permission_is_none(env: Env, api: TestClient) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    model = restricted(env)
    allow(env, "zhang", ["reports.view"])

    env.s.add(ResourcePolicy(space_id=env.space.id, kind="model", resource_id=model, inherit=False))
    env.s.flush()
    assert scope(api, env, "zhang", [model]).json()["scopes"] == {model: None}


def test_empty_values_is_none(env: Env, api: TestClient) -> None:

    t = env.tag
    env.publish([(f"lisi{t}", "C1")])
    allow(env, "zhang", ["models.use"])
    model = restricted(env)
    assert scope(api, env, "zhang", [model]).json()["scopes"] == {model: None}


def test_a_deleted_policy_or_unpublished_model_is_none(env: Env, api: TestClient) -> None:
    allow(env, "zhang", ["models.use"])
    gone = publish_model(env, {"policy_id": "rp_deleted", "member": "company.id"})
    assert scope(api, env, "zhang", [gone]).json()["scopes"] == {gone: None}
    env.s.get(SemanticModel, gone).published_artifact_id = None
    env.s.flush()
    assert scope(api, env, "zhang", [gone]).json()["scopes"] == {gone: None}


def test_the_fingerprint_changes_when_the_policy_values_change(env: Env, api: TestClient) -> None:

    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    allow(env, "zhang", ["models.use"])
    model = restricted(env)
    before = scope(api, env, "zhang", [model]).json()["scopes"][model]
    env.publish([(f"zhangsan{t}", "C2")])
    after = scope(api, env, "zhang", [model]).json()["scopes"][model]
    assert before and after and before != after


def test_the_member_is_part_of_the_fingerprint(env: Env) -> None:

    t = env.tag
    env.publish([(f"zhangsan{t}", "C1")])
    policy = env.policy()
    by_id = publish_model(env, {"policy_id": policy.id, "member": "company.id"})
    one = row_policy.scope_fingerprint(
        env.s, tenant=TENANT, actor=env.users["zhang"].id, actor_type="user", model_id=by_id
    )
    by_name = publish_model(env, {"policy_id": policy.id, "member": "company.name"})
    two = row_policy.scope_fingerprint(
        env.s, tenant=TENANT, actor=env.users["zhang"].id, actor_type="user", model_id=by_name
    )
    assert one and two and one != two


def test_unreadable_space_is_404(env: Env, api: TestClient) -> None:
    model = publish_model(env, None)
    assert scope(api, env, "li", [model]).status_code == 404
    assert scope(api, env, "zhang", [model], space=str(uuid4())).status_code == 404


def test_other_tenants_model_is_none(env: Env, api: TestClient) -> None:
    allow(env, "zhang", ["models.use"])
    foreign = f"foreign_{env.tag}"

    env.s.connection().execute(
        insert(SemanticModel.__table__).values(
            id=foreign, tenant_id="other_tenant", draft={"name": "x"}, revision=1
        )
    )
    assert scope(api, env, "zhang", [foreign]).json()["scopes"] == {foreign: None}


def test_the_request_only_asks_about_the_caller(env: Env, api: TestClient) -> None:

    allow(env, "zhang", ["models.use"])
    probe = api.post(
        f"/api/v1/spaces/{env.space.id}/data-scope",
        json={"model_ids": ["m"], "actor": env.users["li"].id},
        headers=headers(env, "zhang"),
    )
    assert probe.status_code == 422
    for body in ({"model_ids": []}, {"model_ids": [f"m{i}" for i in range(51)]}):
        refused = api.post(
            f"/api/v1/spaces/{env.space.id}/data-scope", json=body, headers=headers(env, "zhang")
        )
        assert refused.status_code == 422


def test_the_function_itself_refuses_a_model_of_another_tenant(env: Env) -> None:

    built = artifact(env, None)
    foreign = f"foreign2_{env.tag}"
    env.s.connection().execute(
        insert(SemanticModel.__table__).values(
            id=foreign,
            tenant_id="other_tenant",
            draft={"name": "x"},
            revision=1,
            published_artifact_id=built.id,
        )
    )
    own = publish_model(env, None)
    ask = lambda model: row_policy.scope_fingerprint(  # noqa: E731
        env.s, tenant=TENANT, actor=env.users["zhang"].id, actor_type="user", model_id=model
    )
    assert ask(own) == "all"
    assert ask(foreign) is None
