from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

import pytest
from sqlalchemy import event

from core.instance_ids import PRODUCTION, instance_id, report_id, space_instance_id
from db.authorization_models import ResourcePolicy
from db.code_models import CodeDeployment, CodeEnvironment
from db.models import CollectionRevision, SemanticModel, TableAsset
from db.report_models import LibraryEntry
from modules.data_platform.materialize import internal_asset_id
from modules.governance import authorization, env_counterparts
from modules.governance.authorization import Evaluation, explain_resource, has_resource
from modules.governance.report_access import share_switched_off
from modules.governance.tokens import Principal
from tests.test_code_deploy import codes, dataset, model, request, run, ship
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)
from tests.test_code_repository import env as tenant_env  # noqa: F401

pytestmark = pytest.mark.integration

MODEL_ACTIONS = ("view", "use", "export", "edit", "manage")


def who(env: Env, user: str) -> Principal:
    return Principal(actor_type="user", actor_id=user, role="viewer", tenant_id=env.tenant)


def deploy_to(env: Env, name: str) -> CodeDeployment:
    if name == PRODUCTION:
        done = run(env, request(env))
    else:
        row = env.ok("POST", f"/environments/{name}/deployments", admin=True, json={})
        done = run(env, row["id"])
    assert done.status == "succeeded", done.error
    return done


def own_instances(env: Env) -> tuple[str, str]:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    deploy_to(env, PRODUCTION)
    env.ok("POST", "/environments", json={"name": "test"})
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    done = deploy_to(env, "test")
    assert f"model:{finance}" not in done.state["inherited"]
    return finance, instance_id(env.tenant, "test", finance)


def restrict(env: Env, kind: str, rid: str, **fields: Any) -> None:
    with env.factory.begin() as session:
        session.merge(
            ResourcePolicy(space_id=env.sid, kind=kind, resource_id=rid, revision=1, **fields)
        )


def allowed(env: Env, user: str, kind: str, rid: str) -> set[str]:
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        return {d.action for d in explain_resource(session, who(env, user), kind, rid) if d.allowed}


def test_a_named_environment_instance_follows_the_production_access(deploy_env: Env) -> None:  # noqa: F811
    env = deploy_env
    finance, own = own_instances(env)
    sales, _ = codes(env)
    before = allowed(env, "writer", "model", own)
    assert {"view", "use"} <= before

    restrict(env, "model", finance, inherit=False)
    assert allowed(env, "writer", "model", finance) & {"view", "use"} == set()
    assert allowed(env, "writer", "model", own) & set(MODEL_ACTIONS) == set()
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        denied = explain_resource(session, who(env, "writer"), "model", own)
        reasons = {d.action: d.reason or "" for d in denied}
        assert reasons["view"].startswith("生产环境里对应")
        assert reasons["use"].startswith("生产环境里对应")

    restrict(env, "collection", sales, inherit=False)
    own_sales = instance_id(env.tenant, "test", sales)
    assert "view" not in allowed(env, "writer", "collection", own_sales)


def test_production_element_switches_apply_to_the_instance(deploy_env: Env) -> None:  # noqa: F811
    env = deploy_env
    finance, own = own_instances(env)
    restrict(env, "model", finance, disabled_actions=["use"])
    got = allowed(env, "writer", "model", own)
    assert "use" not in got and "view" in got


def test_a_recycled_production_row_still_counts(deploy_env: Env) -> None:  # noqa: F811

    env = deploy_env
    finance, own = own_instances(env)
    restrict(env, "model", finance, inherit=False)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(SemanticModel, finance)
        row.deleted_at = datetime.now(timezone.utc)
    assert allowed(env, "writer", "model", own) & {"view", "use"} == set()


def test_deploying_the_environment_again_still_works(deploy_env: Env) -> None:  # noqa: F811
    env = deploy_env
    finance, own = own_instances(env)
    restrict(env, "model", finance, inherit=False)
    deploy_to(env, "test")
    assert "manage" in allowed(env, "owner", "model", own), "所有者的治理恢复照旧"


