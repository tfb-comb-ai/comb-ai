from __future__ import annotations

import re
import threading
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from sqlalchemy import text

from core import edition
from db.code_models import CodeEnvironment, CodeRepo
from db.models import DatasetCollection, SemanticModel
from db.row_policy_models import RowPolicy
from db.space_models import Space
from modules.codebase import applying, deploy, instances, row_policy_quota
from modules.demo import seeder
from modules.demo.scenarios import SCENARIOS
from modules.governance import codes as new_codes
from modules.governance import row_policy
from modules.governance.tokens import Principal
from modules.semantic_models import service as models
from tests.test_code_apply_model import _crash, live_ready, record_of
from tests.test_code_copy import check as check_copy
from tests.test_code_deploy import codes, dataset, model, request, run, ship
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
    purge_projections,
)
from tests.test_factory_migration import (
    both,
    confirm,
    env,  # noqa: F401  pytest
    export,
    set_environment,
    stage,
)
from tests.test_row_policy_bind import grant, live, production, save, save_and_deploy

pytestmark = pytest.mark.integration

RULE = {"policy_id": "rp_quota", "member": "orders.name"}
VIEWS = {"unrestricted": True, "view_access": True}
FREE = {"unrestricted": True}
BIND = ["code.edit", "rowpolicy.bind"]


@pytest.fixture
def room(env: Env, monkeypatch) -> Callable[[int], None]:  # noqa: F811

    monkeypatch.setattr(edition, "community_build", lambda: True)

    def left(n: int) -> None:
        with env.factory() as session:
            used = len(row_policy_quota.occupied(session))
        monkeypatch.setattr(row_policy_quota, "LIMIT", used + n)

    return left


@pytest.fixture
def other_space(env: Env) -> Iterator[Callable[..., str]]:  # noqa: F811

    made: list[str] = []

    def make(choices: dict, *, tenant: str = "default", space_id: str | None = None) -> str:
        sid = space_id or str(uuid.uuid4())
        made.append(sid)
        with env.factory.begin() as session:
            session.info["tenant_id"] = tenant
            session.add(
                Space(id=sid, tenant_id=tenant, name="保密空间", kind="team", owner_id="stranger")
            )
            session.flush()
            repo = CodeRepo(
                id=str(uuid.uuid4()), tenant_id=tenant, space_id=sid, created_by="stranger"
            )
            session.add(repo)
            session.flush()
            session.add(
                CodeEnvironment(
                    id=str(uuid.uuid4()),
                    tenant_id=tenant,
                    repo_id=repo.id,
                    name="production",
                    row_policies=choices,
                )
            )
        return sid

    yield make
    with env.factory.begin() as session:
        for sid in made:
            session.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": sid})


def error(response) -> dict:
    assert response.status_code == 409, response.text
    return response.json()["error"]


def test_the_shipped_limit_is_ten() -> None:
    assert "\nLIMIT = 10\n" in Path(row_policy_quota.__file__).read_text(encoding="utf-8")


def test_one_over_the_limit_is_refused_and_nothing_is_saved(env: Env, room) -> None:  # noqa: F811

    room(3)
    grant(env, "binder", BIND)
    full = {"a": RULE, "b": VIEWS, "c": RULE | {"view_access": True}, "free": FREE}
    assert save(env, "binder", full).status_code == 200
    before = production(env)

    refused = error(save(env, "binder", full | {"d": RULE, "also_free": FREE}))
    assert refused["message_key"] == "errors.rowPolicyQuota" + (
        "Partial" if refused["params"]["hidden"] else ""
    )
    used = row_policy_quota.LIMIT
    assert refused["params"]["used"] == refused["params"]["limit"] == used
    assert f"已用 {used} / {used}" in refused["message"] and "企业版" in refused["message"]
    assert {m["code"] for m in refused["params"]["models"]} >= {"a", "b", "c"}
    after = production(env)
    assert (after["row_policies"], after["revision"]) == (
        before["row_policies"],
        before["revision"],
    )


