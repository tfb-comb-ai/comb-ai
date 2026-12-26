# ruff: noqa: F811  pytest


from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import select, text, update

from core.error_text import redact
from core.settings import get_settings
from db import notices
from db.code_models import CodeChange, CodeDeployment, CodeEnvironment, CodeRepo, FactoryImportSeed
from db.models import CollectionJob, DatasetCollection, LandingJob
from db.notices import Notice
from db.space_models import Space
from modules.codebase import applying, deploy
from modules.codebase import inbox as inbox_module
from modules.codebase import notices as code_notices
from modules.codebase.migration import IMPORT_TITLE
from modules.data_platform import collection_builds, collection_jobs, landing
from modules.governance import log_retention
from tests.test_code_apply_deploy import apply, current, entry, named, save_item, setup_live
from tests.test_code_apply_deploy import live_ready as reports_live
from tests.test_code_apply_model import changed_model, model_item
from tests.test_code_apply_model import live_ready as model_live
from tests.test_code_apply_review import protect, submit
from tests.test_code_approval import approve, requested, send_back
from tests.test_code_deploy import FakeCube, codes, request, run, ship
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_publish import LOOSE, publish
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
    env,  # noqa: F401  pytest
)
from tests.test_inbox import failed_deployment, invite, repo_id, second_space, writing

pytestmark = pytest.mark.integration


def listed(e: Env, user: str, *, admin: bool = False, other_tenant: bool = False) -> list[dict]:
    response = e.client.get(
        "/api/v1/inbox", headers=e.auth(user, admin=admin, other_tenant=other_tenant)
    )
    assert response.status_code == 200, response.text
    return response.json()["notices"]


def kinds(e: Env, user: str) -> list[str]:
    return [n["kind"] for n in listed(e, user)]


def mark(e: Env, user: str, ids: list[str], **who) -> None:
    response = e.client.post("/api/v1/inbox/read", headers=e.auth(user, **who), json={"ids": ids})
    assert response.status_code == 204, response.text


def put(e: Env, user: str = "writer", **extra) -> str:

    values = {
        "tenant_id": e.tenant,
        "users": {user},
        "kind": "live",
        "event_key": uuid.uuid4().hex,
        "space_id": e.sid,
        "source": "change",
        "ref_id": "x",
        "title": "改动",
        **extra,
    }
    with writing(e) as session:
        notices.add(session, **values)
    return values["event_key"]


def test_only_the_recipient_reads_and_marks(env: Env) -> None:
    put(env, "writer")
    put(env, "maint")
    mine = listed(env, "writer")
    assert len(mine) == 1 and mine[0]["read"] is False
    assert mine[0]["space_id"] == env.sid
    for user in ("maint", "owner", "reader"):
        assert mine[0]["id"] not in [n["id"] for n in listed(env, user)], user
    assert mine[0]["id"] not in [n["id"] for n in listed(env, "boss", admin=True)]

    assert listed(env, "writer", other_tenant=True) == []
    mark(env, "maint", [mine[0]["id"]])
    mark(env, "boss", [mine[0]["id"]], admin=True)
    mark(env, "writer", [mine[0]["id"]], other_tenant=True)
    assert listed(env, "writer")[0]["read"] is False
    mark(env, "writer", [mine[0]["id"], "没有这一条"])
    assert listed(env, "writer")[0]["read"] is True
    assert listed(env, "maint")[0]["read"] is False


def test_reading_needs_a_login_and_ids(env: Env) -> None:
    assert env.client.post("/api/v1/inbox/read", json={"ids": ["x"]}).status_code == 401
    headers = env.auth("writer")
    for ids in ([], ["x"] * 201):
        response = env.client.post("/api/v1/inbox/read", headers=headers, json={"ids": ids})
        assert response.status_code == 422


