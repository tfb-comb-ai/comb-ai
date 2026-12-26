from __future__ import annotations

import threading
import time
import uuid

import pytest
from sqlalchemy import select, text

from db.code_models import CodeApply, CodeDeployment, CodeEnvironment, CodeRepo
from db.report_models import LibraryEntry
from db.space_models import Space
from modules.codebase import applying, deploy
from modules.codebase.codecs import Resource, report_id
from tests.test_code_deploy import (
    chart,
    codes,
    dataset,
    drop,
    env,  # noqa: F401  pytest
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def named(e: Env, name: str, metrics: list[str] | None = None) -> dict:
    document = chart(e)
    query = document["config"]["metricQuery"] | {"metrics": metrics or ["revenue_n"]}
    return document | {"config": document["config"] | {"metricQuery": query}}


def main_head(e: Env) -> str:
    return e.ok("GET", "")["head"]


def record_apply(e: Env, commit: str, resources: list[tuple[str, str, str]]) -> None:

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        repo_id = session.scalar(select(CodeRepo.id).where(CodeRepo.space_id == e.sid))
        session.add(
            CodeApply(
                id=str(uuid.uuid4()),
                tenant_id=e.tenant,
                repo_id=repo_id,
                created_by="owner",
                idempotency_key=str(uuid.uuid4()),
                base_commit="0" * 40,
                candidate_commit=commit,
                resources=[{"kind": k, "code": c, "op": op} for k, c, op in resources],
                state="applied",
            )
        )


def entry(e: Env, code: str) -> LibraryEntry | None:
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        return session.get(LibraryEntry, report_id(e.sid, "chart", code))


def to_switch(e: Env, deployment_id: str) -> None:

    from core.settings import get_settings

    for _ in range(20):
        with e.factory() as session:
            if session.get(CodeDeployment, deployment_id).phase == "switch":
                return
        deploy.advance(e.factory, get_settings(), deployment_id, chain=False)
    raise AssertionError("没推进到切换")


def setup_live(e: Env) -> None:
    sales, finance = codes(e)
    ship(
        e,
        [
            ("dataset", sales, dataset(e), {}),
            ("model", finance, model(e), {}),
            ("chart", "alpha", named(e, "甲"), {"name": "甲"}),
            ("chart", "gamma", named(e, "丙"), {"name": "丙"}),
        ],
    )
    assert run(e, request(e)).status == "succeeded"


def older_deployment(e: Env) -> str:

    return request(e)


def test_reports_applied_after_the_deployment_commit_are_written_from_main(env: Env) -> None:  # noqa: F811
    setup_live(env)
    deployment_id = older_deployment(env)

    ship(env, [("chart", "alpha", named(env, "甲·新"), {"name": "甲·新"})])
    ship(env, [("chart", "beta", named(env, "乙"), {"name": "乙"})])
    drop(env, [("chart", "gamma")])
    head = main_head(env)
    record_apply(
        env,
        head,
        [("chart", "alpha", "save"), ("chart", "beta", "save"), ("chart", "gamma", "delete")],
    )
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.get(LibraryEntry, report_id(env.sid, "chart", "gamma")).deleted_at = text("now()")

    done = run(env, deployment_id)
    assert done.status == "succeeded", done.error
    assert entry(env, "alpha").name == "甲·新"
    assert entry(env, "beta") is not None and entry(env, "beta").deleted_at is None
    assert entry(env, "gamma").deleted_at is not None
    assert any("之后有更新的应用" in item["message"] for item in done.log)


def test_a_deployment_of_an_explicit_commit_does_not_keep_later_applies(env: Env) -> None:  # noqa: F811

    setup_live(env)
    old = main_head(env)
    ship(env, [("chart", "alpha", named(env, "甲·新"), {"name": "甲·新"})])
    record_apply(env, main_head(env), [("chart", "alpha", "save")])
    assert run(env, request(env, commit=old)).status == "succeeded"
    assert entry(env, "alpha").name == "甲"


def test_a_later_applied_report_that_no_longer_fits_the_new_model_fails_the_deployment(
    env: Env,  # noqa: F811
) -> None:

    setup_live(env)
    deployment_id = older_deployment(env)
    ship(env, [("chart", "alpha", named(env, "甲·坏", ["revenue_gone"]), {"name": "甲·坏"})])
    record_apply(env, main_head(env), [("chart", "alpha", "save")])
    done = run(env, deployment_id)
    assert done.status == "failed"
    assert "甲·坏" in done.error and "先改报表" in done.error
    assert entry(env, "alpha").name == "甲"


def test_switch_waits_for_an_apply_holding_the_environment_lock(env: Env) -> None:  # noqa: F811

    from core.settings import get_settings

    setup_live(env)
    deployment_id = older_deployment(env)
    ship(env, [("chart", "alpha", named(env, "甲·新"), {"name": "甲·新"})])
    head = main_head(env)
    to_switch(env, deployment_id)

    holder = env.factory()
    holder.info["tenant_id"] = env.tenant
    repo_id = holder.scalar(select(CodeRepo.id).where(CodeRepo.space_id == env.sid))
    holder.execute(
        select(CodeEnvironment.id)
        .where(CodeEnvironment.repo_id == repo_id, CodeEnvironment.name == "production")
        .with_for_update()
    )
    finished = threading.Event()

    def switch() -> None:
        deploy.advance(env.factory, get_settings(), deployment_id)
        finished.set()

    worker = threading.Thread(target=switch)
    worker.start()
    time.sleep(1.5)
    assert not finished.is_set(), "切换没有等环境锁"
    holder.add(
        CodeApply(
            id=str(uuid.uuid4()),
            tenant_id=env.tenant,
            repo_id=repo_id,
            created_by="owner",
            idempotency_key=str(uuid.uuid4()),
            base_commit="0" * 40,
            candidate_commit=head,
            resources=[{"kind": "chart", "code": "alpha", "op": "save"}],
            state="applied",
        )
    )
    holder.commit()
    holder.close()
    worker.join(timeout=60)
    assert finished.is_set()
    with env.factory() as session:
        assert session.get(CodeDeployment, deployment_id).status == "succeeded"
    assert entry(env, "alpha").name == "甲·新"


def test_switch_and_a_save_holding_the_space_row_do_not_deadlock(env: Env) -> None:  # noqa: F811

    from core.settings import get_settings

    setup_live(env)
    ship(env, [("chart", "delta", named(env, "丁"), {"name": "丁"})])
    deployment_id = request(env)
    to_switch(env, deployment_id)

    saver = env.factory()
    saver.info["tenant_id"] = env.tenant
    saver_pid = saver.scalar(text("SELECT pg_backend_pid()"))
    repo_id = saver.scalar(select(CodeRepo.id).where(CodeRepo.space_id == env.sid))
    saver.execute(text("SELECT id FROM workspace WHERE id = :sid FOR UPDATE"), {"sid": env.sid})
    worker = threading.Thread(
        target=lambda: deploy.advance(env.factory, get_settings(), deployment_id)
    )
    worker.start()

    with env.factory() as probe:
        for _ in range(300):
            if probe.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid))"
                ),
                {"pid": saver_pid},
            ):
                break
            probe.rollback()
            time.sleep(0.1)
        else:
            raise AssertionError("切换没有等空间行")
    saver.execute(text("SET LOCAL lock_timeout = '20s'"))
    saver.execute(
        select(CodeEnvironment.id)
        .where(CodeEnvironment.repo_id == repo_id, CodeEnvironment.name == "production")
        .with_for_update()
    )
    saver.commit()
    saver.close()
    worker.join(timeout=60)
    assert not worker.is_alive()
    with env.factory() as session:
        done = session.get(CodeDeployment, deployment_id)
        assert done.status == "succeeded", done.error
    assert entry(env, "delta").name == "丁"