def test_the_whole_environment_save_checks_too(env: Env, room) -> None:  # noqa: F811
    room(0)
    body = {
        "auto_deploy": False,
        "row_policies": {"a": VIEWS},
        "expected_revision": production(env)["revision"],
    }
    error(env.call("PUT", "/environments/production", json=body))
    assert "a" not in production(env)["row_policies"]


def test_open_models_can_change_and_turning_one_off_frees_a_slot(env: Env, room) -> None:  # noqa: F811
    room(2)
    assert save(env, "owner", {"a": RULE, "b": VIEWS}).status_code == 200
    error(save(env, "owner", {"a": RULE, "b": VIEWS, "c": RULE}))

    assert save(env, "owner", {"a": VIEWS, "b": RULE}).status_code == 200

    assert save(env, "owner", {"a": FREE, "b": RULE, "c": RULE}).status_code == 200
    assert save(env, "owner", {"b": RULE}).status_code == 200
    assert save(env, "owner", {"b": RULE, "d": VIEWS}).status_code == 200
    error(save(env, "owner", {"b": RULE, "d": VIEWS, "e": RULE}))


def test_over_the_limit_existing_permissions_keep_filtering(
    env: Env,  # noqa: F811
    room,
    monkeypatch,
) -> None:

    monkeypatch.setattr(models, "check_row_policy", lambda *_a, **_k: None)
    monkeypatch.setattr(models, "probe_row_policy", lambda *_a, **_k: None)
    _sales, finance = codes(env)
    live(env)
    room(2)
    assert save(env, "owner", {finance: RULE, "b": RULE}).status_code == 200
    room(-2)

    changed = {finance: RULE | {"member": "orders.id"}, "b": RULE}
    saved = save_and_deploy(env, "owner", changed)
    assert saved.status_code == 200, saved.text
    done = run(env, saved.json()["deployment_id"])
    assert done.status == "succeeded", done.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        artifact = models.registry.fetch(
            session, session.get(SemanticModel, finance).published_artifact_id
        )
        decision = row_policy.decide(
            session,
            tenant=env.tenant,
            actor="owner",
            actor_type="user",
            artifact_id=artifact.id,
            model_key=artifact.compilation_key,
        )
    assert not decision.none and decision.member == "orders.id" and decision.values == []

    error(save(env, "owner", changed | {"c": VIEWS}))

    error(save(env, "owner", {finance: RULE, "c": VIEWS}))
    assert save(env, "owner", {finance: RULE}).status_code == 200


def test_deleting_the_model_frees_its_slot(env: Env, room) -> None:  # noqa: F811
    _sales, finance = codes(env)
    live(env)
    room(1)
    assert save(env, "owner", {finance: VIEWS}).status_code == 200
    error(save(env, "owner", {finance: VIEWS, "b": RULE}))
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        deploy.recycle.retire(
            session, Principal("user", "owner", "admin", tenant_id=env.tenant), "model", finance
        )
    assert finance not in production(env)["row_policies"]
    assert save(env, "owner", {"b": RULE}).status_code == 200


def test_models_you_cannot_see_are_only_counted(env: Env, room, other_space) -> None:  # noqa: F811

    room(2)
    other_space({"secret_model": RULE, "plain": FREE})
    other_space({"foreign_model": VIEWS}, tenant="quota_other")
    grant(env, "binder", BIND)
    response = save(env, "binder", {"mine": RULE})
    refused = error(response)
    assert refused["params"]["hidden"] >= 2
    for leaked in ("secret_model", "foreign_model", "保密空间"):
        assert leaked not in response.text

    seen = env.call(
        "PUT",
        "/environments/production/row-policies",
        "owner",
        admin=True,
        json={
            "row_policies": {"mine": RULE},
            "expected_revision": production(env)["revision"],
        },
    ).text
    assert "secret_model" in seen and "foreign_model" not in seen