def test_leaving_the_space_hides_its_notices(env: Env) -> None:

    other = second_space(env, {"writer": ["code.edit"]})
    put(other, "writer", title="走查订单", resources=[{"kind": "chart", "code": "cht_x"}])
    put(env, "writer")
    assert {n["space_id"] for n in listed(env, "writer")} == {env.sid, other.sid}
    removed = env.client.delete(
        f"/api/v1/spaces/{other.sid}/members/writer", headers=env.auth("owner")
    )
    assert removed.status_code in (200, 204), removed.text
    left = listed(env, "writer")
    assert {n["space_id"] for n in left} == {env.sid}
    assert "走查订单" not in str(left)


def test_an_archived_space_hides_its_notices(env: Env) -> None:
    other = second_space(env, {"writer": ["code.edit"]})
    put(other, "writer")
    with writing(env) as session:
        session.execute(update(Space).where(Space.id == other.sid).values(archived=True))
    assert listed(env, "writer") == []


def test_content_i_may_no_longer_see_is_left_out(env: Env) -> None:

    other = second_space(env, {"maint": ["code.review"]})
    put(other, "maint", resources=[{"kind": "dataset", "code": "salary"}], title="工资")
    put(other, "maint", source="deployment", detail="数据集 salary 构建失败", title="我的改动")
    put(other, "maint", resources=[{"kind": "chart", "code": "a"}], source="apply", detail="字段")
    found = {n["title"]: n["detail"] for n in listed(env, "maint")}
    assert found == {"我的改动": "", "改动": "字段"}
    invite(other, "maint", ["code.review", "datasets.view", "tables.view", "workflows.view"])
    assert "工资" in {n["title"] for n in listed(env, "maint")}


def test_hidden_notices_do_not_push_out_the_ones_i_may_see(env: Env, monkeypatch) -> None:

    other = second_space(env, {"maint": ["code.review"]})
    salary = [{"kind": "dataset", "code": "salary"}]
    for n in range(3):
        put(other, "maint", title=f"图{n}", resources=[{"kind": "chart", "code": "a"}])
    for _ in range(3):
        put(other, "maint", title="工资", resources=salary)
    monkeypatch.setattr(inbox_module, "NOTICE_LIMIT", 2)
    asked = []
    real = inbox_module.visibility.can_see

    def counted(session, principal, space, kind, code, closed=None):
        asked.append((kind, code))
        return real(session, principal, space, kind, code, closed)

    monkeypatch.setattr(inbox_module.visibility, "can_see", counted)
    assert [n["title"] for n in listed(env, "maint")] == ["图2", "图1"]
    assert sorted(asked) == [("chart", "a"), ("dataset", "salary")]
    monkeypatch.setattr(inbox_module, "NOTICE_BATCHES", 1)
    assert listed(env, "maint") == [], "只翻一批，里面都是看不到的"


def test_secrets_are_masked_before_they_are_stored(env: Env) -> None:
    detail = "连不上 postgresql://bob:hunter2@db:5432/x，password=letmein " + "长" * 400
    key = put(env, "writer", detail=detail)
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        stored = session.scalar(select(Notice).where(Notice.event_key == key)).detail
    assert "hunter2" not in stored and "letmein" not in stored and len(stored) <= notices.DETAIL
    assert redact("token: abc") == "token: ***"


def test_the_same_event_is_stored_once_and_never_for_the_actor(env: Env) -> None:
    key = put(env, "writer")
    put(env, "writer", event_key=key, title="又来一遍")
    put(env, "writer", actor="writer")
    assert [n["title"] for n in listed(env, "writer")] == ["改动"]


def test_an_approved_publish_tells_its_author(env: Env) -> None:
    change = requested(env)
    approve(env, change, "maint")
    notice = listed(env, "writer")[0]
    assert (notice["kind"], notice["source"], notice["ref_id"]) == ("approved", "change", change)
    assert notice["actor"] == "maint"
    assert listed(env, "maint") == [], "自己批的不通知自己"


def test_a_partly_approved_draft_is_not_announced_yet(env: Env) -> None:
    env.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 2})
    change = requested(env)
    approve(env, change, "maint")
    assert listed(env, "writer") == []
    approve(env, change, "maint2")
    assert kinds(env, "writer") == ["approved"]