def test_models_in_flight_lists_models_changed_by_the_running_deployment(env: Env) -> None:  # noqa: F811
    setup_live(env)
    _sales, finance = codes(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert applying.models_in_flight(session, repo) == {}

    ship(env, [("chart", "alpha", named(env, "甲·新"), {"name": "甲·新"})])
    only_reports = request(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert applying.models_in_flight(session, repo) == {}
    assert run(env, only_reports).status == "succeeded"

    changed = model(env) | {"description": "改了说明"}
    ship(env, [("model", finance, changed, {})])
    deployment_id = request(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        assert applying.models_in_flight(session, repo) == {finance: deployment_id}


def test_report_models_reads_charts_dashboards_and_explore_reports() -> None:
    files = {
        "r/a/chart.yaml": "name: a\nmodel: m1\nview: v\n",
        "r/b/chart.yaml": "name: b\nmodel: m2\nview: v\n",
        "r/d/dashboard.yaml": (
            "name: d\ntiles:\n- type: saved_chart\n  properties:\n    chart: a\n"
            "- type: saved_chart\n  properties:\n    chart_key: k\n"
        ),
        "r/d/charts/k.yaml": "model: m3\nview: v\n",
        "r/p/perspective.yaml": "name: p\nmodel: m4\nview: v\n",
        "r/g/graphic.yaml": "name: g\ndataset: ds\ntable: t\n",
        "r/app/dataapp.yaml": "name: app\n",
    }
    of = lambda kind, code, directory: applying.report_models(  # noqa: E731
        files, Resource(kind, code, directory)
    )
    assert of("chart", "a", "r/a") == {"m1"}
    assert of("dashboard", "d", "r/d") == {"m1", "m3"}
    assert of("perspective", "p", "r/p") == {"m4"}
    assert of("graphic", "g", "r/g") == set()
    assert of("dataapp", "app", "r/app") == set()


def enable_apply(e: Env) -> None:

    production = e.ok("GET", "/environments")[0]
    e.ok(
        "PUT",
        "/environments/production",
        json={"auto_deploy": True, "expected_revision": production["revision"]},
    )
    assert e.ok("GET", "")["apply_ready"], e.ok("GET", "")["apply_blocked_reason"]


def current(e: Env, code: str, kind: str = "chart") -> dict:
    return e.ok("GET", f"/resources/{kind}/{code}")


def save_item(e: Env, code: str, name: str, metrics: list[str] | None = None) -> dict:
    return {
        "kind": "chart",
        "code": code,
        "op": "save",
        "definition": named(e, name, metrics),
        "name": name,
        "base": current(e, code)["files"],
    }


def apply(e: Env, items: list[dict], *, key: str | None = None, user: str = "owner", **extra):
    return e.call(
        "POST",
        "/apply",
        user,
        json={"idempotency_key": key or str(uuid.uuid4()), "items": items, **extra},
    )


def live_ready(e: Env) -> None:
    setup_live(e)
    enable_apply(e)


def deployed(e: Env) -> str | None:
    return e.ok("GET", "/environments")[0]["deployed_commit"]


def test_applying_a_chart_takes_effect_at_once(env: Env) -> None:  # noqa: F811
    live_ready(env)
    before = main_head(env)
    response = apply(env, [save_item(env, "alpha", "甲·新")])
    assert response.status_code == 200, response.text
    record = response.json()
    assert record["state"] == "applied", record["error"]
    head = main_head(env)
    assert head != before and record["candidate_commit"] == head
    assert record["environment_commit"] == head == deployed(env)
    assert entry(env, "alpha").name == "甲·新"

    detail = env.ok("GET", f"/commits/{head}")
    assert detail["parents"] == [before]
    directory = current(env, "alpha")["directory"]
    assert detail["changes"] and all(
        c["path"].startswith(directory + "/") for c in detail["changes"]
    )


def test_an_apply_via_the_assistant_is_audited_with_the_session(env: Env) -> None:  # noqa: F811

    live_ready(env)
    session_id = str(uuid.uuid4())
    body = {"idempotency_key": str(uuid.uuid4()), "items": [save_item(env, "alpha", "甲·助手")]}
    response = env.client.request(
        "POST",
        f"/api/v1/spaces/{env.sid}/code/apply",
        headers=env.auth("owner")
        | {"X-Shuzi-Via": "assistant", "X-Shuzi-Assistant-Session": session_id},
        json=body,
    )
    assert response.status_code == 200, response.text
    record = response.json()
    plain = apply(env, [save_item(env, "alpha", "甲·手改")]).json()

    def audited(resource: str) -> list:
        with env.factory() as session:
            return [
                row[0]
                for row in session.execute(
                    text(
                        "SELECT detail FROM audit_log"
                        " WHERE action = 'code.apply.assistant' AND resource = :r"
                    ),
                    {"r": resource},
                )
            ]

    assert audited(record["id"]) == [
        {"items": [{"kind": "chart", "code": "alpha"}], "session": session_id}
    ]
    assert audited(plain["id"]) == []

    assisted = env.ok("GET", f"/commits/{record['candidate_commit']}")["message"]
    assert assisted.endswith(f"\n\nAI-Assisted: {session_id}"), assisted
    assert "AI-Assisted" not in env.ok("GET", f"/commits/{plain['candidate_commit']}")["message"]


def test_create_move_and_delete_in_one_apply(env: Env) -> None:  # noqa: F811
    live_ready(env)
    new = {
        "kind": "chart",
        "code": "beta",
        "op": "save",
        "definition": named(env, "乙"),
        "name": "乙",
        "directory": "beta",
    }
    move = {
        "kind": "chart",
        "code": "alpha",
        "op": "move",
        "parent": "季度",
        "base": current(env, "alpha")["files"],
    }
    gone = {
        "kind": "chart",
        "code": "gamma",
        "op": "delete",
        "base": current(env, "gamma")["files"],
    }
    record = apply(env, [new, move, gone]).json()
    assert record["state"] == "applied", record["error"]
    assert entry(env, "beta").name == "乙"
    assert current(env, "alpha")["directory"] == "季度/alpha"
    assert entry(env, "gamma").deleted_at is not None
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        folder = session.get(LibraryEntry, entry(env, "alpha").parent_id)
        assert folder is not None and folder.name == "季度"


def test_a_failed_apply_changes_nothing_and_the_same_key_returns_it(env: Env) -> None:  # noqa: F811
    live_ready(env)
    before = main_head(env)
    first = apply(env, [save_item(env, "alpha", "甲·坏", ["revenue_gone"])], key="k-fail").json()
    assert first["state"] == "failed" and "revenue_gone" in first["error"]
    assert main_head(env) == before and entry(env, "alpha").name == "甲"
    again = apply(env, [save_item(env, "alpha", "甲·坏", ["revenue_gone"])], key="k-fail").json()
    assert again["id"] == first["id"]


def test_a_retry_after_the_client_timed_out_returns_the_committed_record(env: Env) -> None:  # noqa: F811

    live_ready(env)
    item = save_item(env, "alpha", "甲·新")
    first = apply(env, [item], key="k-timeout").json()
    assert first["state"] == "applied", first["error"]
    head = main_head(env)
    again = apply(env, [item], key="k-timeout")
    assert again.status_code == 200, again.text
    assert again.json()["id"] == first["id"] and again.json()["state"] == "applied"
    assert main_head(env) == head


def test_checks_before_applying_write_nothing(env: Env) -> None:  # noqa: F811
    live_ready(env)
    before = main_head(env)
    stale = save_item(env, "alpha", "甲·新") | {"base": {}}
    response = apply(env, [stale], key="k-stale")
    assert response.status_code == 409 and response.json()["error"]["code"] == "EDIT_CONFLICT"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert (
            session.scalar(select(CodeApply).where(CodeApply.idempotency_key == "k-stale")) is None
        )

    assert apply(env, [{"kind": "file", "code": "x"}]).status_code == 422
    doubled = [save_item(env, "alpha", "甲·新"), save_item(env, "alpha", "甲·又")]
    assert apply(env, doubled).status_code == 400
    assert main_head(env) == before


def test_spaces_that_need_approval_cannot_apply(env: Env) -> None:  # noqa: F811
    live_ready(env)
    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": False,
            "allow_self_approval": True,
        },
    )
    response = apply(env, [save_item(env, "alpha", "甲·新")])
    assert response.status_code == 409 and response.json()["error"]["code"] == "APPLY_NOT_AVAILABLE"


def test_a_report_changed_in_my_draft_needs_a_decision(env: Env) -> None:  # noqa: F811
    live_ready(env)
    draft = env.ok("POST", "/draft")["id"]
    env.ok(
        "PUT",
        f"/changes/{draft}/resources/chart/alpha",
        json={
            "definition": named(env, "甲·草稿"),
            "name": "甲·草稿",
            "base": current(env, "alpha")["files"],
        },
    )
    env.write(draft, "notes.md", "留着\n", "owner")
    response = apply(env, [save_item(env, "alpha", "甲·新")])
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "DRAFT_HAS_CHANGES" and error["params"]["resources"] == [
        {"kind": "chart", "code": "alpha"}
    ]
    record = apply(env, [save_item(env, "alpha", "甲·新")], discard_draft=True).json()
    assert record["state"] == "applied", record["error"]
    items = {(i["kind"], i["code"]) for i in env.ok("GET", "/draft")["items"]}
    assert ("chart", "alpha") not in items and ("file", "notes.md") in items


def test_reports_using_a_model_that_is_being_deployed_must_wait(env: Env) -> None:  # noqa: F811
    live_ready(env)
    _sales, finance = codes(env)
    ship(env, [("model", finance, model(env) | {"description": "改了说明"}, {})])
    response = apply(env, [save_item(env, "alpha", "甲·新")])
    assert response.status_code == 409
    error = response.json()["error"]
    assert error["code"] == "MODEL_DEPLOYING" and error["params"]["models"] == [finance]

    app = {
        "kind": "dataapp",
        "code": "board_app",
        "op": "save",
        "definition": {"kind": "dataapp", "config": {"html": "<html></html>"}},
        "name": "看板应用",
        "directory": "board_app",
    }
    record = apply(env, [app]).json()
    assert record["state"] == "applied", record["error"]
    assert record["environment_commit"] is None


def test_applying_a_report_does_not_claim_resources_that_were_never_deployed(env: Env) -> None:  # noqa: F811

    def app(name: str) -> dict:
        return {"kind": "dataapp", "config": {"html": f"<p>{name}</p>"}}

    merged = ship(env, [("dataapp", "app_waiting", app("等上线"), {"name": "等上线"})])
    enable_apply(env)
    assert main_head(env) == merged and deployed(env) is None
    response = apply(
        env,
        [
            {
                "kind": "dataapp",
                "code": "app_now",
                "op": "save",
                "definition": app("现在就要"),
                "name": "现在就要",
                "directory": "app_now",
                "base": {},
            }
        ],
    )
    assert response.status_code == 200, response.text
    record = response.json()
    assert record["state"] == "applied", record["error"]
    assert record["candidate_commit"] == main_head(env)

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert (
            session.scalar(
                select(CodeDeployment.id)
                .join(CodeEnvironment, CodeEnvironment.id == CodeDeployment.environment_id)
                .join(CodeRepo, CodeRepo.id == CodeEnvironment.repo_id)
                .where(CodeRepo.space_id == env.sid)
            )
            is None
        )
        listed = {
            code: session.get(LibraryEntry, report_id(env.sid, "dataapp", code))
            for code in ("app_now", "app_waiting")
        }
    assert record["environment_commit"] is None and deployed(env) is None
    assert listed["app_now"] is not None and listed["app_waiting"] is None


def test_waiting_too_long_for_the_environment_lock_is_a_busy_conflict(env: Env) -> None:  # noqa: F811
    live_ready(env)
    before = main_head(env)
    holder = env.factory()
    holder.info["tenant_id"] = env.tenant
    repo_id = holder.scalar(select(CodeRepo.id).where(CodeRepo.space_id == env.sid))
    holder.execute(
        select(CodeEnvironment.id)
        .where(CodeEnvironment.repo_id == repo_id, CodeEnvironment.name == "production")
        .with_for_update()
    )
    try:
        response = apply(env, [save_item(env, "alpha", "甲·新")])
    finally:
        holder.rollback()
        holder.close()
    assert response.status_code == 409 and response.json()["error"]["code"] == "APPLY_BUSY"
    assert main_head(env) == before


def test_a_switch_holding_the_space_row_makes_apply_a_quick_busy_conflict(env: Env) -> None:  # noqa: F811

    live_ready(env)
    before = main_head(env)
    holder = env.factory()
    holder.info["tenant_id"] = env.tenant
    holder.execute(select(Space.id).where(Space.id == env.sid).with_for_update(key_share=True))

    release = threading.Timer(20, holder.rollback)
    release.start()
    started = time.monotonic()
    try:
        response = apply(env, [save_item(env, "alpha", "甲·新")])
        waited = time.monotonic() - started
    finally:
        release.join()
        holder.close()
    assert response.status_code == 409, response.text
    assert response.json()["error"]["code"] == "APPLY_BUSY"
    assert waited < 15
    assert main_head(env) == before


def _principal(e: Env):
    from modules.governance.tokens import Principal

    return Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=e.tenant)