def test_two_people_opening_the_last_slot_at_once(env: Env, room, other_space) -> None:  # noqa: F811

    first, second = other_space({}), other_space({})
    room(1)
    results: dict[str, str] = {}
    wrote, go = threading.Event(), threading.Event()

    def open_one(space_id: str, hold: bool) -> None:
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            row = (
                session.query(CodeEnvironment).join(CodeRepo).filter(CodeRepo.space_id == space_id)
            ).one()
            row.row_policies = {"m": RULE}
            try:
                row_policy_quota.claim(
                    session, Principal("user", "owner", "viewer", tenant_id=env.tenant), row, {}
                )
                if hold:
                    wrote.set()
                    go.wait(10)
                session.commit()
                results[space_id] = "saved"
            except Exception as raised:  # noqa: BLE001
                session.rollback()
                results[space_id] = type(raised).__name__

    a = threading.Thread(target=open_one, args=(first, True))
    b = threading.Thread(target=open_one, args=(second, False))
    a.start()
    assert wrote.wait(10)
    b.start()
    b.join(0.5)
    assert b.is_alive(), "前一个没提交，后一个要等着"
    go.set()
    a.join(10)
    b.join(10)
    assert results == {first: "saved", second: "ConflictError"}


def named(env: Env, name: str = "test") -> dict:  # noqa: F811

    made = env.call("POST", "/environments", json={"name": name})
    assert made.status_code in (200, 201, 409), made.text
    return next(e for e in env.ok("GET", "/environments") if e["name"] == name)


def save_named(env: Env, choices: dict, name: str = "test"):  # noqa: F811
    return env.call(
        "PUT",
        f"/environments/{name}/row-policies",
        json={"row_policies": choices, "expected_revision": named(env, name)["revision"]},
    )


def test_named_environments_count_too(env: Env, room) -> None:  # noqa: F811

    room(1)
    assert save(env, "owner", {"a": RULE}).status_code == 200
    test = named(env)
    assert test["row_policies"]["a"]["policy_id"] == RULE["policy_id"], "测试环境抄的是生产"
    refused = error(save_named(env, {"a": RULE, "b": RULE}))
    assert refused["message_key"].startswith("errors.rowPolicyQuota")
    assert "b" not in named(env)["row_policies"]


def test_one_model_open_in_several_environments_counts_once(env: Env, room) -> None:  # noqa: F811
    room(1)

    named(env)
    assert save_named(env, {"a": RULE}).status_code == 200
    assert save(env, "owner", {"a": VIEWS}).status_code == 200

    error(save(env, "owner", {"a": VIEWS, "b": RULE}))
    error(save_named(env, {"a": RULE, "b": RULE}))

    assert named(env, "staging")["row_policies"]["a"]["view_access"] is True


def test_turning_off_only_in_production_keeps_the_slot(env: Env, room) -> None:  # noqa: F811

    room(1)
    assert save(env, "owner", {"a": RULE}).status_code == 200
    named(env)
    assert save(env, "owner", {"a": FREE}).status_code == 200
    refused = error(save(env, "owner", {"a": FREE, "b": RULE}))
    assert "test" in refused["params"]["listed"], refused
    assert save_named(env, {"a": FREE}).status_code == 200
    assert save(env, "owner", {"a": FREE, "b": RULE}).status_code == 200

    assert save(env, "owner", {"a": FREE, "b": FREE}).status_code == 200
    named(env, "drop")
    assert save_named(env, {"b": RULE}, "drop").status_code == 200
    error(save(env, "owner", {"a": FREE, "b": FREE, "c": RULE}))
    assert env.call("DELETE", "/environments/drop").status_code == 204
    assert save(env, "owner", {"a": FREE, "b": FREE, "c": RULE}).status_code == 200


def test_named_environments_have_no_limit_in_an_enterprise_build(
    env: Env,  # noqa: F811
    room,
    monkeypatch,
) -> None:
    room(0)
    monkeypatch.setattr(edition, "community_build", lambda: False)
    named(env)
    assert save_named(env, {f"m{i}": RULE for i in range(12)}).status_code == 200