def test_the_production_path_queries_nothing_extra(
    deploy_env: Env,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = deploy_env
    finance, _own = own_instances(env)

    def never(*_a: Any, **_k: Any) -> Any:
        raise AssertionError("生产资源不该去找对应实例")

    monkeypatch.setattr(env_counterparts, "counterparts", never)
    engine = env.factory.kw["bind"]
    seen: list[str] = []
    listener = lambda _c, _cur, statement, *_a: seen.append(statement)  # noqa: E731
    event.listen(engine, "before_cursor_execute", listener)
    try:
        assert {"view", "use"} <= allowed(env, "writer", "model", finance)
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert not [s for s in seen if "code_environment" in s or "code_deployment" in s]


def test_a_list_of_instances_looks_up_production_once(
    deploy_env: Env,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    env = deploy_env
    _finance, own = own_instances(env)
    environment = next(e for e in env.ok("GET", "/environments") if e["name"] == "test")["id"]
    extra = [f"extra_{uuid.uuid4().hex[:8]}" for _ in range(5)]
    calls: list[str] = []
    real = env_counterparts.counterparts
    monkeypatch.setattr(
        env_counterparts,
        "counterparts",
        lambda *a, **k: calls.append(a[1]) or real(*a, **k),
    )
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for code in extra:
            session.add(
                SemanticModel(
                    id=instance_id(env.tenant, "test", code),
                    tenant_id=env.tenant,
                    space_id=env.sid,
                    environment_id=environment,
                    draft={},
                    revision=1,
                )
            )
        session.flush()
        space = authorization._space(session, who(env, "writer"), env.sid)
        evaluation = Evaluation.load(session, who(env, "writer"), space)
        rows = [session.get(SemanticModel, own)] + [
            session.get(SemanticModel, instance_id(env.tenant, "test", c)) for c in extra
        ]
        engine = env.factory.kw["bind"]
        seen: list[str] = []
        listener = lambda _c, _cur, statement, *_a: seen.append(statement)  # noqa: E731
        event.listen(engine, "before_cursor_execute", listener)
        try:
            first = evaluation.explain("model", rows[0])
            after_first = len(seen)
            rest = [evaluation.explain("model", row) for row in rows[1:]]
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        session.rollback()
    assert calls == ["model"]
    assert len(seen) == after_first, "后面的行不再查库"
    assert any(d.allowed for d in first)

    assert all(any(d.allowed and d.action == "view" for d in r) for r in rest)


def _environment(env: Env) -> str:
    env.ok("GET", "")
    env.ok("POST", "/environments", json={"name": "test"})
    return str(next(e for e in env.ok("GET", "/environments") if e["name"] == "test")["id"])


def _model(session: Any, env: Env, rid: str, environment: str | None) -> None:
    session.add(
        SemanticModel(
            id=rid,
            tenant_id=env.tenant,
            space_id=env.sid,
            environment_id=environment,
            draft={},
            revision=1,
        )
    )


def test_counterparts_are_computed_forward(tenant_env: Env) -> None:  # noqa: F811
    env = tenant_env
    assert env.tenant != "default"
    environment = _environment(env)
    tag = uuid.uuid4().hex[:6]
    plain, dunder, spaced, alone = (f"m_{tag}", f"a__b_{tag}", f"s_{tag}", f"only_{tag}")
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for code in (plain, dunder, alone):
            _model(session, env, instance_id(env.tenant, "test", code), environment)
        _model(session, env, space_instance_id(env.tenant, "test", env.sid, spaced), environment)
        for code in (plain, dunder):
            _model(session, env, instance_id(env.tenant, PRODUCTION, code), None)
        _model(session, env, space_instance_id(env.tenant, PRODUCTION, env.sid, spaced), None)

        bogus = f"x_{tag}__deadbeef"
        _model(session, env, bogus, environment)
        session.flush()
        got = env_counterparts.counterparts(session, "model", environment, env.sid, env.tenant)
        assert got[instance_id(env.tenant, "test", plain)].id == instance_id(
            env.tenant, PRODUCTION, plain
        )
        assert got[instance_id(env.tenant, "test", dunder)].id == instance_id(
            env.tenant, PRODUCTION, dunder
        )
        assert got[space_instance_id(env.tenant, "test", env.sid, spaced)].id == (
            space_instance_id(env.tenant, PRODUCTION, env.sid, spaced)
        )
        assert got[instance_id(env.tenant, "test", alone)] is None
        assert got[bogus] is env_counterparts.UNMAPPED
        assert got["never-seen"] is env_counterparts.UNMAPPED

        bogus_row = session.get(SemanticModel, bogus)
        space = authorization._space(session, who(env, "owner"), env.sid)
        decisions = Evaluation.load(session, who(env, "owner"), space).explain("model", bogus_row)
        assert not any(d.allowed for d in decisions)
        session.rollback()


def test_reports_and_internal_tables(tenant_env: Env) -> None:  # noqa: F811
    env = tenant_env
    environment = _environment(env)
    tag = uuid.uuid4().hex[:6]
    code = f"销售图{tag}"
    env_report = report_id(env.sid, "chart", code, "test")
    prod_report = report_id(env.sid, "chart", code)
    stray = report_id(env.sid, "chart", f"别的{tag}", "test")
    dataset_code = f"ds_{tag}"
    env_dataset = instance_id(env.tenant, "test", dataset_code)
    prod_dataset = instance_id(env.tenant, PRODUCTION, dataset_code)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for rid, where in ((env_report, environment), (prod_report, None), (stray, environment)):
            session.add(
                LibraryEntry(
                    id=rid,
                    space_id=env.sid,
                    name=rid[:8],
                    kind="chart",
                    environment_id=where,
                    created_by="owner",
                    updated_by="owner",
                )
            )
        deployment = CodeDeployment(
            id=str(uuid.uuid4()),
            tenant_id=env.tenant,
            environment_id=environment,
            commit_sha="0" * 40,
            status="succeeded",
            state={"instances": {f"chart:{code}": env_report}},
            created_by="owner",
        )
        session.add(deployment)
        session.flush()
        session.get(CodeEnvironment, environment).deployment_id = deployment.id
        session.add(
            CollectionRevision(
                collection_id=env_dataset,
                revision=1,
                tenant_id=env.tenant,
                definition={"tables": [{"id": "orders"}, {"id": "items"}]},
            )
        )
        for rid, where in (
            (internal_asset_id(env_dataset, "orders"), environment),
            (internal_asset_id(prod_dataset, "orders"), None),
        ):
            session.add(
                TableAsset(
                    id=rid,
                    tenant_id=env.tenant,
                    space_id=env.sid,
                    name="订单",
                    table_name=rid,
                    origin="dataset_internal",
                    owner_dataset_id=env_dataset if where else prod_dataset,
                    environment_id=where,
                )
            )
        session.flush()
        reports = env_counterparts.counterparts(session, "report", environment, env.sid, env.tenant)
        assert reports[env_report].id == prod_report
        assert reports[stray] is env_counterparts.UNMAPPED, "部署状态里没有它：对不上"
        tables = env_counterparts.counterparts(session, "table", environment, env.sid, env.tenant)
        assert tables[internal_asset_id(env_dataset, "orders")].id == internal_asset_id(
            prod_dataset, "orders"
        )

        session.add(
            ResourcePolicy(
                space_id=env.sid,
                kind="report",
                resource_id=prod_report,
                revision=1,
                disabled_actions=["share"],
            )
        )
        session.flush()
        assert share_switched_off(session, session.get(LibraryEntry, env_report), env.tenant)
        assert share_switched_off(session, session.get(LibraryEntry, stray), env.tenant)
        session.rollback()


def test_has_resource_refuses_an_unmapped_instance_for_everyone(tenant_env: Env) -> None:  # noqa: F811
    env = tenant_env
    environment = _environment(env)
    bogus = f"x_{uuid.uuid4().hex[:6]}__deadbeef"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        _model(session, env, bogus, environment)
        session.flush()
        for action in MODEL_ACTIONS:
            assert not has_resource(session, who(env, "owner"), "model", bogus, action)
        session.rollback()
