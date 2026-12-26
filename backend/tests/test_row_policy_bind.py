from __future__ import annotations

import pytest
from sqlalchemy import select

from db.code_models import CodeDeployment
from db.models import AuditLog, SemanticModel
from tests.test_code_deploy import (
    _flow,
    codes,
    dataset,
    model,
    request,
    run,
    ship,
)
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)
from tests.test_factory_migration import (  # noqa: F401  pytest
    both,
    confirm,
    env,
    stage,
)

pytestmark = pytest.mark.integration

PATH = "/environments/production/row-policies"

BUILDS = [
    f"{module}.{action}"
    for module in ("reports", "models", "datasets", "tables", "workflows")
    for action in ("view", "create", "edit", "delete", "manage")
]


def grant(env: Env, user: str, actions: list[str]) -> None:  # noqa: F811

    created = env.client.post(
        f"/api/v1/spaces/{env.sid}/roles",
        headers=env.auth(),
        json={"name": f"角色-{user}", "actions": actions},
    )
    assert created.status_code == 201, created.text
    env.client.get("/api/v1/spaces", headers=env.auth(user))
    put = env.client.put(
        f"/api/v1/spaces/{env.sid}/members/{user}",
        headers=env.auth(),
        json={"actions": [], "role_ids": [created.json()["id"]]},
    )
    assert put.status_code == 200, put.text


def save(env: Env, user: str, choices: dict, revision: int | None = None):  # noqa: F811
    if revision is None:
        revision = env.ok("GET", "/environments")[0]["revision"]
    return env.call(
        "PUT", PATH, user, json={"row_policies": choices, "expected_revision": revision}
    )


def production(env: Env) -> dict:  # noqa: F811
    return env.ok("GET", "/environments")[0]