def test_copying_a_restricted_model_over_the_limit_leaves_nothing(env: Env, room) -> None:  # noqa: F811

    live_ready(env)
    _sales, finance = codes(env)
    room(1)
    assert save(env, "owner", {finance: VIEWS}).status_code == 200
    before = production(env)
    main = env.ok("GET", "/history")[0]["sha"]
    body = {"kind": "model", "code": finance}
    checked = check_copy(env, body).json()
    [blocker] = checked["blockers"]
    assert blocker["kind"] == "row_policy" and "名额不够" in blocker["message"]
    assert "没有保存" not in blocker["message"], "检查这一步本来就不保存"
    refused = env.call(
        "POST",
        "/copy",
        json=body | {"idempotency_key": str(uuid.uuid4()), "check_id": checked["check_id"]},
    )
    assert error(refused)["code"] == "APPLY_BLOCKED"
    after = production(env)
    assert (after["row_policies"], after["revision"]) == (
        before["row_policies"],
        before["revision"],
    )
    assert env.call("GET", f"/resources/model/{finance}_copy").status_code == 404
    assert env.ok("GET", "/history")[0]["sha"] == main

    assert save(env, "owner", {finance: FREE}).status_code == 200
    assert check_copy(env, body).json()["blockers"] == []


def test_the_copy_write_checks_again_under_the_lock(env: Env, room, monkeypatch) -> None:  # noqa: F811

    live_ready(env)
    _sales, finance = codes(env)
    room(1)
    assert save(env, "owner", {finance: VIEWS}).status_code == 200
    body = {"kind": "model", "code": finance}
    monkeypatch.setattr(row_policy_quota, "refusal", lambda *_a: None)
    checked = check_copy(env, body).json()
    assert checked["blockers"] == []
    refused = env.call(
        "POST",
        "/copy",
        json=body | {"idempotency_key": str(uuid.uuid4()), "check_id": checked["check_id"]},
    )
    assert error(refused)["message_key"].startswith("errors.rowPolicyQuota")
    assert f"{finance}_copy" not in production(env)["row_policies"]
    assert env.call("GET", f"/resources/model/{finance}_copy").status_code == 404


def queue_copy(env: Env, to: str | None = None) -> tuple[str, dict]:  # noqa: F811

    _sales, finance = codes(env)
    body = {"kind": "model", "code": finance, "to": to}
    checked = check_copy(env, body).json()
    assert checked["blockers"] == [], checked
    response = env.call(
        "POST",
        "/copy",
        json=body | {"idempotency_key": str(uuid.uuid4()), "check_id": checked["check_id"]},
    )
    assert response.status_code == 200, response.text
    [copied] = [c["to"] for c in checked["copies"]]
    assert production(env)["row_policies"][copied] == production(env)["row_policies"][finance]
    return copied, response.json()


def fail_switch(env: Env, monkeypatch, deployment_id: str) -> None:  # noqa: F811
    def boom(*_args, **_kwargs):
        raise RuntimeError("切换中途崩了")

    with monkeypatch.context() as patched:
        patched.setattr(deploy, "_take_down", boom)
        done = run(env, deployment_id)
        assert done.status == "failed" and "切换中途崩了" in done.error, done.error


@pytest.fixture
def copying(env: Env, room, monkeypatch) -> str:  # noqa: F811

    monkeypatch.setattr(models, "check_row_policy", lambda *_a, **_k: None)
    monkeypatch.setattr(models, "probe_row_policy", lambda *_a, **_k: None)
    live_ready(env)
    _sales, finance = codes(env)
    room(2)
    assert save(env, "owner", {finance: RULE}).status_code == 200
    return finance


@pytest.mark.parametrize("how", ["deploy_failed", "cancelled", "lost"])
def test_a_copy_that_never_went_live_gives_its_slot_back(
    env: Env,  # noqa: F811
    copying: str,
    monkeypatch,
    how: str,
) -> None:

    copied, record = queue_copy(env)
    error(save(env, "owner", {copying: RULE, copied: RULE, "b": RULE}))
    applying.reconcile(env.factory)
    assert copied in production(env)["row_policies"], "还在上线，不能收"
    if how == "deploy_failed":
        fail_switch(env, monkeypatch, record["deployment_id"])
    else:
        _crash(env, record["deployment_id"], "cancel" if how == "cancelled" else "delete")
    revision = production(env)["revision"]
    applying.reconcile(env.factory)

    assert record_of(env, record["id"])["state"] == "failed"
    after = production(env)
    assert set(after["row_policies"]) == {copying}
    assert after["revision"] == revision + 1, "开着设置页的人再存要撞版本，不能把它写回来"
    applying.reconcile(env.factory)
    assert production(env)["revision"] == revision + 1, "只收一次"

    again, record = queue_copy(env)
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    applying.reconcile(env.factory)
    assert again in production(env)["row_policies"], "上线了的副本照常占着"