def _apply_in_own_session(e: Env, body) -> object:
    from modules.governance.cube_context import bind

    principal = _principal(e)
    with e.factory() as session:
        bind(session, principal)
        try:
            record = applying.apply(session, principal, e.sid, body)
            session.commit()
            return record
        except Exception as error:  # noqa: BLE001
            session.rollback()
            return error


def test_the_same_key_twice_at_once_applies_once(env: Env) -> None:  # noqa: F811

    from contracts.code import CodeApplyRequest

    live_ready(env)
    before = main_head(env)
    body = CodeApplyRequest.model_validate(
        {"idempotency_key": "k-twice", "items": [save_item(env, "alpha", "甲·新")]}
    )
    gate = threading.Barrier(2)
    results: list[object] = []

    def go() -> None:
        gate.wait(timeout=30)
        results.append(_apply_in_own_session(env, body))

    workers = [threading.Thread(target=go) for _ in range(2)]
    for w in workers:
        w.start()
    for w in workers:
        w.join(timeout=90)
    assert len(results) == 2 and all(not isinstance(r, Exception) for r in results), results
    first, second = results
    assert first.id == second.id and first.state == "applied"
    head = main_head(env)
    assert env.ok("GET", f"/commits/{head}")["parents"] == [before]


def test_an_idempotency_key_collision_rereads_the_existing_record(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    from contracts.code import CodeApplyRequest

    live_ready(env)
    body = CodeApplyRequest.model_validate(
        {"idempotency_key": "k-collide", "items": [save_item(env, "alpha", "甲·新")]}
    )
    first = _apply_in_own_session(env, body)
    assert not isinstance(first, Exception) and first.state == "applied"
    head = main_head(env)
    real = applying._existing
    calls = {"n": 0}

    def blind_once(*args):
        calls["n"] += 1
        return None if calls["n"] == 1 else real(*args)

    monkeypatch.setattr(applying, "_existing", blind_once)
    second = _apply_in_own_session(env, body)
    assert not isinstance(second, Exception), second
    assert second.id == first.id and main_head(env) == head


@pytest.mark.parametrize("where", ["create_commit", "move_ref", "upsert_report", "record"])
def test_a_crash_anywhere_while_writing_leaves_everything_as_it_was(
    env: Env,  # noqa: F811
    monkeypatch,
    where: str,
) -> None:
    live_ready(env)
    before, before_deployed = main_head(env), deployed(env)

    def boom(*_args, **_kwargs):
        raise RuntimeError(f"故障注入：{where}")

    if where == "create_commit":
        monkeypatch.setattr(applying.engine, "create_commit", boom)
    elif where == "move_ref":
        real = applying.service._move_ref

        def after_move(*args, **kwargs):
            real(*args, **kwargs)
            boom()

        monkeypatch.setattr(applying.service, "_move_ref", after_move)
    elif where == "upsert_report":
        monkeypatch.setattr(deploy, "_upsert_report", boom)
    else:
        monkeypatch.setattr(applying, "record", boom)
    response = apply(env, [save_item(env, "alpha", "甲·新")])
    assert response.status_code == 200
    record = response.json()
    assert record["state"] == "failed" and "故障注入" in record["error"]
    assert main_head(env) == before and deployed(env) == before_deployed
    assert entry(env, "alpha").name == "甲"


class _DriverError(Exception):
    def __init__(self, sqlstate: str) -> None:
        super().__init__("canceling statement due to lock timeout")
        self.sqlstate = sqlstate


def test_a_lock_timeout_while_writing_rolls_back_the_request_and_can_be_retried(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    from sqlalchemy.exc import OperationalError

    live_ready(env)
    before = main_head(env)

    def wait_too_long(*_args, **_kwargs):
        raise OperationalError("SELECT 1 FOR UPDATE", {}, _DriverError("55P03"))

    monkeypatch.setattr(deploy, "_upsert_report", wait_too_long)
    item = save_item(env, "alpha", "甲·新")
    busy = apply(env, [item], key="k-busy")
    assert busy.status_code == 423, busy.text
    assert busy.json()["error"]["code"] == "RESOURCE_BUSY"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert (
            session.scalar(select(CodeApply).where(CodeApply.idempotency_key == "k-busy")) is None
        )
    assert main_head(env) == before and entry(env, "alpha").name == "甲"
    monkeypatch.undo()
    retried = apply(env, [item], key="k-busy")
    assert retried.status_code == 200 and retried.json()["state"] == "applied", retried.text


def test_a_platform_database_error_while_writing_hides_the_sql(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    from sqlalchemy.exc import ProgrammingError

    live_ready(env)

    def broken(*_args, **_kwargs):
        raise ProgrammingError(
            "UPDATE library_entry SET name = %(name)s",
            {"name": "参数里的值"},
            _DriverError("42P01"),
        )

    monkeypatch.setattr(deploy, "_upsert_report", broken)
    response = apply(env, [save_item(env, "alpha", "甲·新")])
    assert response.status_code == 200
    record = response.json()
    assert record["state"] == "failed"
    assert "平台数据库出错" in record["error"] and record["id"] in record["error"]
    assert "UPDATE" not in record["error"] and "参数里的值" not in record["error"]


def test_locking_production_reads_the_row_as_it_is_now(env: Env) -> None:  # noqa: F811

    live_ready(env)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        stale = applying.production(session, repo)
        seen = stale.revision
        with env.factory.begin() as other:
            other.info["tenant_id"] = env.tenant
            other.get(CodeEnvironment, stale.id).revision = seen + 1
        assert applying.production(session, repo).revision == seen
        assert applying.production(session, repo, lock=True).revision == seen + 1
        session.rollback()


def revert(e: Env, apply_id: str, **body):
    return e.call("POST", f"/applies/{apply_id}/revert", json=body)


def dataapp(html: str) -> dict:
    return {"kind": "dataapp", "config": {"html": html}}


def test_reverting_each_kind_of_change(env: Env) -> None:  # noqa: F811

    live_ready(env)
    alpha_dir = current(env, "alpha")["directory"]
    new = {
        "kind": "chart",
        "code": "beta",
        "op": "save",
        "definition": named(env, "乙"),
        "name": "乙",
        "directory": "beta",
    }
    move = {
        "kind": "chart",
        "code": "alpha",
        "op": "move",
        "parent": "季度",
        "base": current(env, "alpha")["files"],
    }
    gone = {
        "kind": "chart",
        "code": "gamma",
        "op": "delete",
        "base": current(env, "gamma")["files"],
    }
    applied = apply(env, [new, move, gone]).json()
    assert applied["state"] == "applied", applied["error"]

    result = revert(env, applied["id"]).json()
    assert result["record"]["state"] == "applied", result["record"]["error"]
    assert result["skipped"] == []
    assert current(env, "alpha")["directory"] == alpha_dir
    assert env.call("GET", "/resources/chart/beta").status_code == 404
    assert entry(env, "beta").deleted_at is not None
    assert entry(env, "gamma").deleted_at is None and entry(env, "gamma").name == "丙"

    assert revert(env, applied["id"]).json()["record"]["id"] == result["record"]["id"]


def test_reverting_a_multi_file_data_app(env: Env) -> None:  # noqa: F811
    live_ready(env)
    created = apply(
        env,
        [
            {
                "kind": "dataapp",
                "code": "app",
                "op": "save",
                "definition": dataapp("<p>一</p>"),
                "name": "应用",
                "directory": "app",
            }
        ],
    ).json()
    assert created["state"] == "applied", created["error"]
    changed = apply(
        env,
        [
            {
                "kind": "dataapp",
                "code": "app",
                "op": "save",
                "definition": dataapp("<p>二</p>"),
                "name": "应用",
                "base": current(env, "app", "dataapp")["files"],
            }
        ],
    ).json()
    assert changed["state"] == "applied", changed["error"]
    assert revert(env, changed["id"]).json()["record"]["state"] == "applied"
    assert current(env, "app", "dataapp")["definition"]["config"]["html"] == "<p>一</p>"


def test_reports_changed_after_the_apply_are_skipped(env: Env) -> None:  # noqa: F811
    live_ready(env)
    both = apply(env, [save_item(env, "alpha", "甲·新"), save_item(env, "gamma", "丙·新")]).json()
    later = apply(env, [save_item(env, "gamma", "丙·再")]).json()
    assert later["state"] == "applied"
    result = revert(env, both["id"]).json()
    assert [(s["kind"], s["code"]) for s in result["skipped"]] == [("chart", "gamma")]
    assert entry(env, "alpha").name == "甲" and entry(env, "gamma").name == "丙·再"


def test_changed_and_changed_back_still_counts_as_changed(env: Env) -> None:  # noqa: F811

    live_ready(env)
    first = apply(env, [save_item(env, "alpha", "甲·新")]).json()
    apply(env, [save_item(env, "alpha", "甲·再")])
    apply(env, [save_item(env, "alpha", "甲·新")])
    response = revert(env, first["id"])
    assert response.status_code == 409 and "都被改过" in response.json()["error"]["message"]
    assert entry(env, "alpha").name == "甲·新"


def test_activity_lists_applies_and_publishes_and_filters_by_resource(env: Env) -> None:  # noqa: F811
    live_ready(env)
    one = apply(env, [save_item(env, "alpha", "甲·新")], note="改甲").json()
    two = apply(env, [save_item(env, "gamma", "丙·新")]).json()
    failed = apply(env, [save_item(env, "gamma", "丙·坏", ["revenue_gone"])]).json()
    assert failed["state"] == "failed"
    items = env.ok("GET", "/activity")
    kinds = [(i["type"], i["id"]) for i in items]
    assert kinds[:3] == [("apply", failed["id"]), ("apply", two["id"]), ("apply", one["id"])]
    assert any(t == "publish" for t, _ in kinds)
    assert items[2]["title"] == "改甲"

    assert failed["id"] not in [i["id"] for i in env.ok("GET", "/activity", "maint")]
    only_alpha = env.ok("GET", "/activity", params={"kind": "chart", "code": "alpha"})
    assert one["id"] in [i["id"] for i in only_alpha] and two["id"] not in [
        i["id"] for i in only_alpha
    ]


def test_discarding_one_report_from_my_draft_keeps_the_rest(env: Env) -> None:  # noqa: F811

    live_ready(env)
    draft = env.ok("POST", "/draft")["id"]
    env.ok(
        "PUT",
        f"/changes/{draft}/resources/chart/alpha",
        json={
            "definition": named(env, "甲·草稿"),
            "name": "甲·草稿",
            "base": current(env, "alpha")["files"],
        },
    )
    env.write(draft, "notes.md", "留着\n", "owner")
    left = env.ok(
        "POST",
        "/draft/discard",
        json={"resources": [{"kind": "chart", "code": "alpha", "op": "save"}]},
    )
    items = {(i["kind"], i["code"]) for i in left["items"]}
    assert ("chart", "alpha") not in items and ("file", "notes.md") in items
