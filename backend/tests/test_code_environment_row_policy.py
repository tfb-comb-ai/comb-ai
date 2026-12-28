from __future__ import annotations

from typing import Any

import pytest

from db.code_models import CodeDeployment
from db.models import SemanticModel
from db.row_policy_models import RowPolicy
from modules.codebase import instances
from modules.cube_gateway import registry
from modules.semantic_models import service as models
from tests.test_code_deploy import codes, dataset, model, request, run, ship
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)

pytestmark = pytest.mark.integration

RULES = ("rp_env_a", "rp_env_b")


@pytest.fixture
def env(deploy_env: Env, monkeypatch) -> Env:  # noqa: F811

    monkeypatch.setattr(models, "_check_rule", lambda *_a, **_k: None)
    monkeypatch.setattr(models, "probe_row_policy", lambda *_a, **_k: None)
    with deploy_env.factory.begin() as session:
        for rule in RULES:
            if session.get(RowPolicy, rule) is None:
                session.add(
                    RowPolicy(
                        id=rule,
                        tenant_id=deploy_env.tenant,
                        space_id=deploy_env.sid,
                        name=rule,
                        dataset_id="perm",
                        user_column="u",
                        value_column="v",
                        created_by="owner",
                        updated_by="owner",
                    )
                )
    yield deploy_env
    with deploy_env.factory.begin() as session:
        for rule in RULES:
            found = session.get(RowPolicy, rule)
            if found is not None:
                session.delete(found)


A = {"policy_id": "rp_env_a", "member": "orders.name"}
AB = {
    "rules": [
        {"policy_id": "rp_env_a", "member": "orders.name"},
        {"policy_id": "rp_env_b", "member": "orders.id"},
    ]
}
OPEN = {"unrestricted": True}


def environment(env: Env, name: str) -> dict[str, Any]:
    return next(e for e in env.ok("GET", "/environments") if e["name"] == name)


def choose(env: Env, name: str, choice: dict) -> dict[str, Any]:
    _, finance = codes(env)
    return env.ok(
        "PUT",
        f"/environments/{name}/row-policies",
        json={
            "row_policies": {finance: choice},
            "expected_revision": environment(env, name)["revision"],
        },
    )


def deploy_to(env: Env, name: str) -> CodeDeployment:
    if name == "production":
        done = run(env, request(env))
    else:
        row = env.ok("POST", f"/environments/{name}/deployments", admin=True, json={})
        done = run(env, row["id"])
    assert done.status == "succeeded", done.error
    return done


def live(env: Env, production: dict = OPEN) -> str:

    sales, finance = codes(env)
    if production != OPEN:
        choose(env, "production", production)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    deploy_to(env, "production")
    env.ok("POST", "/environments", json={"name": "test"})
    return finance


def own_id(env: Env) -> str:
    return instances.instance_id(env.tenant, "test", codes(env)[1])


def effective(env: Env, model_id: str) -> object:

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        artifact = registry.fetch(
            session, session.get(SemanticModel, model_id).published_artifact_id
        )
        return artifact.definition.get("row_policy")


def test_the_same_choice_inherits_and_is_marked_as_production(env: Env) -> None:
    finance = live(env)
    assert environment(env, "test")["row_policy_production"] is None, "从没部署过：不标"
    done = deploy_to(env, "test")
    assert f"model:{finance}" in done.state["inherited"]
    out = environment(env, "test")
    assert out["row_policy_production"] == [finance]
    assert out["row_policy_ineffective"] == []
    assert environment(env, "production")["row_policy_production"] is None


def test_a_different_choice_still_follows_production_and_says_so(env: Env) -> None:
    finance = live(env)
    deploy_to(env, "test")
    before = effective(env, finance)
    saved = choose(env, "test", A)
    assert saved["row_policy_ineffective"] == [finance], "保存时就说这个选择不会生效"
    assert saved["row_policy_production"] == [finance]
    after = environment(env, "test")
    assert after["row_policy_production"] == [finance], "保存之后标签不消失"
    assert after["row_policy_ineffective"] == [finance]
    done = deploy_to(env, "test")
    assert f"model:{finance}" in done.state["inherited"], "不另造实例"
    assert any(finance in item["message"] and "不会生效" in item["message"] for item in done.log)
    assert environment(env, "test")["row_policy_ineffective"] == [finance]
    with env.factory() as session:
        assert session.get(SemanticModel, own_id(env)) is None

    assert effective(env, finance) == before


def test_choosing_back_the_production_choice_clears_the_notice(env: Env) -> None:
    finance = live(env, A)
    deploy_to(env, "test")
    assert choose(env, "test", OPEN)["row_policy_ineffective"] == [finance]
    assert choose(env, "test", A)["row_policy_ineffective"] == []


def test_a_changed_model_has_its_own_instance_and_is_not_marked(env: Env) -> None:
    sales, finance = codes(env)
    live(env)
    choose(env, "test", A)
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    done = deploy_to(env, "test")
    assert f"model:{finance}" not in done.state["inherited"]
    out = environment(env, "test")
    assert out["row_policy_production"] == []
    assert out["row_policy_ineffective"] == []
    assert effective(env, own_id(env)) == {"policy_id": "rp_env_a", "member": "orders.name"}


def test_only_people_who_can_set_data_scope_see_it(env: Env) -> None:
    live(env)
    deploy_to(env, "test")
    test = next(e for e in env.ok("GET", "/environments", "reader") if e["name"] == "test")
    assert test["row_policy_production"] is None
    assert test["row_policy_ineffective"] is None


def test_saving_the_whole_environment_settings_also_says_so(env: Env) -> None:

    finance = live(env)
    deploy_to(env, "test")
    saved = env.ok(
        "PUT",
        "/environments/test",
        json={
            "row_policies": {finance: A},
            "expected_revision": environment(env, "test")["revision"],
        },
    )
    assert saved["row_policy_production"] == [finance]
    assert saved["row_policy_ineffective"] == [finance]


def test_a_model_without_a_choice_here_is_only_marked_as_production(env: Env) -> None:

    finance = live(env)
    env.ok(
        "PUT",
        "/environments/test/row-policies",
        json={"row_policies": {}, "expected_revision": environment(env, "test")["revision"]},
    )
    done = deploy_to(env, "test")
    assert f"model:{finance}" in done.state["inherited"]
    out = environment(env, "test")
    assert out["row_policy_production"] == [finance]
    assert out["row_policy_ineffective"] == []
    assert not any("不会生效" in item["message"] for item in done.log)


def test_reading_while_viewing_another_environment_finds_production_artifacts(env: Env) -> None:

    sales, finance = codes(env)
    live(env)
    alpha = env.ok("POST", "/environments", json={"name": "alpha"})
    env.ok("POST", "/environments", json={"name": "beta"})
    deploy_to(env, "beta")
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    done = deploy_to(env, "alpha")
    assert f"model:{finance}" not in done.state["inherited"]
    listed = env.client.get(
        f"/api/v1/spaces/{env.sid}/code/environments",
        headers=env.auth() | {"X-Shuzi-Environment": alpha["id"]},
    )
    assert listed.status_code == 200, listed.text
    beta = next(e for e in listed.json() if e["name"] == "beta")
    assert beta["row_policy_production"] == [finance]
    assert beta["row_policy_ineffective"] == []