def test_a_failed_copy_keeps_choices_that_are_not_its_own(
    env: Env,  # noqa: F811
    copying: str,
    room,
    monkeypatch,
) -> None:

    kept = f"{copying}_copy"
    room(2)
    assert save(env, "owner", {copying: RULE, kept: FREE}).status_code == 200
    body = {"kind": "model", "code": copying, "to": kept}
    checked = check_copy(env, body).json()
    record = env.ok(
        "POST",
        "/copy",
        json=body | {"idempotency_key": str(uuid.uuid4()), "check_id": checked["check_id"]},
    )
    fail_switch(env, monkeypatch, record["deployment_id"])
    applying.reconcile(env.factory)
    assert production(env)["row_policies"][kept]["unrestricted"] is True
    assert not production(env)["row_policies"][kept].get("view_access")

    assert save(env, "owner", {copying: RULE}).status_code == 200
    copied, record = queue_copy(env)
    assert save(env, "owner", {copying: RULE, copied: FREE}).status_code == 200
    fail_switch(env, monkeypatch, record["deployment_id"])
    applying.reconcile(env.factory)
    assert copied in production(env)["row_policies"]


def test_a_stale_copy_keeps_the_choice_of_the_model_that_took_its_code(
    env: Env,  # noqa: F811
    copying: str,
) -> None:

    copied, record = queue_copy(env)
    ship(env, [("model", copied, model(env) | {"id": copied}, {})])
    done = run(env, record["deployment_id"])
    assert record_of(env, record["id"])["state"] == "stale", done.error
    applying.reconcile(env.factory)
    assert copied in production(env)["row_policies"]


def test_a_stale_copy_gives_its_slot_back(env: Env, copying: str) -> None:  # noqa: F811
    copied, record = queue_copy(env)
    other = f"{copying}_x"
    ship(env, [("model", other, model(env) | {"id": other}, {})])
    done = run(env, record["deployment_id"])
    assert record_of(env, record["id"])["state"] == "stale", done.error
    applying.reconcile(env.factory)
    assert copied not in production(env)["row_policies"]


AUTO = re.compile(rf"mdl_caiwu_[{new_codes.ALPHABET}]{{4}}")


def auto_code(env: Env) -> str:  # noqa: F811

    response = env.client.post(
        "/api/v1/codes",
        headers=env.auth(),
        json={"kind": "model", "names": ["财务"], "space_id": env.sid},
    )
    assert response.status_code == 200, response.text
    [code] = response.json()["codes"]
    assert AUTO.fullmatch(code), code
    return code


def slots(env: Env) -> set[tuple[str, str]]:  # noqa: F811
    with env.factory() as session:
        return row_policy_quota.occupied(session)


def add_rule(env: Env, policy_id: str) -> None:  # noqa: F811

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            RowPolicy(
                id=policy_id,
                tenant_id=env.tenant,
                space_id=env.sid,
                name=policy_id,
                dataset_id="quota_people",
                user_column="code",
                value_column="name",
                created_by="owner",
                updated_by="owner",
            )
        )


def filtered(env: Env, code: str) -> tuple[str, list[tuple[str, list[str]]]]:  # noqa: F811

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        model_id = instances.resolve(session, "model", env.tenant, "production", env.sid, code)
        artifact = models.registry.fetch(
            session, session.get(SemanticModel, model_id).published_artifact_id
        )
        assert artifact.definition["semantic_model"] == model_id, "产物指着这个模型，不是原模型"
        decision = row_policy.decide(
            session,
            tenant=env.tenant,
            actor="owner",
            actor_type="user",
            artifact_id=artifact.id,
            model_key=artifact.compilation_key,
        )
    assert not decision.none and not decision.all
    return model_id, [(f.member, f.values) for f in decision.filters]