def test_every_return_is_announced_with_its_reason(env: Env) -> None:
    change = requested(env)
    send_back(env, change, "maint", "口径写错了")
    assert [(n["kind"], n["detail"]) for n in listed(env, "writer")] == [("returned", "口径写错了")]
    env.write(change, "notes.md", "v2\n", "writer")
    publish(env, change, "writer")
    send_back(env, change, "maint", "还是不对")
    assert [n["detail"] for n in listed(env, "writer")] == ["还是不对", "口径写错了"]


def test_a_manual_change_is_announced_once(env: Env) -> None:
    change = env.change("writer")
    env.write(change, "a.md", "x\n", "writer")
    env.ok("POST", f"/changes/{change}/commit", "writer", json={})
    env.ship(change, "writer")
    assert kinds(env, "writer") == ["approved"]


def test_nothing_is_left_when_the_business_rolls_back(env: Env, monkeypatch) -> None:

    from contracts.errors import ConflictError

    change = requested(env)
    written: list[str] = []
    real = notices.add

    def spy(session, **kw):
        real(session, **kw)
        written.append(kw["kind"])

    def boom(*_args, **_kwargs):
        raise ConflictError("排不上部署")

    monkeypatch.setattr(notices, "add", spy)
    monkeypatch.setattr(deploy, "after_merge", boom)
    response = env.call("POST", f"/changes/{change}/approve", "maint", json={"comment": ""})
    assert response.status_code == 409
    assert written == ["approved"], "确实写过，是回滚掉的"
    assert listed(env, "writer") == []


def test_apply_requests_tell_the_requester(deploy_env: Env) -> None:
    reports_live(deploy_env)
    protect(deploy_env)
    first = submit(deploy_env, [save_item(deploy_env, "alpha", "甲·退回")]).json()
    deploy_env.ok("POST", f"/applies/{first['id']}/return", "maint", json={"comment": "名字不对"})
    second = submit(deploy_env, [save_item(deploy_env, "alpha", "甲·再来")]).json()
    path = f"/applies/{second['id']}/approve"
    deploy_env.ok("POST", path, "maint", json={})
    deploy_env.ok("POST", path, "maint", json={})
    found = [
        (n["kind"], n["ref_id"], n["title"], n["detail"]) for n in listed(deploy_env, "writer")
    ]
    assert found == [
        ("approved", second["id"], "甲·再来", ""),
        ("returned", first["id"], "甲·退回", "名字不对"),
    ]
    assert listed(deploy_env, "maint") == []


def break_writing(monkeypatch) -> None:
    def boom(*_args, **_kwargs):
        raise RuntimeError("写投影时出错")

    monkeypatch.setattr(applying, "_write", boom)


@pytest.mark.parametrize("op", ["save", "delete"])
def test_a_failed_report_apply_leaves_a_notice(deploy_env: Env, monkeypatch, op: str) -> None:

    reports_live(deploy_env)
    with deploy_env.factory.begin() as session:
        session.execute(
            notices.NOTICES.delete().where(notices.NOTICES.c.tenant_id == deploy_env.tenant)
        )
    item = save_item(deploy_env, "alpha", "甲·新")
    if op == "delete":
        item = {"kind": "chart", "code": "alpha", "op": "delete", "base": item["base"]}
    break_writing(monkeypatch)
    row = apply(deploy_env, [item], key="once").json()
    assert row["state"] == "failed", row
    assert apply(deploy_env, [item], key="once").json()["id"] == row["id"]
    found = listed(deploy_env, "owner")
    assert [(n["kind"], n["ref_id"]) for n in found] == [("live_failed", row["id"])]
    assert found[0]["resources"] == [{"kind": "chart", "code": "alpha"}]
    assert found[0]["title"] == ("甲" if op == "delete" else "甲·新"), "删掉的用删之前的名称"
    assert "写投影时出错" in found[0]["detail"]
    assert entry(deploy_env, "alpha").name != "甲·新"


