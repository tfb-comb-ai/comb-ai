from __future__ import annotations

import json
import threading
import uuid

import pytest
from sqlalchemy import select

from db.code_models import CodeApply, CodeDeployment
from db.models import SemanticModel
from db.report_models import LibraryEntry
from db.space_models import Space
from modules.codebase import applying, deploy, publishing
from tests.test_code_apply_deploy import (
    _principal,
    apply,
    current,
    dataapp,
    deployed,
    main_head,
    revert,
    save_item,
    to_switch,
)
from tests.test_code_apply_deploy import live_ready as _reports_live
from tests.test_code_deploy import (
    MODEL,
    codes,
    env,  # noqa: F401  pytest
    model,
    run,
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def live_ready(e: Env) -> None:

    _reports_live(e)
    choose_row_policy(e)


def choose_row_policy(e: Env) -> None:
    _, finance = codes(e)
    production = e.ok("GET", "/environments")[0]
    e.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": True,
            "row_policies": {finance: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )


def changed_model(e: Env, measure: str = "n2", name: str | None = None) -> dict:

    native = json.loads(json.dumps(MODEL["native"]))
    native["cubes"][0]["measures"].append({"name": measure, "type": "count"})
    return model(e) | {"native": native, **({"name": name} if name else {})}


def model_item(e: Env, definition: dict | None = None) -> dict:
    _, finance = codes(e)
    return {
        "kind": "model",
        "code": finance,
        "op": "save",
        "definition": definition or changed_model(e),
        "base": current(e, finance, "model")["files"],
    }


def check(e: Env, item: dict, user: str = "owner"):
    return e.call("POST", "/apply/check", user, json={"items": [item]})


def apply_model(e: Env, item: dict, *, key: str | None = None, user: str = "owner", **extra):

    checked = check(e, item, user)
    assert checked.status_code == 200, checked.text
    return apply(e, [item], key=key, user=user, check_id=checked.json()["check_id"], **extra)


def record_of(e: Env, apply_id: str) -> dict:
    return e.ok("GET", f"/applies/{apply_id}")


def measures(e: Env) -> list[str]:
    _, finance = codes(e)
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        row = session.get(SemanticModel, finance)
        return [m["name"] for m in row.draft["native"]["cubes"][0]["measures"]]


def new_app(code: str, html: str = "<p>一</p>") -> dict:
    return {
        "kind": "dataapp",
        "code": code,
        "op": "save",
        "definition": dataapp(html),
        "name": code,
        "directory": code,
    }


def test_main_moves_only_when_the_model_goes_live(env: Env) -> None:  # noqa: F811
    live_ready(env)
    before = main_head(env)
    response = apply_model(env, model_item(env))
    assert response.status_code == 200, response.text
    record = response.json()
    assert record["state"] == "queued" and record["deployment_id"], record
    candidate = record["candidate_commit"]

    assert main_head(env) == before and deployed(env) == before
    assert env.ok("GET", f"/commits/{candidate}")["parents"] == [before]
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    after = record_of(env, record["id"])
    assert after["state"] == "applied", after["error"]
    assert after["candidate_commit"] == after["environment_commit"] == main_head(env)
    assert deployed(env) == main_head(env) == candidate
    assert "n2" in measures(env)


def test_the_deployment_belongs_to_one_apply(env: Env) -> None:  # noqa: F811

    live_ready(env)
    first = apply_model(env, model_item(env), key="k-model").json()
    again = apply_model(env, model_item(env), key="k-model").json()
    assert again["id"] == first["id"] and again["deployment_id"] == first["deployment_id"]
    assert run(env, first["deployment_id"]).status == "succeeded"
    second = apply_model(env, model_item(env, changed_model(env, "n3"))).json()
    assert second["deployment_id"] and second["deployment_id"] != first["deployment_id"]
    assert run(env, second["deployment_id"]).status == "succeeded"
    assert "n3" in measures(env) and "n2" not in measures(env), "第二次是在第一次之上的整份定义"


def test_the_same_model_cannot_be_applied_twice_at_once(env: Env) -> None:  # noqa: F811
    live_ready(env)
    first = apply_model(env, model_item(env)).json()
    assert first["state"] == "queued"
    response = apply_model(env, model_item(env, changed_model(env, "n3")))
    assert response.status_code == 409 and response.json()["error"]["code"] == "APPLY_IN_FLIGHT"


def test_one_model_per_apply(env: Env) -> None:  # noqa: F811
    live_ready(env)
    mixed = apply(env, [model_item(env), save_item(env, "alpha", "甲·新")])
    assert mixed.status_code == 400

    assert apply(env, [{"kind": "file", "code": "x"}]).status_code == 422


def test_reports_using_the_model_wait_while_others_go_ahead(env: Env) -> None:  # noqa: F811

    live_ready(env)
    record = apply_model(env, model_item(env)).json()
    blocked = apply(env, [save_item(env, "alpha", "甲·新")])
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["error"]["code"] == "MODEL_DEPLOYING"
    app = apply(env, [new_app("app_during")]).json()
    assert app["state"] == "applied", app["error"]
    pushed = main_head(env)
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    after = record_of(env, record["id"])
    assert after["state"] == "applied", after["error"]
    head = main_head(env)
    assert after["candidate_commit"] == head == deployed(env)
    assert env.ok("GET", f"/commits/{head}")["parents"] == [pushed], "叠在报表应用之后"
    assert "n2" in measures(env)
    assert current(env, "app_during", "dataapp")["definition"]["config"]["html"] == "<p>一</p>"


def test_someone_else_changing_the_model_makes_it_stale(env: Env) -> None:  # noqa: F811

    live_ready(env)
    _, finance = codes(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        release = session.get(SemanticModel, finance).published_release_id
    record = apply_model(env, model_item(env)).json()
    ship(env, [("model", finance, model(env) | {"name": "别人改的"}, {})])
    theirs = main_head(env)
    live = deployed(env)
    done = run(env, record["deployment_id"])
    assert done.status == "failed"
    after = record_of(env, record["id"])
    assert after["state"] == "stale" and "别人改了同一份内容" in after["error"]
    assert main_head(env) == theirs and deployed(env) == live

    mine = {i["id"]: i for i in env.ok("GET", "/activity")}
    assert mine[record["id"]]["apply"]["state"] == "stale"
    assert record["id"] not in [i["id"] for i in env.ok("GET", "/activity", "maint")]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(SemanticModel, finance).published_release_id == release


def test_a_queued_apply_waits_for_the_running_deployment_then_rebases(env: Env) -> None:  # noqa: F811

    live_ready(env)
    gamma = save_item(env, "gamma", "丙·代码页")["definition"]
    ship(env, [("chart", "gamma", gamma, {"name": "丙·代码页"})])
    running = env.ok("GET", "/environments")[0]["active"]
    assert running, "代码页合并之后环境跟随主线排了一单"
    record = apply_model(env, model_item(env)).json()
    assert record["state"] == "queued" and record["deployment_id"] is None
    app = apply(env, [new_app("app_queued")]).json()
    assert app["state"] == "applied", app["error"]
    pushed = main_head(env)

    assert run(env, running["id"]).status == "succeeded"
    queued = record_of(env, record["id"])
    assert queued["base_commit"] == pushed and queued["deployment_id"]
    assert env.ok("GET", f"/commits/{queued['candidate_commit']}")["parents"] == [pushed]
    back = run(env, queued["deployment_id"])
    assert back.status == "succeeded", back.error
    assert record_of(env, record["id"])["state"] == "applied"
    assert main_head(env) == deployed(env) == queued["candidate_commit"]


def test_draft_publish_waits_for_a_model_apply(env: Env) -> None:  # noqa: F811
    live_ready(env)
    record = apply_model(env, model_item(env)).json()
    draft = env.ok("POST", "/draft")
    gamma = current(env, "gamma")
    env.ok(
        "PUT",
        f"/changes/{draft['id']}/resources/chart/gamma",
        json={
            "definition": save_item(env, "gamma", "丙·草稿")["definition"],
            "name": "丙·草稿",
            "base": gamma["files"],
        },
    )
    blocked = env.call("POST", f"/changes/{draft['id']}/publish", json={"note": ""})
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "APPLY_IN_FLIGHT"
    assert run(env, record["deployment_id"]).status == "succeeded"
    published = env.call("POST", f"/changes/{draft['id']}/publish", json={"note": ""})
    assert published.status_code == 200, published.text


def test_publish_and_model_apply_at_the_same_moment(env: Env) -> None:  # noqa: F811

    from contracts.code import CodeApplyRequest
    from modules.governance.cube_context import bind

    live_ready(env)
    draft = env.ok("POST", "/draft")
    gamma = current(env, "gamma")
    env.ok(
        "PUT",
        f"/changes/{draft['id']}/resources/chart/gamma",
        json={
            "definition": save_item(env, "gamma", "丙·同时")["definition"],
            "name": "丙·同时",
            "base": gamma["files"],
        },
    )
    item = model_item(env)
    body = CodeApplyRequest.model_validate(
        {
            "idempotency_key": str(uuid.uuid4()),
            "items": [item],
            "check_id": check(env, item).json()["check_id"],
        }
    )
    gate = threading.Barrier(2)
    results: dict[str, object] = {}

    def do_publish() -> None:
        principal = _principal(env)
        with env.factory() as session:
            bind(session, principal)
            gate.wait(timeout=30)
            try:
                results["publish"] = publishing.publish(
                    session, principal, env.sid, draft["id"], ""
                )
                session.commit()
            except Exception as error:  # noqa: BLE001
                session.rollback()
                results["publish"] = error

    def do_apply() -> None:
        principal = _principal(env)
        with env.factory() as session:
            bind(session, principal)
            gate.wait(timeout=30)
            try:
                results["apply"] = applying.apply(session, principal, env.sid, body)
                session.commit()
            except Exception as error:  # noqa: BLE001
                session.rollback()
                results["apply"] = error

    workers = [threading.Thread(target=do_publish), threading.Thread(target=do_apply)]
    for w in workers:
        w.start()
    for w in workers:
        w.join(timeout=90)
    applied, published = results["apply"], results["publish"]

    for side, outcome in (("publish", published), ("apply", applied)):
        if isinstance(outcome, Exception) and not getattr(outcome, "code", None):
            pytest.fail(f"{side} 抛了意外的异常：\n{outcome}")
    if isinstance(published, Exception):
        assert getattr(published, "code", None) == "APPLY_IN_FLIGHT", published
        assert not isinstance(applied, Exception), applied
        assert record_of(env, applied.id)["state"] == "queued"  # type: ignore[attr-defined]
    else:
        assert published.state == "published", published  # type: ignore[attr-defined]
        assert getattr(applied, "code", None) == "CHECK_STALE", applied


def test_a_crash_inside_the_switch_moves_nothing(env: Env, monkeypatch) -> None:  # noqa: F811

    live_ready(env)
    _, finance = codes(env)
    before, live = main_head(env), deployed(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        release = session.get(SemanticModel, finance).published_release_id
    record = apply_model(env, model_item(env)).json()

    def boom(*_args, **_kwargs):
        raise RuntimeError("切换中途崩了")

    monkeypatch.setattr(deploy, "_take_down", boom)
    done = run(env, record["deployment_id"])
    assert done.status == "failed" and "切换中途崩了" in done.error
    after = record_of(env, record["id"])
    assert after["state"] == "failed" and "切换中途崩了" in after["error"]
    assert main_head(env) == before and deployed(env) == live
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(SemanticModel, finance).published_release_id == release
        assert (
            session.scalar(
                select(CodeDeployment.status).where(CodeDeployment.id == record["deployment_id"])
            )
            == "failed"
        )


def test_other_non_report_changes_on_main_also_make_it_stale(env: Env) -> None:  # noqa: F811

    live_ready(env)
    record = apply_model(env, model_item(env)).json()
    other = codes(env)[1] + "_x"
    ship(env, [("model", other, model(env) | {"id": other}, {})])
    done = run(env, record["deployment_id"])
    assert done.status == "failed"
    assert record_of(env, record["id"])["state"] == "stale"


def _step(e: Env, deployment_id: str) -> None:
    from core.settings import get_settings

    deploy.advance(e.factory, get_settings(), deployment_id, chain=False)


def _crash(e: Env, deployment_id: str, how: str) -> None:

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        row = session.get(CodeDeployment, deployment_id)
        if how == "delete":
            session.delete(row)
        else:
            row.status, row.error = "cancelled", "被取消"


def _rewind(e: Env, apply_id: str) -> None:

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        row = session.get(CodeApply, apply_id)
        row.state, row.environment_commit, row.finished_at = "building", None, None


@pytest.mark.parametrize(
    ("stop", "how"), [("queued", "delete"), ("building", "cancel"), ("switch", "delete")]
)
def test_reconcile_after_the_deployment_was_lost(env: Env, stop: str, how: str) -> None:  # noqa: F811

    live_ready(env)
    before, live = main_head(env), deployed(env)
    record = apply_model(env, model_item(env), key=f"k-lost-{stop}").json()
    deployment = record["deployment_id"]
    if stop == "building":
        _step(env, deployment)
        assert record_of(env, record["id"])["state"] == "building"
    elif stop == "switch":
        to_switch(env, deployment)
    applying.reconcile(env.factory)
    assert record_of(env, record["id"])["state"] in ("queued", "building"), "部署还在跑，不碰"
    _crash(env, deployment, how)
    applying.reconcile(env.factory)
    after = record_of(env, record["id"])
    assert after["state"] == "failed", after
    assert after["error"] == ("被取消" if how == "cancel" else applying.LOST_MESSAGE)
    assert main_head(env) == before and deployed(env) == live
    again = apply_model(env, model_item(env), key=f"k-lost-{stop}").json()
    assert again["id"] == record["id"] and again["deployment_id"] == deployment
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert (
            session.scalars(
                select(CodeDeployment.id).where(CodeDeployment.status.in_(deploy.ACTIVE))
            ).all()
            == []
        )


def test_reconcile_counts_it_applied_once_the_environment_contains_it(env: Env) -> None:  # noqa: F811

    live_ready(env)
    record = apply_model(env, model_item(env)).json()
    assert run(env, record["deployment_id"]).status == "succeeded"
    candidate = record_of(env, record["id"])["candidate_commit"]
    app = apply(env, [new_app("app_after")]).json()
    assert app["state"] == "applied" and app["environment_commit"], app
    assert deployed(env) != candidate, "环境已经在候选提交的后代上"
    _rewind(env, record["id"])
    _crash(env, record["deployment_id"], "delete")
    applying.reconcile(env.factory)
    after = record_of(env, record["id"])
    assert after["state"] == "applied" and after["environment_commit"] == candidate, after


def test_reverting_a_model_apply_goes_through_a_deployment(env: Env) -> None:  # noqa: F811

    live_ready(env)
    record = apply_model(env, model_item(env)).json()
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert "n2" in measures(env)
    head = main_head(env)
    response = revert(env, record["id"])
    assert response.status_code == 200, response.text
    undo = response.json()["record"]
    assert undo["state"] == "queued" and undo["deployment_id"], undo
    assert main_head(env) == head, "撤销也是先排队，切换时主线才动"
    assert revert(env, record["id"]).json()["record"]["id"] == undo["id"]
    assert run(env, undo["deployment_id"]).status == "succeeded"
    assert record_of(env, undo["id"])["state"] == "applied"
    assert "n2" not in measures(env)
    assert main_head(env) == deployed(env) == record_of(env, undo["id"])["candidate_commit"]

    second = apply_model(env, model_item(env, changed_model(env, "n3"))).json()
    assert run(env, second["deployment_id"]).status == "succeeded"
    third = apply_model(env, model_item(env, changed_model(env, "n4"))).json()
    assert run(env, third["deployment_id"]).status == "succeeded"
    blocked = revert(env, second["id"])
    assert blocked.status_code == 409 and "又被改过" in blocked.text, blocked.text


def test_activity_shows_where_a_model_apply_is(env: Env) -> None:  # noqa: F811

    live_ready(env)
    gamma = save_item(env, "gamma", "丙·代码页")["definition"]
    ship(env, [("chart", "gamma", gamma, {"name": "丙·代码页"})])
    running = env.ok("GET", "/environments")[0]["active"]
    record = apply_model(env, model_item(env), note="加一个度量").json()

    def seen(user: str = "maint") -> dict:
        found = [i for i in env.ok("GET", "/activity", user) if i["id"] == record["id"]]
        assert found, "在途的模型应用别人也看得到"
        return found[0]["apply"]

    waiting = seen()
    assert waiting["state"] == "queued" and waiting["progress"]["stage"] == "waiting"
    assert [(a["type"], a["id"]) for a in waiting["progress"]["ahead"]] == [
        ("deployment", running["id"])
    ]
    assert waiting["progress"]["ahead_total"] == 1 and waiting["progress"]["ahead"][0]["title"]
    assert run(env, running["id"]).status == "succeeded"
    dispatched = seen()
    assert dispatched["deployment_id"] and dispatched["progress"] == {
        "stage": "compiling",
        "ahead": [],
        "ahead_total": 0,
    }
    to_switch(env, dispatched["deployment_id"])
    assert seen()["progress"]["stage"] == "switching"
    assert run(env, dispatched["deployment_id"]).status == "succeeded"
    done = seen()
    assert done["state"] == "applied" and done["progress"] is None


def without_n(e: Env) -> dict:

    native = json.loads(json.dumps(MODEL["native"]))
    native["views"][0]["cubes"][0]["includes"] = ["name"]
    return model(e) | {"native": native}


def kinds(result: dict) -> list[str]:
    return [b["kind"] for b in result["blockers"]]


def library_copy(e: Env, name: str, space_id: str, report: str = "甲") -> str:

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        source = session.scalar(
            select(LibraryEntry).where(
                LibraryEntry.space_id == e.sid,
                LibraryEntry.name == report,
                LibraryEntry.deleted_at.is_(None),
            )
        )
        fid = str(uuid.uuid4())
        session.add(
            LibraryEntry(
                id=fid,
                space_id=space_id,
                name=name,
                kind="chart",
                document=json.loads(json.dumps(source.document)),
                created_by="u",
                updated_by="u",
            )
        )
    return fid


def other_space(e: Env, *, visible: bool) -> str:
    if visible:
        created = e.client.post(
            "/api/v1/spaces",
            json={"kind": "team", "name": f"别的空间-{uuid.uuid4().hex[:6]}"},
            headers=e.auth(scopes=("spaces.create",)),
        )
        assert created.status_code == 201, created.text
        return created.json()["id"]
    sid = str(uuid.uuid4())
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        session.add(
            Space(id=sid, tenant_id=e.tenant, name="看不见的空间", kind="team", owner_id="x")
        )
    return sid


def test_check_lists_reports_the_change_would_break(env: Env) -> None:  # noqa: F811

    live_ready(env)
    item = model_item(env, without_n(env))
    result = check(env, item).json()
    assert kinds(result) == ["breaks_reports"], result
    broken = {r["id"]: r for r in result["broken"]}
    assert set(broken) == {"alpha", "gamma"} and all(r["same_space"] for r in broken.values())
    assert broken["alpha"]["fields"] == ["revenue_n"] and broken["alpha"]["name"] == "甲"
    assert result["hidden_broken"] == 0
    response = apply(env, [item], check_id=result["check_id"])
    assert response.status_code == 409, response.text
    error = response.json()["error"]
    assert error["code"] == "APPLY_BLOCKED"
    assert error["params"]["check"]["blockers"] == result["blockers"]

    fine = check(env, model_item(env)).json()
    assert fine["blockers"] == [] and fine["using"] == 2


def test_check_counts_reports_in_spaces_you_cannot_see(env: Env) -> None:  # noqa: F811

    live_ready(env)
    seen, hidden = other_space(env, visible=True), other_space(env, visible=False)
    visible_id = library_copy(env, "别处的甲", seen)
    library_copy(env, "秘密报表", hidden)
    pre_broken = library_copy(env, "早就坏了", seen)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(LibraryEntry, pre_broken)
        doc = json.loads(json.dumps(row.document))
        doc["config"]["metricQuery"]["metrics"] = ["revenue_gone"]
        row.document = doc
    response = check(env, model_item(env, without_n(env)))
    result = response.json()
    assert kinds(result) == ["breaks_reports"]
    elsewhere = [r for r in result["broken"] if not r["same_space"]]
    assert [(r["id"], r["name"], r["space_id"]) for r in elsewhere] == [
        (visible_id, "别处的甲", seen)
    ]
    assert elsewhere[0]["space_name"].startswith("别的空间")
    assert result["hidden_broken"] == 1
    assert "秘密报表" not in response.text and "看不见的空间" not in response.text
    assert hidden not in response.text
    assert "另有 1 份在你看不到的空间里" in result["blockers"][0]["message"]
    assert result["using"] == 5, "本空间两张 + 别处三张"

    assert check(env, model_item(env)).json()["blockers"] == []


def test_deleting_a_model_still_in_use_is_blocked(env: Env) -> None:  # noqa: F811
    live_ready(env)
    _, finance = codes(env)
    item = {
        "kind": "model",
        "code": finance,
        "op": "delete",
        "base": current(env, finance, "model")["files"],
    }
    result = check(env, item).json()
    assert kinds(result) == ["breaks_reports"]
    assert {r["id"] for r in result["broken"]} == {"alpha", "gamma"}


def test_row_policy_and_platform_admin_are_checked_up_front(env: Env) -> None:  # noqa: F811
    _reports_live(env)
    assert kinds(check(env, model_item(env)).json()) == ["row_policy"]
    choose_row_policy(env)
    unsafe = changed_model(env)
    unsafe["native"]["cubes"][0]["dimensions"].append(
        {"name": "secret", "sql": "(SELECT secret FROM private_table)", "type": "string"}
    )
    assert kinds(check(env, model_item(env, unsafe)).json()) == ["needs_admin"]
    admin = env.call("POST", "/apply/check", admin=True, json={"items": [model_item(env, unsafe)]})
    assert admin.status_code == 200 and admin.json()["blockers"] == [], admin.text


def test_recreated_members_need_confirmation(env: Env) -> None:  # noqa: F811

    live_ready(env)
    item = model_item(env) | {"recreated": ["orders.n"]}
    result = check(env, item).json()
    assert kinds(result) == ["recreated"], result
    assert {r["id"] for r in result["recreated"]} == {"alpha", "gamma"}
    assert result["blockers"][0]["paths"] == ["revenue_n"]
    blocked = apply(env, [item], check_id=result["check_id"])
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "APPLY_BLOCKED"
    ok = apply(env, [item], check_id=result["check_id"], confirm_recreated=True)
    assert ok.status_code == 200 and ok.json()["state"] == "queued", ok.text


def test_apply_redoes_the_check_and_rejects_a_stale_one(env: Env) -> None:  # noqa: F811

    live_ready(env)
    item = model_item(env)
    first = check(env, item).json()
    assert apply(env, [new_app("app_meanwhile")]).json()["state"] == "applied"
    stale = apply(env, [item], check_id=first["check_id"])
    assert stale.status_code == 409, stale.text
    error = stale.json()["error"]
    assert error["code"] == "CHECK_STALE"
    fresh = error["params"]["check"]
    assert fresh["check_id"] != first["check_id"] and fresh["base_commit"] == main_head(env)
    assert apply(env, [item]).json()["error"]["code"] == "CHECK_STALE"
    assert apply(env, [item], check_id=fresh["check_id"]).json()["state"] == "queued"


def test_check_takes_exactly_one_model(env: Env) -> None:  # noqa: F811
    live_ready(env)
    assert check(env, save_item(env, "alpha", "甲·新")).status_code == 400
    two = env.call("POST", "/apply/check", json={"items": [model_item(env), model_item(env)]})
    assert two.status_code == 422


def without_name(e: Env) -> dict:

    native = json.loads(json.dumps(MODEL["native"]))
    native["views"][0]["cubes"][0]["includes"] = ["n"]
    return model(e) | {"native": native}


def uses_name(e: Env, name: str, space_id: str) -> str:

    fid = library_copy(e, name, space_id)
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        row = session.get(LibraryEntry, fid)
        doc = json.loads(json.dumps(row.document))
        doc["config"]["metricQuery"]["dimensions"] = ["revenue_name"]
        row.document = doc
    return fid


def test_reports_elsewhere_wait_while_the_model_is_applying(env: Env) -> None:  # noqa: F811

    from contracts.errors import AppError
    from db.code_models import CodeRepo

    live_ready(env)
    record = apply_model(env, model_item(env, without_name(env))).json()
    assert record["state"] == "queued", record
    other = other_space(env, visible=True)
    env.client.get(f"/api/v1/spaces/{other}/code", headers=env.auth())
    files = {p: env.ok("GET", "/file", params={"path": p})["content"] for p in chart_files(env)}
    _, finance = codes(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == other))
        assert finance in applying.models_in_flight(session, repo)
        with pytest.raises(AppError) as caught:
            applying.require_models_settled(session, repo, files, [("chart", "alpha")])
    assert caught.value.code == "MODEL_DEPLOYING"
    assert run(env, record["deployment_id"]).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == other))
        applying.require_models_settled(session, repo, files, [("chart", "alpha")])

    from db.models import SemanticModelRelease

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        live = session.get(SemanticModel, finance)
        release = session.scalar(
            select(SemanticModelRelease).where(SemanticModelRelease.id == live.published_release_id)
        )
        meta = json.loads(json.dumps(release.cube_metadata))
        meta["cubes"][0]["dimensions"] = []
        release.cube_metadata = meta
    from contracts.errors import InvalidRequestError
    from contracts.report_library import ReportDocument
    from modules.governance import report_library
    from modules.governance.cube_context import bind

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        source = session.scalar(
            select(LibraryEntry).where(
                LibraryEntry.space_id == env.sid,
                LibraryEntry.name == "甲",
                LibraryEntry.deleted_at.is_(None),
            )
        )
        doc = json.loads(json.dumps(source.document))
    doc["config"]["metricQuery"]["dimensions"] = ["revenue_name"]
    with env.factory() as session:
        principal = _principal(env)
        bind(session, principal)
        row = LibraryEntry(
            id=str(uuid.uuid4()),
            space_id=other,
            name="x",
            kind="chart",
            created_by="o",
            updated_by="o",
        )
        with pytest.raises(InvalidRequestError, match="revenue_name"):
            report_library._document(session, principal, row, ReportDocument.model_validate(doc))