@pytest.fixture
def rule_values(monkeypatch) -> None:

    monkeypatch.setattr(
        row_policy, "values_for", lambda _s, policy, **_kw: frozenset({f"值-{policy.id}"})
    )


def test_a_copy_with_a_generated_code_is_filtered_and_counted_under_that_code(
    env: Env,  # noqa: F811
    copying: str,
    rule_values,
    monkeypatch,
) -> None:

    policy_id = f"rp_{uuid.uuid4().hex[:12]}"
    add_rule(env, policy_id)
    rule = RULE | {"policy_id": policy_id}
    assert save(env, "owner", {copying: rule}).status_code == 200
    before = slots(env)

    copied, record = queue_copy(env, auto_code(env))
    assert AUTO.fullmatch(copied), copied
    assert slots(env) - before == {(env.sid, copied)}
    full = error(save(env, "owner", {copying: rule, copied: rule, "b": RULE}))
    assert copied in {m["code"] for m in full["params"]["models"]}, "占用清单里写的是副本的编码"
    fail_switch(env, monkeypatch, record["deployment_id"])
    applying.reconcile(env.factory)
    assert slots(env) == before and copied not in production(env)["row_policies"]

    again, record = queue_copy(env, auto_code(env))
    assert AUTO.fullmatch(again) and again != copied
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    applying.reconcile(env.factory)
    assert slots(env) - before == {(env.sid, again)}
    model_id, filters = filtered(env, again)
    assert filters == [("orders.name", [f"值-{policy_id}"])]
    assert model_id != copying


@contextmanager
def another_space(env: Env) -> Iterator[None]:  # noqa: F811

    source = env.sid
    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": f"目标{uuid.uuid4().hex[:6]}"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    env.sid = target = created.json()["id"]
    try:
        yield
    finally:
        env.sid = source
        with env.factory.begin() as session:
            purge_projections(session.connection(), target)
            table = DatasetCollection.__table__
            session.execute(table.delete().where(table.c.space_id == target))
            session.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": target})


def test_a_model_taken_to_another_space_is_filtered_and_counted_there(
    env: Env,  # noqa: F811
    room,
    rule_values,
    monkeypatch,
) -> None:

    monkeypatch.setattr(models, "check_row_policy", lambda *_a, **_k: None)
    monkeypatch.setattr(models, "probe_row_policy", lambda *_a, **_k: None)
    sales, _finance = codes(env)
    code = auto_code(env)
    room(3)
    assert save(env, "owner", {code: RULE}).status_code == 200
    ship(
        env,
        [("dataset", sales, dataset(env), {}), ("model", code, model(env) | {"id": code}, {})],
    )
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    package = export(env, [{"kind": "collection", "id": sales}, {"kind": "model", "id": code}])
    source = env.sid
    before = slots(env)
    assert (source, code) in before

    with another_space(env):
        policy_id = f"rp_{uuid.uuid4().hex[:12]}"
        add_rule(env, policy_id)
        rule = RULE | {"policy_id": policy_id}
        set_environment(env, auto_deploy=True)
        first = stage(env, package).json()
        assert code in {i["code"] for i in first["items"]}, "空间之间独立，编码照原样"
        assert [b["kind"] for b in first["blockers"]] == ["row_policy"], first["blockers"]
        assert slots(env) == before, "还没选规则，不占名额"
        assert save(env, "owner", {code: rule}).status_code == 200
        assert slots(env) - before == {(env.sid, code)}
        result = confirm(env, first["change_id"]).json()
        assert result["state"] == "published", result
        done = run(env, result["deployment_id"])
        assert done.status == "succeeded", done.error
        own, filters = filtered(env, code)
        assert own != code and filters == [("orders.name", [f"值-{policy_id}"])]

        as_new = {"select": [f"model:{code}"], "resolutions": {f"model:{code}": "new"}}
        second = stage(env, package, **as_new).json()
        [item] = second["items"]
        fresh = item["code"]
        assert AUTO.fullmatch(fresh) and fresh != code
        room(0)
        error(save(env, "owner", {code: rule, fresh: rule}))
        assert slots(env) - before == {(env.sid, code)}, "没存上就不占"
        room(1)
        assert save(env, "owner", {code: rule, fresh: rule}).status_code == 200
        assert slots(env) - before == {(env.sid, code), (env.sid, fresh)}
        result = confirm(env, second["change_id"]).json()
        assert result["state"] == "published", result
        fail_switch(env, monkeypatch, result["deployment_id"])
        applying.reconcile(env.factory)
        assert fresh in production(env)["row_policies"]
        done = run(env, request(env))
        assert done.status == "succeeded", done.error
        newest, filters = filtered(env, fresh)
        assert newest != own and filters == [("orders.name", [f"值-{policy_id}"])]
        assert save(env, "owner", {code: rule, fresh: FREE}).status_code == 200
        assert slots(env) - before == {(env.sid, code)}