def test_a_failed_revert_names_what_was_to_be_restored(deploy_env: Env, monkeypatch) -> None:

    reports_live(deploy_env)
    done = apply(deploy_env, [save_item(deploy_env, "alpha", "甲·新")]).json()
    break_writing(monkeypatch)
    reverted = deploy_env.ok("POST", f"/applies/{done['id']}/revert", json={})["record"]
    assert (reverted["state"], reverted["note"]) == ("failed", "撤销：alpha")
    newest = listed(deploy_env, "owner")[0]
    assert (newest["ref_id"], newest["title"]) == (reverted["id"], "撤销：甲·新")


def test_a_failure_while_approving_belongs_to_the_requester(deploy_env: Env, monkeypatch) -> None:
    reports_live(deploy_env)
    protect(deploy_env)
    pending = submit(deploy_env, [save_item(deploy_env, "alpha", "甲·申请")]).json()
    break_writing(monkeypatch)
    done = deploy_env.ok("POST", f"/applies/{pending['id']}/approve", "maint", json={})
    assert done["state"] == "failed"
    assert sorted(kinds(deploy_env, "writer")) == ["approved", "live_failed"]
    assert {n["title"] for n in listed(deploy_env, "writer")} == {"甲·申请"}
    assert listed(deploy_env, "maint") == []


def test_a_deployment_tells_whose_changes_went_live(deploy_env: Env) -> None:
    setup_live(deploy_env)
    found = listed(deploy_env, "owner")
    assert [(n["kind"], n["source"], n["title"]) for n in found] == [("live", "deployment", "改动")]


def test_a_failed_deployment_is_announced_once(deploy_env: Env) -> None:
    setup_live(deploy_env)
    deployment = request(deploy_env)
    for _ in range(2):
        deploy._fail(deploy_env.factory, deployment, "Cube 编译失败")
    failed = [n for n in listed(deploy_env, "owner") if n["kind"] == "live_failed"]
    assert [(n["ref_id"], n["detail"]) for n in failed] == [(deployment, "Cube 编译失败")]


def test_a_failed_preview_build_names_the_dataset(deploy_env: Env, monkeypatch) -> None:

    setup_live(deploy_env)
    code, _finance = codes(deploy_env)
    name = current(deploy_env, code, "dataset")["definition"]["name"]
    assert name != code

    def broken(*_args):
        raise KeyError("存储打不开")

    def title(unreadable: bool) -> str:
        row_id = request(deploy_env)
        with writing(deploy_env) as session:
            row = session.get(CodeDeployment, row_id)
            row.status, row.state = "failed", {"requested": code}
            environment = session.get(CodeEnvironment, row.environment_id)
            repo = session.get(CodeRepo, environment.repo_id)
            preview = SimpleNamespace(change_id="c", name="preview")
            with monkeypatch.context() as patched:
                if unreadable:
                    patched.setattr(code_notices.engine, "files_at", broken)
                code_notices.deployment_finished(
                    session, row, preview, repo, None, since=None, error="SQL 写错了"
                )
        found = [n for n in listed(deploy_env, "owner") if n["ref_id"] == row_id]
        assert [n["kind"] for n in found] == ["build_failed"]
        return found[0]["title"]

    assert title(unreadable=False) == name
    assert title(unreadable=True) == code


def test_a_model_apply_tells_its_author_when_it_is_live(deploy_env: Env) -> None:
    model_live(deploy_env)
    protect(deploy_env)
    item = model_item(deploy_env, changed_model(deploy_env, name="走查模型"))

    def check(user: str) -> str:
        return deploy_env.ok("POST", "/apply/check", user, json={"items": [item]})["check_id"]

    pending = submit(deploy_env, [item], check_id=check("writer")).json()
    assert (pending["title"], pending["resources"][0]["name"]) == ("走查模型", "走查模型")
    waiting = deploy_env.client.get("/api/v1/inbox", headers=deploy_env.auth("maint")).json()
    assert [i["title"] for i in waiting["items"]] == ["走查模型"]
    queued = deploy_env.ok(
        "POST", f"/applies/{pending['id']}/approve", "maint", json={"check_id": check("maint")}
    )
    assert kinds(deploy_env, "writer") == ["approved"], "还在上线"
    assert run(deploy_env, queued["deployment_id"]).status == "succeeded"
    assert [(n["kind"], n["title"]) for n in listed(deploy_env, "writer")] == [
        ("live", "走查模型"),
        ("approved", "走查模型"),
    ]

    shown = [i["apply"] for i in deploy_env.ok("GET", "/activity", "writer") if i.get("apply")]
    assert queued["id"] in [a["id"] for a in shown]
    mine = next(a for a in shown if a["id"] == queued["id"])
    assert (mine["title"], mine["resources"][0]["name"]) == ("走查模型", "走查模型")
    assert listed(deploy_env, "maint") == []