def test_bind_alone_is_enough_to_choose_a_models_data_scope(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    before = production(env)
    choices = {
        finance: {"unrestricted": True},
        "another_model": {"policy_id": "rp_1", "member": "orders.company"},
    }
    saved = save(env, "binder", choices)
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["row_policies"] == {
        finance: {"policy_id": None, "member": None, "unrestricted": True},
        "another_model": {"policy_id": "rp_1", "member": "orders.company", "unrestricted": False},
    }
    assert body["revision"] == before["revision"] + 1
    for field in ("auto_deploy", "connections", "uploads", "approvers", "separate_author"):
        assert body[field] == before[field], field
    assert production(env)["row_policies"] == body["row_policies"]
    with env.factory() as session:
        audit = session.scalars(
            select(AuditLog).where(
                AuditLog.action == "code.environment.row_policies",
                AuditLog.resource == before["id"],
            )
        ).one()
    assert audit.actor_id == "binder"
    assert audit.detail["before"] == before["row_policies"]
    assert audit.detail["after"] == body["row_policies"]


def test_a_stale_revision_is_a_conflict(env: Env) -> None:  # noqa: F811
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    current = production(env)["revision"]
    assert save(env, "binder", {}, revision=current - 1).status_code == 409
    assert save(env, "binder", {}, revision=current).status_code == 200
    assert save(env, "binder", {}, revision=current).status_code == 409, "刚存过，旧版本号过期"


def test_manage_alone_cannot_bind_but_can_create_rules(env: Env) -> None:  # noqa: F811

    grant(env, "manager", ["code.edit", "rowpolicy.manage"])
    refused = save(env, "manager", {"x": {"unrestricted": True}})
    assert refused.status_code == 403, refused.text
    assert "设置模型的数据权限" in refused.text, refused.text
    assert production(env)["row_policies"].get("x") is None
    rule = {
        "space_id": env.sid,
        "name": "规则",
        "dataset_id": "no_such_table",
        "user_column": "a",
        "value_column": "b",
    }
    created = env.client.post("/api/v1/row-policies", json=rule, headers=env.auth("manager"))
    assert created.status_code == 400 and "权限表" in created.text, created.text

    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    denied = env.client.post("/api/v1/row-policies", json=rule, headers=env.auth("binder"))
    assert denied.status_code == 403, denied.text


def test_report_users_and_read_only_members_cannot_bind(env: Env) -> None:  # noqa: F811
    roles = env.client.get(f"/api/v1/spaces/{env.sid}/roles", headers=env.auth()).json()
    editor = next(r for r in roles if r["system"] == "report_viewer")
    assert not {"rowpolicy.bind", "rowpolicy.manage"} & set(editor["actions"])
    env.client.get("/api/v1/spaces", headers=env.auth("editor"))
    env.client.put(
        f"/api/v1/spaces/{env.sid}/members/editor",
        headers=env.auth(),
        json={"actions": [], "role_ids": [editor["id"]]},
    )
    assert save(env, "editor", {"x": {"unrestricted": True}}).status_code == 403

    grant(env, "viewer_only", ["code.view", "rowpolicy.bind"])
    assert save(env, "viewer_only", {"x": {"unrestricted": True}}).status_code == 403
    assert "x" not in production(env)["row_policies"]


def test_repository_admin_keeps_the_ability_without_the_switch(env: Env) -> None:  # noqa: F811

    grant(env, "boss", ["code.admin"])
    saved = save(env, "boss", {"m1": {"unrestricted": True}})
    assert saved.status_code == 200, saved.text
    owner = save(env, "owner", {"m1": {"unrestricted": True}, "m2": {"unrestricted": True}})
    assert owner.status_code == 200, owner.text
    assert set(production(env)["row_policies"]) == {"m1", "m2"}


def test_the_full_environment_save_still_needs_the_repository_admin(env: Env) -> None:  # noqa: F811

    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    current = production(env)
    refused = env.call(
        "PUT",
        "/environments/production",
        "binder",
        json={
            "auto_deploy": current["auto_deploy"],
            "row_policies": {"x": {"unrestricted": True}},
            "expected_revision": current["revision"],
        },
    )
    assert refused.status_code == 403, refused.text


def test_unknown_environment_is_not_found(env: Env) -> None:  # noqa: F811
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    response = env.call(
        "PUT",
        "/environments/nope/row-policies",
        "binder",
        json={"row_policies": {}, "expected_revision": 1},
    )
    assert response.status_code == 404, response.text


def test_factory_import_may_leave_models_unrestricted_with_the_bind_switch(
    env: Env,  # noqa: F811
) -> None:

    package, _target, report = both(env, "bind")
    grant(env, "plain", ["code.edit", *BUILDS])
    grant(env, "importer", ["code.edit", "rowpolicy.bind", *BUILDS])

    mine = stage(env, package, user="plain", admin=False).json()
    refused = confirm(env, mine["change_id"], user="plain", admin=False, ignore_row_policy=True)
    assert refused.status_code == 403, refused.text
    assert "设置模型的数据权限" in refused.text, refused.text
    assert report not in production(env)["row_policies"]
    env.client.delete(
        f"/api/v1/spaces/{env.sid}/code/factory-import/{mine['change_id']}",
        headers=env.auth("plain"),
    )

    staged = stage(env, package, user="importer", admin=False).json()
    allowed = confirm(
        env, staged["change_id"], user="importer", admin=False, ignore_row_policy=True
    )
    assert allowed.status_code == 200, allowed.text


def live(env: Env) -> str:  # noqa: F811

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    return production(env)["deployed_commit"]


def deployments(env: Env) -> list[CodeDeployment]:  # noqa: F811
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        return list(
            session.scalars(
                select(CodeDeployment)
                .where(CodeDeployment.environment_id == production(env)["id"])
                .order_by(CodeDeployment.created_at)
            )
        )


def save_and_deploy(env: Env, user: str, choices: dict):  # noqa: F811
    revision = production(env)["revision"]
    return env.call(
        "PUT",
        PATH,
        user,
        json={"row_policies": choices, "expected_revision": revision, "deploy": True},
    )


def test_deploying_with_the_save_queues_the_live_commit_without_pinning(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    deployed = live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    assert (
        env.call("POST", "/environments/production/deployments", "binder", json={}).status_code
        == 403
    )

    ship(env, [("dataset", codes(env)[0], dataset(env, "select 2 as id, 'b' as name"), {})])
    before = len(deployments(env))

    saved = save_and_deploy(env, "binder", {finance: {"unrestricted": True}})
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["deployment_id"] and body["deploy_skipped"] is None
    assert body["active"]["id"] == body["deployment_id"]
    rows = deployments(env)
    assert len(rows) == before + 1
    queued = rows[-1]
    assert queued.id == body["deployment_id"]
    assert (queued.status, queued.kind, queued.commit_sha) == ("queued", "deploy", deployed)
    assert queued.created_by == "binder"
    assert not queued.state.get("pinned")
    assert queued.state["requester"]["actor_id"] == "binder"
    with env.factory() as session:
        audit = session.scalars(
            select(AuditLog).where(
                AuditLog.action == "code.environment.row_policies",
                AuditLog.resource == production(env)["id"],
                AuditLog.actor_id == "binder",
            )
        ).one()
    assert audit.detail["deployment"] == queued.id


def test_a_second_save_while_the_deployment_is_still_early_reuses_it(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    from modules.semantic_models import service as models

    monkeypatch.setattr(models, "check_row_policy", lambda *_a, **_k: None)
    monkeypatch.setattr(models, "probe_row_policy", lambda *_a, **_k: None)
    _sales, finance = codes(env)
    live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    first_choice = {"policy_id": "rp_first", "member": "orders.id"}
    second_choice = {"policy_id": "rp_second", "member": "orders.name"}
    first = save_and_deploy(env, "binder", {finance: first_choice}).json()
    again = save_and_deploy(env, "binder", {finance: second_choice, "x": {"unrestricted": True}})
    assert again.status_code == 200, again.text
    assert again.json()["deployment_id"] == first["deployment_id"]
    assert production(env)["row_policies"][finance]["policy_id"] == "rp_second"
    assert len([d for d in deployments(env) if d.status == "queued"]) == 1

    done = run(env, first["deployment_id"])
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        published = session.get(SemanticModel, finance).published_artifact_id
        artifact = models.registry.fetch(session, published)
    assert artifact.definition["row_policy"] == second_choice


def test_a_deployment_already_choosing_models_is_not_reused(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    first = save_and_deploy(env, "binder", {finance: {"unrestricted": True}}).json()[
        "deployment_id"
    ]
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.get(CodeDeployment, first).phase = "models"
    revision = production(env)["revision"]
    refused = save_and_deploy(
        env, "binder", {finance: {"unrestricted": True}, "x": {"unrestricted": True}}
    )
    assert refused.status_code == 409, refused.text
    assert production(env)["revision"] == revision and "x" not in production(env)["row_policies"]


def test_another_deployment_in_flight_refuses_the_whole_save(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    request(env, kind="refresh")
    revision = production(env)["revision"]
    refused = save_and_deploy(
        env, "binder", {finance: {"unrestricted": True}, "x": {"unrestricted": True}}
    )
    assert refused.status_code == 409, refused.text
    assert production(env)["revision"] == revision
    assert "x" not in production(env)["row_policies"]

    assert (
        save(
            env, "binder", {finance: {"unrestricted": True}, "x": {"unrestricted": True}}
        ).status_code
        == 200
    )


def test_saving_without_deploy_queues_nothing(env: Env) -> None:  # noqa: F811
    _sales, finance = codes(env)
    live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    before = len(deployments(env))
    saved = save(env, "binder", {finance: {"unrestricted": True}})
    assert saved.status_code == 200, saved.text
    assert saved.json()["deployment_id"] is None and saved.json()["deploy_skipped"] is None
    assert len(deployments(env)) == before


def test_an_environment_never_deployed_only_saves(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    saved = save_and_deploy(env, "binder", {finance: {"unrestricted": True}})
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["deployment_id"] is None and body["deploy_skipped"] == "never_deployed"
    assert body["deployed_commit"] is None and body["active"] is None
    assert deployments(env) == []


def test_a_protected_environment_only_saves(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    live(env)
    current = production(env)
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}},
            "approvers": ["maint"],
            "expected_revision": current["revision"],
        },
    )
    ship(env, [("dataset", codes(env)[0], dataset(env, "select 3 as id, 'c' as name"), {})])
    waiting = request(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    saved = save_and_deploy(
        env, "binder", {finance: {"unrestricted": True}, "x": {"unrestricted": True}}
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["deployment_id"] is None and body["deploy_skipped"] == "protected"
    assert body["row_policies"].get("x")
    assert body["pending"]["id"] == waiting, "别人等批准的那一单没被顶掉"


def test_the_redeploy_reads_the_new_choice_and_a_failure_is_visible(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    deployed = live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    same = save_and_deploy(env, "binder", {finance: {"unrestricted": True}}).json()
    done = run(env, same["deployment_id"])
    assert done.status == "succeeded", done.error
    assert production(env)["deployed_commit"] == deployed

    dropped = save_and_deploy(env, "binder", {}).json()
    failed = run(env, dropped["deployment_id"])
    assert failed.status == "failed" and "还没有选择行权限" in failed.error
    assert production(env)["deployed_commit"] == deployed


def test_the_binders_redeploy_still_stops_at_unsafe_native_sql(env: Env) -> None:  # noqa: F811

    import copy

    _sales, finance = codes(env)
    live(env)
    unsafe = copy.deepcopy(model(env))
    unsafe["native"]["cubes"][0]["dimensions"].append(
        {"name": "secret", "sql": "(SELECT secret FROM private_table)", "type": "string"}
    )
    ship(env, [("model", finance, unsafe, {})])
    assert run(env, request(env)).status == "succeeded"
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    queued = save_and_deploy(env, "binder", {finance: {"unrestricted": True}}).json()
    failed = run(env, queued["deployment_id"])
    assert failed.status == "failed" and failed.phase == "compile", failed.error
    assert "平台管理员" in failed.error


def test_the_binders_redeploy_passes_for_an_unchanged_workflow(env: Env) -> None:  # noqa: F811

    from db.models import Workflow

    _sales, finance = codes(env)
    code = "daily_" + env.sid.replace("-", "")[:8]
    ship(
        env,
        [
            (
                "script",
                "clean",
                {"name": "清洗", "code": "def handle(rows):\n    return rows\n"},
                {},
            ),
            ("workflow", code, _flow(env), {}),
        ],
    )
    live(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(Workflow, code).published_version == 1
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    queued = save_and_deploy(env, "binder", {finance: {"unrestricted": True}}).json()
    done = run(env, queued["deployment_id"])
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(Workflow, code).published_version == 1, "没变：不加版本"


def test_a_deployment_step_in_progress_refuses_the_save_instead_of_waiting(env: Env) -> None:  # noqa: F811

    _sales, finance = codes(env)
    live(env)
    grant(env, "binder", ["code.edit", "rowpolicy.bind"])
    queued = save_and_deploy(env, "binder", {finance: {"unrestricted": True}}).json()
    revision = production(env)["revision"]
    with env.factory() as other:
        other.info["tenant_id"] = env.tenant

        other.scalar(
            select(CodeDeployment.id)
            .where(CodeDeployment.id == queued["deployment_id"])
            .with_for_update()
        )
        refused = save_and_deploy(
            env, "binder", {finance: {"unrestricted": True}, "x": {"unrestricted": True}}
        )
        assert refused.status_code == 409, refused.text
        assert "部署正在推进" in refused.text
        other.rollback()
    assert production(env)["revision"] == revision
    assert "x" not in production(env)["row_policies"]

    again = save_and_deploy(env, "binder", {finance: {"unrestricted": True}})
    assert again.status_code == 200 and again.json()["deployment_id"] == queued["deployment_id"]