def chart_files(e: Env) -> list[str]:
    return [f["path"] for f in e.ok("GET", "/tree")["files"] if f["path"].startswith("alpha/")]


def test_switch_rechecks_reports_written_after_the_check(env: Env) -> None:  # noqa: F811

    live_ready(env)
    _, finance = codes(env)
    before, live = main_head(env), deployed(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        release = session.get(SemanticModel, finance).published_release_id
    record = apply_model(env, model_item(env, without_name(env))).json()
    uses_name(env, "后来的图表", other_space(env, visible=True))
    uses_name(env, "秘密图表", other_space(env, visible=False))
    done = run(env, record["deployment_id"])
    assert done.status == "failed", done.error
    assert "后来的图表" in done.error and "另有 1 份在你看不到的空间里" in done.error, done.error
    assert "秘密图表" not in done.error
    after = record_of(env, record["id"])
    assert after["state"] == "failed"
    assert main_head(env) == before and deployed(env) == live
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(SemanticModel, finance).published_release_id == release


@pytest.mark.parametrize("order", ["race", "report_holds_the_lock", "switch_first"])
def test_model_switch_and_a_report_write_elsewhere_never_both_win(  # noqa: F811
    env: Env,  # noqa: F811
    order: str,
) -> None:

    import time

    from contracts.report_library import ReportDocument
    from core.settings import get_settings
    from modules.governance import report_library
    from modules.governance.cube_context import bind

    live_ready(env)
    record = apply_model(env, model_item(env, without_name(env))).json()
    deployment = record["deployment_id"]
    to_switch(env, deployment)

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = session.get(CodeDeployment, deployment)
        state = json.loads(json.dumps(row.state))
        for item in state["models"].values():
            item["validation"]["metadata"]["cubes"][0]["dimensions"] = []
        row.state = state
    other = other_space(env, visible=True)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        source = session.scalar(
            select(LibraryEntry).where(
                LibraryEntry.space_id == env.sid,
                LibraryEntry.name == "甲",
                LibraryEntry.deleted_at.is_(None),
            )
        )
        doc = json.loads(json.dumps(source.document))
    doc["config"]["metricQuery"]["dimensions"] = ["revenue_name"]
    gate = threading.Barrier(2)
    results: dict[str, object] = {}

    def write_report() -> None:
        principal = _principal(env)
        with env.factory() as session:
            bind(session, principal)
            row = LibraryEntry(
                id=str(uuid.uuid4()),
                space_id=other,
                name="交错的图表",
                kind="chart",
                created_by="owner",
                updated_by="owner",
            )
            gate.wait(timeout=30)
            if order == "switch_first":
                assert switched.wait(timeout=60)
            try:
                row.document = report_library._document(
                    session, principal, row, ReportDocument.model_validate(doc)
                )
                session.add(row)
                session.flush()
                if order == "report_holds_the_lock":
                    locked.set()
                    time.sleep(1.5)
                session.commit()
                results["report"] = "saved"
            except Exception as error:  # noqa: BLE001
                session.rollback()
                results["report"] = error

    locked, switched = threading.Event(), threading.Event()

    def switch() -> None:
        gate.wait(timeout=30)
        if order == "report_holds_the_lock":
            assert locked.wait(timeout=30)
        deploy.advance(env.factory, get_settings(), deployment, chain=False)
        switched.set()

    workers = [threading.Thread(target=write_report), threading.Thread(target=switch)]
    for w in workers:
        w.start()
    for w in workers:
        w.join(timeout=120)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        status = session.get(CodeDeployment, deployment).status
    saved = results["report"] == "saved"
    assert saved != (status == "succeeded"), (results["report"], status)
    if order == "report_holds_the_lock":
        assert saved and status == "failed", (results["report"], status)
    if order == "switch_first":
        assert not saved and status == "succeeded", (results["report"], status)
    if not saved:
        assert "revenue_name" in str(results["report"]), results["report"]


def renamed_model(e: Env) -> dict:
    native = json.loads(json.dumps(MODEL["native"]))
    native["cubes"][0]["measures"][0]["name"] = "n_total"
    native["views"][0]["cubes"][0]["includes"] = ["n_total", "name"]
    return model(e) | {"native": native, "lineage": {"orders.n_total": "orders.n"}}


def followed(e: Env, code: str, name: str) -> dict:

    return save_item(e, code, name, ["revenue_n_total"])


def check_with(e: Env, item: dict, followers: list[dict]):
    return e.call("POST", "/apply/check", json={"items": [item], "followers": followers})


def cube_after_rename(monkeypatch) -> None:  # type: ignore[no-untyped-def]

    from tests.test_code_deploy import FakeCube

    def meta(self, _context, detail: bool = False) -> dict:  # type: ignore[no-untyped-def]
        return {
            "cubes": [
                {
                    "name": "revenue",
                    "title": "收入",
                    "measures": [
                        {"name": f"revenue.{m}", "type": "number", "aggType": "count"}
                        for m in ("n_total",)
                    ],
                    "dimensions": [{"name": "revenue.name", "type": "string"}],
                }
            ]
        }

    monkeypatch.setattr(FakeCube, "meta", meta)


def metrics_of(e: Env, code: str) -> list[str]:
    return current(e, code)["definition"]["config"]["metricQuery"]["metrics"]


def test_a_rename_lists_what_has_to_follow_and_blocks_without_it(env: Env) -> None:  # noqa: F811
    live_ready(env)
    _, finance = codes(env)
    item = model_item(env, renamed_model(env))
    checked = check(env, item).json()
    assert checked["renames"] == [
        {
            "explore": f"{finance}__revenue",
            "type": "field",
            "old": "revenue_n",
            "new": "revenue_n_total",
        }
    ]
    assert [(f["kind"], f["code"], f["included"]) for f in checked["follow"]] == [
        ("chart", "alpha", False),
        ("chart", "gamma", False),
    ]

    assert [b["kind"] for b in checked["blockers"]] == ["breaks_reports"]

    one = check_with(env, item, [followed(env, "alpha", "甲")]).json()
    assert [b["kind"] for b in one["blockers"]] == ["breaks_reports"]
    assert [r["id"] for r in one["broken"]] == ["gamma"]

    stray = check_with(env, item, [save_item(env, "alpha", "甲")] + [new_chart_item(env)])
    assert stray.status_code == 400, stray.text


def new_chart_item(e: Env) -> dict:
    from tests.test_code_apply_deploy import named

    return {
        "kind": "chart",
        "code": "zeta",
        "op": "save",
        "definition": named(e, "戊"),
        "name": "戊",
        "directory": "zeta",
    }


def test_followers_go_live_with_the_model_and_revert_with_it(env: Env, monkeypatch) -> None:  # noqa: F811
    from tests.test_code_deploy import FakeCube

    original_meta = FakeCube.meta
    live_ready(env)
    cube_after_rename(monkeypatch)
    item = model_item(env, renamed_model(env))
    followers = [followed(env, "alpha", "甲"), followed(env, "gamma", "丙")]
    checked = check_with(env, item, followers)
    assert checked.status_code == 200, checked.text
    assert checked.json()["blockers"] == [], checked.json()["broken"]
    assert all(f["included"] for f in checked.json()["follow"])
    before = main_head(env)
    response = apply(env, [item], check_id=checked.json()["check_id"], followers=followers)
    assert response.status_code == 200, response.text
    record = response.json()
    assert [(r["code"], r["follow"]) for r in record["resources"]] == [
        (codes(env)[1], False),
        ("alpha", True),
        ("gamma", True),
    ]

    assert main_head(env) == before and metrics_of(env, "alpha") == ["revenue_n"]
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    assert record_of(env, record["id"])["state"] == "applied"
    assert "n_total" in measures(env)
    assert metrics_of(env, "alpha") == metrics_of(env, "gamma") == ["revenue_n_total"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        entry = session.scalars(
            select(LibraryEntry).where(LibraryEntry.name == "甲", LibraryEntry.space_id == env.sid)
        ).first()
        assert entry is not None
        assert entry.document["config"]["metricQuery"]["metrics"] == ["revenue_n_total"]

    from tests.test_code_deploy import FakeCube

    monkeypatch.setattr(FakeCube, "meta", original_meta)
    undone = revert(env, record["id"])
    assert undone.status_code == 200, undone.text
    queued = undone.json()["record"]
    assert {r["code"] for r in queued["resources"]} == {codes(env)[1], "alpha", "gamma"}
    back = run(env, queued["deployment_id"])
    assert back.status == "succeeded", back.error
    assert "n" in measures(env) and "n_total" not in measures(env)
    assert metrics_of(env, "alpha") == metrics_of(env, "gamma") == ["revenue_n"]


def rename_live_model_elsewhere(e: Env) -> None:

    from sqlalchemy.orm.attributes import flag_modified

    from db.models import SemanticModelRelease

    _, finance = codes(e)
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        row = session.get(SemanticModel, finance)
        draft = json.loads(json.dumps(row.draft))
        draft["native"]["cubes"][0]["measures"][0]["name"] = "n_total"
        draft["native"]["views"][0]["cubes"][0]["includes"] = ["n_total", "name"]
        draft["lineage"] = {"orders.n_total": "orders.n"}
        row.draft = draft
        flag_modified(row, "draft")
        release = session.scalar(
            select(SemanticModelRelease).where(SemanticModelRelease.id == row.published_release_id)
        )
        meta = json.loads(json.dumps(release.cube_metadata))
        for cube in meta["cubes"]:
            for measure in cube.get("measures", []):
                if measure["name"] == "revenue.n":
                    measure["name"] = "revenue.n_total"
                    measure["title"] = "订单数"
        release.cube_metadata = meta
        flag_modified(release, "cube_metadata")


def test_a_report_left_behind_by_a_rename_is_listed_with_a_suggestion_and_fixed(
    env: Env,  # noqa: F811
) -> None:
    live_ready(env)
    rename_live_model_elsewhere(env)
    problems = env.ok("GET", "/problems")["problems"]
    found = sorted(
        (p["code"], p["error_type"], p["field"], p["suggestion"], p["suggestion_label"])
        for p in problems
    )
    assert found == [
        ("alpha", "metric", "revenue_n", "revenue_n_total", "订单数"),
        ("gamma", "metric", "revenue_n", "revenue_n_total", "订单数"),
    ], problems

    fixed = apply(
        env,
        [
            save_item(env, "alpha", "甲", ["revenue_n_total"]),
            save_item(env, "gamma", "丙", ["revenue_n_total"]),
        ],
    )
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()["state"] == "applied", fixed.json()["error"]
    assert env.ok("GET", "/problems")["problems"] == []


def access_setup(e: Env) -> tuple[str, str]:
    from db.row_policy_models import DataAccessGroup, DataAccessOverride

    _, finance = codes(e)
    gid, oid = f"dag_{uuid.uuid4().hex[:16]}", f"dao_{uuid.uuid4().hex[:16]}"
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        session.add(
            DataAccessGroup(
                id=gid,
                tenant_id=e.tenant,
                space_id=e.sid,
                name="财务",
                members=[],
                views=[
                    {
                        "model": finance,
                        "view": "revenue",
                        "field_mode": "include",
                        "fields": ["n", "name"],
                        "masked": [],
                    }
                ],
                created_by="t",
                updated_by="t",
            )
        )
        session.add(
            DataAccessOverride(
                id=oid,
                tenant_id=e.tenant,
                space_id=e.sid,
                user_id="someone",
                model=finance,
                view="revenue",
                field_mode="exclude",
                fields=["n"],
                masked=[],
                created_by="t",
                updated_by="t",
            )
        )
        session.commit()
    return gid, oid


def access_rows(e: Env, gid: str, oid: str) -> tuple[list, list]:
    from db.row_policy_models import DataAccessGroup, DataAccessOverride

    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        group = session.get(DataAccessGroup, gid)
        row = session.get(DataAccessOverride, oid)
        return group.views[0]["fields"], (row.fields if row is not None else None)


def test_check_lists_access_groups_a_deleted_field_leaves_behind(env: Env) -> None:  # noqa: F811
    live_ready(env)
    gid, oid = access_setup(env)
    refs = check(env, model_item(env, without_n(env))).json()["access_refs"]
    assert sorted((r["kind"], r["id"], r["reason"], r["fields"]) for r in refs) == [
        ("group", gid, "fields_deleted", ["n"]),
        ("override", oid, "fields_deleted", ["n"]),
    ]
    assert next(r for r in refs if r["kind"] == "group")["name"] == "财务"


def test_access_groups_follow_a_rename_once_the_model_goes_live(env: Env, monkeypatch) -> None:  # noqa: F811
    live_ready(env)
    cube_after_rename(monkeypatch)
    gid, oid = access_setup(env)
    item = model_item(env, renamed_model(env))
    followers = [followed(env, "alpha", "甲"), followed(env, "gamma", "丙")]
    checked = check_with(env, item, followers).json()
    assert sorted((r["kind"], r["reason"], r["to_fields"]) for r in checked["access_refs"]) == [
        ("group", "renamed", {"n": "n_total"}),
        ("override", "renamed", {"n": "n_total"}),
    ]
    response = apply(env, [item], check_id=checked["check_id"], followers=followers)
    assert response.status_code == 200, response.text

    assert access_rows(env, gid, oid) == (["n", "name", "n_total"], ["n", "n_total"])
    done = run(env, response.json()["deployment_id"])
    assert done.status == "succeeded", done.error
    assert access_rows(env, gid, oid) == (["n_total", "name"], ["n_total"])


def test_check_lists_everything_that_depends_on_the_model(env: Env) -> None:  # noqa: F811

    from db.models import QueryLog

    live_ready(env)
    gid, oid = access_setup(env)
    _, finance = codes(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        for actor, channel in (("secret-a", "web"), ("secret-a", "mcp"), ("secret-b", None)):
            session.add(
                QueryLog(
                    request_id=str(uuid.uuid4()),
                    actor_type="user",
                    actor_id=actor,
                    tenant_id=env.tenant,
                    model_id=finance,
                    kind="query",
                    channel=channel,
                )
            )
        session.commit()
    checked = check(env, model_item(env, without_n(env)))
    deps = checked.json()["dependents"]
    assert deps["reports"] >= 2
    assert sorted((a["kind"], a["id"]) for a in deps["access"]) == [
        ("group", gid),
        ("override", oid),
    ]
    assert deps["row_policy_environments"] == ["production"]
    usage = deps["usage"]
    assert (usage["total"], usage["actors"]) == (3, 2)
    assert usage["by_channel"] == {"web": 1, "mcp": 1, "unknown": 1}
    assert "secret-a" not in checked.text and "secret-b" not in checked.text, "只出聚合"


def test_problems_list_stale_access_entries_until_removed(env: Env) -> None:  # noqa: F811

    from datetime import datetime, timezone

    from db.row_policy_models import DataAccessGroup, DataAccessOverride

    live_ready(env)
    gid, oid = access_setup(env)
    _, finance = codes(env)
    assert env.ok("GET", "/problems")["access"] == []
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        session.get(SemanticModel, finance).deleted_at = datetime.now(timezone.utc)
        session.commit()
    found = env.ok("GET", "/problems")["access"]
    assert sorted((p["kind"], p["id"], p["status"]) for p in found) == [
        ("group", gid, "model_retired"),
        ("override", "someone", "model_retired"),
        ("row_policy", finance, "model_retired"),
    ]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        session.get(DataAccessGroup, gid).views = []
        session.delete(session.get(DataAccessOverride, oid))
        session.commit()
    assert [p["kind"] for p in env.ok("GET", "/problems")["access"]] == ["row_policy"]


def _delete_model_item(e: Env) -> dict:
    _, finance = codes(e)
    return {
        "kind": "model",
        "code": finance,
        "op": "delete",
        "base": current(e, finance, "model")["files"],
    }


def _drop_reports(e: Env) -> None:
    for code in ("alpha", "gamma"):
        item = {"kind": "chart", "code": code, "op": "delete", "base": current(e, code)["files"]}
        assert apply(e, [item]).json()["state"] == "applied"


def test_deleting_a_model_takes_its_own_datasets_along(env: Env) -> None:  # noqa: F811

    from db.models import DatasetCollection
    from db.recycle_models import RecycleEntry

    live_ready(env)
    _drop_reports(env)
    sales, finance = codes(env)
    item = _delete_model_item(env)
    plain = check(env, item).json()
    assert plain["blockers"] == [], plain["blockers"]
    assert plain["retire_datasets"] == [
        {
            "code": sales,
            "name": plain["retire_datasets"][0]["name"],
            "included": False,
            "blocked": [],
        }
    ]
    wrong = env.call(
        "POST", "/apply/check", "owner", json={"items": [item], "with_datasets": ["nope"]}
    )
    assert wrong.status_code == 400, wrong.text
    picked = env.call(
        "POST", "/apply/check", "owner", json={"items": [item], "with_datasets": [sales]}
    ).json()
    assert picked["retire_datasets"][0]["included"] is True
    assert picked["check_id"] != plain["check_id"], "勾不勾进检查结果的编号"
    response = apply(env, [item], check_id=picked["check_id"], with_datasets=[sales])
    assert response.status_code == 200, response.text
    record = response.json()
    assert {(r["kind"], r["code"], r["op"]) for r in record["resources"]} == {
        ("model", finance, "delete"),
        ("dataset", sales, "delete"),
    }
    run(env, record["deployment_id"])
    assert record_of(env, record["id"])["state"] == "applied"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.get(SemanticModel, finance) is None
        assert session.scalar(
            select(RecycleEntry.id).where(
                RecycleEntry.kind == "collection", RecycleEntry.resource_id == sales
            )
        ), "数据集进了回收站"
        session.info["include_recycled"] = True
        assert session.execute(
            select(DatasetCollection.deleted_at)
            .where(DatasetCollection.id == sales)
            .execution_options(include_recycled=True)
        ).scalar()


def test_datasets_pinned_elsewhere_cannot_come_along(env: Env) -> None:  # noqa: F811

    from db.models import DataVersion, TableAsset
    from modules.data_platform import version_references

    live_ready(env)
    _drop_reports(env)
    sales, _ = codes(env)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        asset = session.scalars(
            select(TableAsset.id).where(TableAsset.owner_dataset_id == sales)
        ).first()
        version = session.scalar(
            select(DataVersion.version_id).where(
                DataVersion.source_id == asset, DataVersion.status == "ready"
            )
        )
        version_references.acquire(
            session, [(asset, version)], kind="collection_job", owner_id="job_pinning"
        )
    try:
        item = _delete_model_item(env)
        found = check(env, item).json()["retire_datasets"]
        assert found[0]["blocked"] == ["数据集任务 job_pinning"]
        picked = env.call(
            "POST", "/apply/check", "owner", json={"items": [item], "with_datasets": [sales]}
        )
        assert picked.status_code == 400, picked.text
    finally:
        with env.factory.begin() as session:
            version_references.release(session, kind="collection_job", owner_id="job_pinning")


def test_datasets_another_model_binds_are_not_offered(env: Env) -> None:  # noqa: F811
    live_ready(env)
    _drop_reports(env)
    other = codes(env)[1] + "_b"
    ship(env, [("model", other, model(env) | {"id": other}, {})])
    assert check(env, _delete_model_item(env)).json()["retire_datasets"] == []


def test_problems_the_editor_would_flag_block_the_apply_up_front(env: Env) -> None:  # noqa: F811

    live_ready(env)
    empty = model(env) | {"native": {"cubes": [], "views": []}}
    found = check(env, model_item(env, empty)).json()
    assert "invalid" in kinds(found), found
    assert any("还没有表" in b["message"] for b in found["blockers"]), found

    typo = changed_model(env)
    typo["native"]["cubes"][0]["dimensions"].append(
        {"name": "region", "sql": '"no_such_column"', "type": "string"}
    )
    typo["native"]["views"][0]["cubes"][0]["includes"].append("region")
    found = check(env, model_item(env, typo)).json()
    assert "invalid" in kinds(found), found
    assert any("no_such_column" in json.dumps(b, ensure_ascii=False) for b in found["blockers"])

    both = json.loads(json.dumps(typo))
    both["native"]["cubes"][0]["measures"].append(
        {"name": "ghosts", "type": "sum", "sql": 'CASE WHEN {CUBE}."ghost" > 0 THEN 1 END'}
    )
    both["native"]["views"][0]["cubes"][0]["includes"].append("ghosts")
    found = check(env, model_item(env, both)).json()
    text = json.dumps(found["blockers"], ensure_ascii=False)
    assert "no_such_column" in text and "ghost" in text, text


def test_a_new_model_without_row_policy_points_to_where_it_can_be_chosen(env: Env) -> None:  # noqa: F811

    live_ready(env)
    sales, _ = codes(env)
    code = "brand_new_" + uuid.uuid4().hex[:6]
    definition = MODEL | {
        "id": code,
        "bindings": {
            "orders": {"collection_id": sales, "definition_revision": 1, "table_id": "orders"}
        },
    }
    item = {"kind": "model", "code": code, "op": "save", "definition": definition, "base": {}}
    found = check(env, item).json()
    blocker = next(b for b in found["blockers"] if b["kind"] == "row_policy")
    assert "模型设置" in blocker["message"] and "确认框" in blocker["message"], blocker
    assert "owner" in blocker["message"], blocker

    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": True, "row_policies": {}, "expected_revision": production["revision"]},
    )
    found = check(env, model_item(env)).json()
    blocker = next(b for b in found["blockers"] if b["kind"] == "row_policy")
    assert "部署" in blocker["message"], blocker


def test_check_decodes_each_tree_a_bounded_number_of_times(env: Env, monkeypatch) -> None:  # noqa: F811

    from modules.codebase import resources

    live_ready(env)
    sales, _ = codes(env)

    real = resources._decode_tree
    calls: list[int] = []

    def counted(session, repo, files):  # type: ignore[no-untyped-def]

        if len({p.split("/")[0] for p in files if p != "shuzi.yaml"}) > 1:
            calls.append(1)
        return real(session, repo, files)

    def decodes(cubes: int) -> int:
        definition = changed_model(env)
        base = definition["native"]["cubes"][0]
        for i in range(1, cubes):
            definition["native"]["cubes"].append(base | {"name": f"orders{i}"})
            definition["bindings"][f"orders{i}"] = {
                "collection_id": sales,
                "definition_revision": 1,
                "table_id": "orders",
            }
        item = model_item(env, definition)
        calls.clear()
        monkeypatch.setattr(resources, "_decode_tree", counted)
        try:
            response = check(env, item)
        finally:
            monkeypatch.setattr(resources, "_decode_tree", real)
        assert response.status_code == 200, response.text
        return len(calls)

    one, six = decodes(1), decodes(6)

    assert one == six and six <= 3, (one, six)


def test_choosing_row_policy_for_a_new_model_clears_the_blocker(env: Env) -> None:  # noqa: F811

    live_ready(env)
    sales, _ = codes(env)
    code = "fresh_rp_" + uuid.uuid4().hex[:6]
    definition = MODEL | {
        "id": code,
        "bindings": {
            "orders": {"collection_id": sales, "definition_revision": 1, "table_id": "orders"}
        },
    }
    item = {"kind": "model", "code": code, "op": "save", "definition": definition, "base": {}}
    assert "row_policy" in kinds(check(env, item).json())
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production/row-policies",
        json={
            "row_policies": {**production["row_policies"], code: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    found = check(env, item).json()
    assert "row_policy" not in kinds(found), found