def test_a_model_apply_that_fails_to_compile_tells_its_author(deploy_env: Env) -> None:
    model_live(deploy_env)
    item = model_item(deploy_env, changed_model(deploy_env, name="走查模型"))
    checked = deploy_env.ok("POST", "/apply/check", json={"items": [item]})
    queued = apply(deploy_env, [item], check_id=checked["check_id"]).json()
    FakeCube.fail = True
    assert run(deploy_env, queued["deployment_id"]).status == "failed"
    newest = listed(deploy_env, "owner")[0]
    assert (newest["kind"], newest["source"], newest["ref_id"]) == (
        "live_failed",
        "apply",
        queued["id"],
    )
    assert newest["title"] == "走查模型"


def finish(e: Env, deployment: str, **extra) -> None:

    with writing(e) as session:
        row = session.get(CodeDeployment, deployment)
        environment = session.get(CodeEnvironment, row.environment_id)
        repo = session.get(CodeRepo, environment.repo_id)
        code_notices.deployment_finished(
            session, row, environment, repo, None, since=environment.deployed_commit, **extra
        )


def test_deployments_go_to_authors_not_to_whoever_merged(env: Env) -> None:
    merged = approve(env, requested(env), "maint")["merge_commit"]
    row = failed_deployment(env, merged, "maint", "merge")
    finish(env, row, error="副本没跟上")
    finish(env, row, error="副本没跟上")
    assert [n["kind"] for n in listed(env, "writer")] == ["live_failed", "approved"]
    assert listed(env, "maint") == [], "只是合并的人"
    finish(env, failed_deployment(env, merged, "owner", None))
    assert kinds(env, "owner") == ["live"], "自己点的部署归点的人"
    before = len(listed(env, "writer"))
    finish(env, failed_deployment(env, merged, "owner", "schedule"), rejected_by="maint", error="")
    assert listed(env, "writer")[0]["kind"] == "returned"
    assert len(listed(env, "writer")) == before + 1


def test_deployments_nobody_asked_for_do_not_tell_the_administrator(env: Env) -> None:

    merged = approve(env, requested(env), "maint")["merge_commit"]
    before = kinds(env, "writer")
    finish(env, failed_deployment(env, merged, "owner", "demo"), error="副本没跟上")
    assert listed(env, "owner") == [] and kinds(env, "writer") == before
    finish(env, failed_deployment(env, merged, "owner", "demo"))
    assert listed(env, "owner") == []
    assert kinds(env, "writer") == ["live", *before]


def unreadable(monkeypatch) -> None:
    def missing(_store, sha):
        raise KeyError(sha)

    monkeypatch.setattr(code_notices.engine, "ancestors", missing)


def status(e: Env, deployment: str) -> str:
    with e.factory() as session:
        return session.get(CodeDeployment, deployment).status


def test_an_unreadable_history_does_not_keep_a_failed_deployment_running(
    deploy_env: Env, monkeypatch
) -> None:

    setup_live(deploy_env)
    ship(deploy_env, [("chart", "alpha", named(deploy_env, "甲·新"), {"name": "甲·新"})])
    broken = request(deploy_env)
    other = second_space(deploy_env, {})
    behind = request(other)
    unreadable(monkeypatch)
    compile_step = deploy._STEPS["compile"]

    def step(session, row, *rest):
        if row.id == broken:
            raise KeyError("对象不存在")
        return compile_step(session, row, *rest)

    monkeypatch.setitem(deploy._STEPS, "compile", step)
    only(monkeypatch, {broken, behind})
    deploy.tick(deploy_env.factory, get_settings())
    assert status(deploy_env, broken) == "failed"
    assert status(deploy_env, behind) != "queued"
    found = [n for n in listed(deploy_env, "owner") if n["ref_id"] == broken]
    assert [n["kind"] for n in found] == ["live_failed"]