def test_importing_a_model_over_the_limit_never_turns_into_unrestricted(env: Env, room) -> None:  # noqa: F811

    package, _target, report = both(env, "quota")
    room(0)
    staged = stage(env, package).json()
    chosen = production(env)["row_policies"]
    error(save(env, "owner", chosen | {report: RULE}))
    held = confirm(env, staged["change_id"]).json()
    assert held["state"] == "blocked" and held["blockers"][0]["kind"] == "row_policy", held
    assert production(env)["row_policies"] == chosen
    assert env.call("GET", f"/resources/model/{report}").status_code == 404

    room(1)
    assert save(env, "owner", chosen | {report: VIEWS}).status_code == 200
    assert confirm(env, staged["change_id"]).json()["state"] == "published"


def test_built_in_demo_models_are_free_but_only_where_they_were_seeded(
    env: Env,  # noqa: F811
    room,
    other_space,
) -> None:

    scenario = next(s for s in SCENARIOS if s.key == "sales")
    code = scenario.models[0].id
    demo_space = seeder._space_id(scenario)
    with env.factory() as session:
        before = row_policy_quota.occupied(session)
        if session.connection().scalar(
            text("SELECT 1 FROM workspace WHERE id = :s"), {"s": demo_space}
        ):
            pytest.skip("这个测试库里已经播种过演示空间")
    other_space({code: RULE, f"{code}_copy": RULE, "my_own": VIEWS}, space_id=demo_space)
    elsewhere = other_space({code: RULE})
    with env.factory() as session:
        added = row_policy_quota.occupied(session) - before
    assert added == {(demo_space, f"{code}_copy"), (demo_space, "my_own"), (elsewhere, code)}

    room(0)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        row = (
            session.query(CodeEnvironment).join(CodeRepo).filter(CodeRepo.space_id == demo_space)
        ).one()
        someone = Principal("user", "owner", "admin", tenant_id=env.tenant)

        choices = dict(row.row_policies)
        closed = {c: v for c, v in choices.items() if c != code}
        row_policy_quota.claim(session, someone, row, closed)
        assert row_policy_quota.refusal(session, someone, demo_space, [code]) is None
        full = row_policy_quota.refusal(session, someone, demo_space, ["another"])
        assert full is not None and "my_own" in full
        assert full.count(f"{code}（") == 1, "只列别的空间那个同名的，不列演示空间里自带的"
        session.rollback()


def test_an_enterprise_build_has_no_limit(env: Env, room, monkeypatch) -> None:  # noqa: F811

    room(0)
    monkeypatch.setattr(edition, "community_build", lambda: False)
    monkeypatch.delenv("SHUZI_LICENSE", raising=False)
    many = {f"m{i}": RULE for i in range(12)}
    assert save(env, "owner", many).status_code == 200


def test_the_build_check_does_not_depend_on_the_license_provider(monkeypatch) -> None:

    import ee

    monkeypatch.setattr(edition, "_provider", None)
    assert edition.community_build() is (not hasattr(ee, "register"))