def only(monkeypatch, ids: set[str]) -> list[str]:

    real, done = deploy.advance, []
    monkeypatch.setattr(
        deploy, "advance", lambda f, s, i, **kw: real(f, s, i, **kw) if i in ids else False
    )
    for name in ("_drop_previews", "sweep", "sweep_previews"):
        monkeypatch.setattr(deploy, name, lambda *_a: None)
    for name in ("reconcile", "dispatch"):
        monkeypatch.setattr(applying, name, lambda _f, name=name: done.append(name))
    return done


def test_one_crashing_deployment_does_not_stop_the_round(deploy_env: Env, monkeypatch) -> None:

    setup_live(deploy_env)
    first = request(deploy_env)
    second = request(second_space(deploy_env, {}))
    done = only(monkeypatch, {first, second})
    advance, reached = deploy.advance, []

    def crash(factory, settings, deployment, **kw):
        reached.append(deployment)
        if deployment == first:
            raise RuntimeError("收尾时出错")
        return advance(factory, settings, deployment, **kw)

    monkeypatch.setattr(deploy, "advance", crash)
    deploy.tick(deploy_env.factory, get_settings())
    assert [i for i in reached if i in (first, second)] == [first, second]
    assert done == ["reconcile", "dispatch"]


@pytest.mark.parametrize("broken", ["history", "write", "database"])
def test_a_notice_that_cannot_be_written_does_not_undo_going_live(
    deploy_env: Env, monkeypatch, broken: str
) -> None:
    setup_live(deploy_env)
    head = ship(deploy_env, [("chart", "alpha", named(deploy_env, "甲·新"), {"name": "甲·新"})])
    deployment = request(deploy_env)
    if broken == "history":
        unreadable(monkeypatch)
    else:

        def fail(session, **_kw):
            if broken == "write":
                raise RuntimeError("写不进去")
            session.execute(text("select 1/0"))

        monkeypatch.setattr(notices, "add", fail)
    assert run(deploy_env, deployment).status == "succeeded"
    assert entry(deploy_env, "alpha").name == "甲·新"
    assert deploy_env.ok("GET", "/environments")[0]["deployed_commit"] == head
    found = [n["kind"] for n in listed(deploy_env, "owner") if n["ref_id"] == deployment]
    assert found == (["live"] if broken == "history" else []), "读不到历史时至少告诉发起人"


def test_an_unreadable_history_does_not_break_the_bell(env: Env, monkeypatch) -> None:
    merged = approve(env, requested(env), "maint")["merge_commit"]
    failed_deployment(env, merged, "maint", "merge")
    inbox_module._INSIDE.clear()
    with monkeypatch.context() as broken:
        unreadable(broken)
        assert kinds(env, "writer") == ["approved"]
    items = env.client.get("/api/v1/inbox", headers=env.auth("writer")).json()["items"]
    assert [i["kind"] for i in items] == ["failed"], "读不到的那次不能记住"


def test_an_import_says_it_is_an_import(env: Env) -> None:
    change = requested(env)
    merged = approve(env, change, "maint")["merge_commit"]
    with writing(env) as session:
        session.get(CodeChange, change).title = IMPORT_TITLE + "销售"
    finish(env, failed_deployment(env, merged, "maint", "merge"), error="没有连接")
    assert kinds(env, "writer")[0] == "import_failed"
    finish(env, failed_deployment(env, merged, "maint", "merge"))
    assert kinds(env, "writer")[0] == "imported"


def add_job(e: Env, **extra) -> str:
    code = f"d{uuid.uuid4().hex[:8]}"
    job = str(uuid.uuid4())
    with writing(e) as session:
        session.add(
            DatasetCollection(
                id=code, tenant_id=e.tenant, space_id=e.sid, draft={"name": "销售", "tables": []}
            )
        )
        session.add(
            CollectionJob(
                **{
                    "id": job,
                    "tenant_id": e.tenant,
                    "collection_id": code,
                    "kind": "refresh",
                    "status": "running",
                    "trigger": "manual",
                    "actor_id": "owner",
                    "heartbeat_at": datetime.now(timezone.utc),
                    **extra,
                }
            )
        )
    return job


def drop_jobs(e: Env) -> None:
    with writing(e) as session:
        jobs, collections = CollectionJob, DatasetCollection
        ids = list(session.scalars(select(jobs.collection_id).where(jobs.tenant_id == e.tenant)))
        for row in session.scalars(select(jobs).where(jobs.tenant_id == e.tenant)):
            session.delete(row)
        for row in session.scalars(select(collections).where(collections.id.in_(ids))):
            session.delete(row)


def add_seed(
    e: Env, job: str, kind: str = "dataset", by: str = "writer", code: str = "sales", **extra
) -> None:
    with writing(e) as session:
        session.add(
            FactoryImportSeed(
                repo_id=repo_id(e),
                kind=kind,
                code=code,
                table_id="t",
                tenant_id=e.tenant,
                fingerprint="x",
                file=b"1",
                import_id=uuid.uuid4().hex,
                job_id=job,
                created_by=by,
                **extra,
            )
        )


def test_a_failed_build_tells_whoever_started_it(env: Env) -> None:
    try:
        manual = add_job(env)
        others = [
            add_job(env, trigger="schedule"),
            add_job(env, deployment_id=str(uuid.uuid4()), trigger="publish"),
            add_job(env, kind="preview"),
        ]
        for job in (manual, manual, *others):
            collection_builds._finish_failed(
                env.factory, job, None, "failed", {}, "连不上 mysql://u:hunter2@h/x"
            )
        found = listed(env, "owner")
        assert [(n["kind"], n["ref_id"], n["title"]) for n in found] == [
            ("build_failed", manual, "销售")
        ]
        assert found[0]["detail"] == "连不上 mysql://***:***@h/x"
        cancelled = add_job(env)
        collection_builds._finish_failed(env.factory, cancelled, None, "cancelled", {}, "已取消")
        assert len(listed(env, "owner")) == 1
    finally:
        drop_jobs(env)


def test_a_retried_task_is_announced_once(env: Env) -> None:

    try:
        first = add_job(env)
        with writing(env) as session:
            job = session.get(CollectionJob, first)
            job.status = "failed"
            for attempt in (first, str(uuid.uuid4())):
                retry = CollectionJob(
                    id=attempt,
                    tenant_id=env.tenant,
                    collection_id=job.collection_id,
                    kind="refresh",
                    status="failed",
                    trigger="manual",
                    actor_id="owner",
                    task_run_id="run-1",
                )
                collection_jobs.notify_failed(session, retry)
        assert kinds(env, "owner") == ["build_failed"]
    finally:
        drop_jobs(env)


def test_imported_data_that_was_not_used_says_so(env: Env) -> None:

    try:
        job = add_job(env)
        add_seed(env, job)
        with writing(env) as session:
            known = session.get(CollectionJob, job).collection_id
        add_seed(env, job, code=known)
        collection_builds._finish_failed(env.factory, job, None, "failed", {}, "唯一键重复")
        assert [(n["kind"], n["title"], n["detail"]) for n in listed(env, "owner")] == [
            ("import_failed", "销售、sales", "唯一键重复")
        ]
    finally:
        drop_jobs(env)


@pytest.mark.parametrize(("status", "kind"), [("success", "data_applied"), ("failed", "import_failed")])  # fmt: skip
def test_package_data_landed_in_a_shared_table(env: Env, status: str, kind: str) -> None:
    job = str(uuid.uuid4())
    with writing(env) as session:
        session.add(
            LandingJob(
                id=job, dataset_id="sales", source="package", status="running", actor_id="owner"
            )
        )
    add_seed(env, job, kind="table")
    try:
        landing._finish(env.factory, job, status=status, version_id="v1", error="列对不上")
        found = listed(env, "owner")
        assert [(n["kind"], n["ref_id"], n["title"]) for n in found] == [(kind, job, "sales")]
        assert kinds(env, "writer") == (["data_applied"] if status == "success" else [])
    finally:
        with writing(env) as session:
            session.delete(session.get(LandingJob, job))


def test_settling_returns_only_the_data_that_was_used(env: Env) -> None:
    job = str(uuid.uuid4())
    add_seed(env, job)
    with writing(env) as session:
        assert (
            collection_builds.settle_seeds(session, job, {"t": {"origin": "computed"}}, "1") == []
        )
    add_seed(env, job)
    with writing(env) as session:
        used = collection_builds.settle_seeds(session, job, {"t": {"origin": "imported"}}, "2")
        assert [s.code for s in used] == ["sales"]


def test_notices_are_removed_after_180_days(env: Env, default_env: Env) -> None:

    now = datetime.now(timezone.utc)
    old, recent = put(env, "writer"), put(env, "writer")
    elsewhere = put(default_env, "writer")
    ages = {old: 181, elsewhere: 181, recent: 179}
    with env.factory.begin() as session:
        for key, days in ages.items():
            session.execute(
                notices.NOTICES.update()
                .where(notices.NOTICES.c.event_key == key)
                .values(created_at=now - timedelta(days=days))
            )
    assert len(listed(env, "writer")) == 1
    with env.factory() as session:
        log_retention.purge_notices(session, now)
        session.commit()
        left = session.scalars(
            select(notices.NOTICES.c.event_key).where(notices.NOTICES.c.event_key.in_(ages))
        ).all()
    assert left == [recent]


def test_the_daily_cleanup_covers_notices(env: Env, monkeypatch) -> None:
    called = []
    monkeypatch.setattr(log_retention, "purge_notices", lambda _s, now: called.append(now))
    with env.factory() as session:
        row = log_retention.get(session)
        if row is not None:
            row.last_cleanup_at = None
            session.commit()
        hour = log_retention.to_out(row).cleanup_hour
        start = datetime.now(timezone.utc).replace(minute=0)
        ran = [log_retention.maybe_cleanup(session, start + timedelta(hours=h)) for h in range(24)]
    assert any(ran), hour
    assert called


def test_one_request_can_be_fetched_past_the_list_limit(env: Env, monkeypatch) -> None:
    from modules.codebase import publishing

    old = requested(env)
    newer = requested(env, "writer2", "other.md")
    monkeypatch.setattr(publishing, "LIST_LIMIT", 1)

    def fetch(user: str, **params) -> list[str]:
        rows = env.ok("GET", "/publish-requests", user, params=params)
        return [r["id"] for r in rows]

    assert fetch("maint") == [newer], "列表只到上限"
    assert fetch("maint", change=old) == [old]
    assert fetch("writer", change=old) == [], "没有批准权限的人照样拿不到"
    other = second_space(env, {"maint": ["code.review"]})
    assert [r["id"] for r in other.ok("GET", "/publish-requests", "maint", params={"change": old})] == []  # fmt: skip
    approve(env, old, "maint")
    assert fetch("maint", change=old) == []


def test_failed_deployment_history_is_read_once(env: Env, monkeypatch) -> None:

    merged = approve(env, requested(env), "maint")["merge_commit"]
    row = failed_deployment(env, merged, "maint", "merge")
    inbox_module._INSIDE.clear()
    calls = []
    real = inbox_module.engine.ancestors

    def counted(store, sha):
        calls.append(sha)
        return real(store, sha)

    monkeypatch.setattr(inbox_module.engine, "ancestors", counted)

    def failed(user: str) -> list[str]:
        items = env.client.get("/api/v1/inbox", headers=env.auth(user)).json()["items"]
        return [i["id"] for i in items if i["kind"] == "failed"]

    assert failed("writer") == [row]
    seen = len(calls)
    assert seen > 0
    assert failed("writer") == [row] and failed("maint") == []
    assert len(calls) == seen
