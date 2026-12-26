from __future__ import annotations

import uuid

import pytest

from db.code_models import CodeApply
from tests.test_code_apply_deploy import entry, save_item
from tests.test_code_apply_deploy import live_ready as reports_live
from tests.test_code_apply_model import changed_model, model_item, record_of
from tests.test_code_apply_model import live_ready as model_live
from tests.test_code_deploy import (
    codes,
    env,  # noqa: F401  pytest
    run,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def protect(e: Env) -> None:
    e.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )


def submit(e: Env, items: list[dict], user: str = "writer", key: str | None = None, **extra):
    body = {"idempotency_key": key or str(uuid.uuid4()), "items": items, **extra}
    return e.call("POST", "/apply/request", user, json=body)


def test_a_report_request_is_approved_and_applied_as_the_requester(env: Env) -> None:  # noqa: F811
    reports_live(env)
    protect(env)
    summary = env.ok("GET", "")
    assert summary["review_required"] and not summary["apply_ready"]
    item = save_item(env, "alpha", "甲·申请")
    direct = env.call("POST", "/apply", "writer", json={"idempotency_key": "x", "items": [item]})
    assert direct.status_code == 409 and direct.json()["error"]["code"] == "APPLY_NOT_AVAILABLE"

    pending = submit(env, [item], key="req-1")
    assert pending.status_code == 200, pending.text
    request = pending.json()
    assert request["state"] == "pending_review" and request["created_by"] == "writer"
    assert request["request"]["items"][0]["code"] == "alpha", "审批人看得到申请的内容"
    assert submit(env, [item], key="req-1").json()["id"] == request["id"], "同一个键是同一条"
    assert entry(env, "alpha").name != "甲·申请", "申请不生效"
    assert [r["id"] for r in env.ok("GET", "/apply/requests", "maint")] == [request["id"]]
    assert env.ok("GET", "/apply/requests", "writer2") == [], "非审批级只看自己的"

    path = f"/applies/{request['id']}/approve"
    assert env.call("POST", path, "writer", json={}).status_code == 403
    applied = env.ok("POST", path, "maint", json={"comment": "好"})
    assert applied["state"] == "applied", applied["error"]
    assert applied["created_by"] == "writer" and applied["approved_by"] == "maint"
    assert entry(env, "alpha").name == "甲·申请"
    assert env.ok("POST", path, "maint", json={})["id"] == applied["id"], "再点批准是同一条"
    with env.factory() as session:
        row = session.get(CodeApply, request["id"])
        assert row.state == "approved" and row.result_id == applied["id"]
    assert env.ok("GET", "/apply/requests", "maint") == []


def test_return_and_withdraw_leave_nothing_applied(env: Env) -> None:  # noqa: F811
    reports_live(env)
    protect(env)
    first = submit(env, [save_item(env, "alpha", "甲·退回")]).json()
    returned = env.ok(
        "POST", f"/applies/{first['id']}/return", "maint", json={"comment": "名字不对"}
    )
    assert returned["state"] == "returned" and returned["error"] == "名字不对"

    mine = env.ok("GET", "/apply/requests", "writer")
    assert [(r["id"], r["state"]) for r in mine] == [(first["id"], "returned")]

    assert mine[0]["request"]["items"][0]["name"] == "甲·退回"
    assert env.ok("GET", "/apply/requests", "maint") == []
    assert env.call("POST", f"/applies/{first['id']}/approve", "maint", json={}).status_code == 409
    second = submit(env, [save_item(env, "alpha", "甲·撤回")]).json()
    assert env.call("POST", f"/applies/{second['id']}/withdraw", "writer2").status_code == 403
    assert env.ok("POST", f"/applies/{second['id']}/withdraw", "writer")["state"] == "withdrawn"
    assert entry(env, "alpha").name not in ("甲·退回", "甲·撤回")


def test_approving_after_someone_else_changed_it_returns_to_the_requester(env: Env) -> None:  # noqa: F811
    reports_live(env)
    protect(env)
    stale = submit(env, [save_item(env, "alpha", "甲·先申请")]).json()
    other = submit(env, [save_item(env, "alpha", "甲·后申请")], user="writer2").json()
    assert env.ok("POST", f"/applies/{other['id']}/approve", "maint", json={})["state"] == "applied"
    back = env.ok("POST", f"/applies/{stale['id']}/approve", "maint", json={})
    assert back["id"] == stale["id"] and back["state"] == "returned", back
    assert "审批期间别人改了它" in back["error"]
    assert entry(env, "alpha").name == "甲·后申请"


def test_a_model_request_is_approved_and_goes_live(env: Env) -> None:  # noqa: F811
    model_live(env)
    protect(env)
    item = model_item(env, changed_model(env))
    checked = env.ok("POST", "/apply/check", "writer", json={"items": [item]})
    assert checked["blockers"] == [], checked
    request = submit(env, [item], check_id=checked["check_id"]).json()
    assert request["state"] == "pending_review", request

    mine = env.ok("POST", "/apply/check", "maint", json={"items": [item]})
    queued = env.ok(
        "POST", f"/applies/{request['id']}/approve", "maint", json={"check_id": mine["check_id"]}
    )
    assert queued["state"] == "queued" and queued["created_by"] == "writer", queued
    assert run(env, queued["deployment_id"]).status == "succeeded"
    assert record_of(env, queued["id"])["state"] == "applied"
    _, finance = codes(env)
    assert (
        env.ok("GET", f"/resources/model/{finance}")["definition"]["native"]["cubes"][0][
            "measures"
        ][-1]["name"]
        == "n2"
    )


def test_project_notes_apply_directly_without_a_draft(env: Env) -> None:  # noqa: F811

    reports_live(env)

    def apply_doc(path: str, text: str, base: dict):
        item = {
            "kind": "doc",
            "code": path,
            "op": "save",
            "definition": {"text": text},
            "base": base,
        }
        return env.call(
            "POST", "/apply", json={"idempotency_key": str(uuid.uuid4()), "items": [item]}
        )

    made = apply_doc("sales/AGENTS.md", "先看订单表\n", {})
    assert made.status_code == 200 and made.json()["state"] == "applied", made.text
    assert env.main_text("sales/AGENTS.md") == "先看订单表\n"
    assert apply_doc("sales/AGENTS.md", "x\n", {}).status_code == 409, "已有文件、基线却是空的"
    blob = env.ok("GET", "/tree")["files"]
    base = {"sales/AGENTS.md": next(f["blob"] for f in blob if f["path"] == "sales/AGENTS.md")}
    changed = apply_doc("sales/AGENTS.md", "先看订单表，再看退款\n", base)
    assert changed.json()["state"] == "applied", changed.text
    assert env.main_text("sales/AGENTS.md") == "先看订单表，再看退款\n"

    undone = env.ok("POST", f"/applies/{changed.json()['id']}/revert", json={})
    assert undone["record"]["state"] == "applied", undone
    assert env.main_text("sales/AGENTS.md") == "先看订单表\n"
    assert apply_doc("sales/notes.md", "x\n", {}).status_code == 400
    assert env.ok("GET", "/draft") is None


def test_reports_can_go_live_together_with_the_model(env: Env, monkeypatch) -> None:  # noqa: F811

    import json

    from tests.test_code_apply_deploy import named
    from tests.test_code_deploy import MODEL, model

    model_live(env)
    native = json.loads(json.dumps(MODEL["native"]))
    native["cubes"][0]["measures"].append({"name": "n2", "type": "count"})
    native["views"][0]["cubes"][0]["includes"].append("n2")
    item = model_item(env, model(env) | {"native": native})
    chart = {
        "kind": "chart",
        "code": "together_new",
        "op": "save",
        "definition": named(env, "新图表", ["revenue_n2"]),
        "name": "新图表",
        "base": {},
    }
    alone = env.call("POST", "/apply", json={"idempotency_key": "alone", "items": [chart]})
    assert alone.status_code == 409 or alone.json()["state"] == "failed", alone.text

    from tests.test_code_deploy import FakeCube

    def meta(self, _context, detail: bool = False) -> dict:  # type: ignore[no-untyped-def]
        measures = [
            {"name": f"revenue.{m}", "type": "number", "aggType": "count"} for m in ("n", "n2")
        ]
        return {
            "cubes": [
                {
                    "name": "revenue",
                    "title": "收入",
                    "measures": measures,
                    "dimensions": [{"name": "revenue.name", "type": "string"}],
                }
            ]
        }

    monkeypatch.setattr(FakeCube, "meta", meta)
    checked = env.ok("POST", "/apply/check", json={"items": [item], "with_reports": [chart]})
    assert checked["blockers"] == [], checked
    record = env.ok(
        "POST",
        "/apply",
        json={
            "idempotency_key": "together",
            "items": [item],
            "with_reports": [chart],
            "check_id": checked["check_id"],
        },
    )
    assert {(r["kind"], r["code"]) for r in record["resources"]} >= {("chart", "together_new")}
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    assert record_of(env, record["id"])["state"] == "applied"
    assert entry(env, "together_new").name == "新图表"


def test_an_old_draft_moves_into_the_stash_when_the_editor_opens(env: Env) -> None:  # noqa: F811

    model_live(env)
    _, finance = codes(env)
    draft = env.ok("POST", "/draft")["id"]
    live = env.ok("GET", f"/resources/model/{finance}")
    changed = changed_model(env)
    env.ok(
        "PUT",
        f"/changes/{draft}/resources/model/{finance}",
        json={"definition": changed, "base": live["files"]},
    )
    moved = env.ok("POST", f"/stash/model/{finance}/from-draft")
    assert moved["definition"]["native"]["cubes"][0]["measures"][-1]["name"] == "n2"
    assert moved["base"] == live["files"]
    assert env.ok("GET", "/draft") is None, "草稿只改了它：搬走之后草稿关掉"
    assert env.ok("POST", f"/stash/model/{finance}/from-draft") is None, "已有暂存不再搬"


def test_a_new_model_and_its_first_chart_go_live_together(env: Env) -> None:  # noqa: F811

    from tests.test_code_deploy import CHART, model

    model_live(env)
    fresh = f"fresh_{env.sid.replace('-', '')[:8]}"
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": True,
            "row_policies": {**production["row_policies"], fresh: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    item = {
        "kind": "model",
        "code": fresh,
        "op": "save",
        "definition": model(env) | {"id": fresh},
        "base": {},
    }
    binding = CHART["binding"] | {"model": CHART["binding"]["model"] | {"id": fresh}}
    query = CHART["config"]["metricQuery"] | {
        "exploreName": f"{fresh}__revenue",
        "metrics": ["revenue_n"],
    }
    chart = {
        "kind": "chart",
        "code": "fresh_chart",
        "op": "save",
        "definition": CHART
        | {
            "binding": binding,
            "config": CHART["config"] | {"tableName": f"{fresh}__revenue", "metricQuery": query},
        },
        "name": "新模型的图表",
        "base": {},
    }
    checked = env.ok("POST", "/apply/check", json={"items": [item], "with_reports": [chart]})
    assert checked["blockers"] == [], checked


def test_editors_upload_files_as_dataset_sources_without_a_platform_admin(env: Env) -> None:  # noqa: F811

    from tests.test_code_apply_dataset import grant_role

    reports_live(env)

    def stage(user: str):
        return env.client.post(
            "/api/v1/dataset-collections/uploads",
            files={"file": ("a.csv", b"id\n1\n", "text/csv")},
            data={"space_id": env.sid},
            headers=env.auth(user),
        )

    assert stage("reader").status_code == 403, "没有「编辑数据集」"
    grant_role(env, "writer", "data_analyst")
    staged = stage("writer")
    assert staged.status_code == 201, staged.text
    upload = staged.json()["upload_id"]
    saved = env.ok(
        "PUT",
        "/environments/production/uploads",
        "writer",
        json={"key": "ds.t", "upload_id": upload},
    )
    assert saved["uploads"]["ds.t"] == upload
    other = env.call(
        "PUT",
        "/environments/production/uploads",
        "writer",
        json={"key": "ds.t", "upload_id": "nope"},
    )
    assert other.status_code == 404


def test_a_dataset_can_have_its_own_schedule_for_some_tables(env: Env) -> None:  # noqa: F811

    from datetime import datetime, timedelta, timezone

    from sqlalchemy import select

    from core.settings import get_settings
    from db.models import CollectionJob
    from modules.tasks import executor, firing, schedules
    from tests.test_code_apply_dataset import grant_role

    model_live(env)
    sales, _finance = codes(env)
    path = f"/api/v1/dataset-collections/{sales}/schedule"

    def put(user: str, body: dict):
        return env.client.put(path, json=body, headers=env.auth(user))

    assert put("maint", {"cron": "0 3 * * *", "tables": ["orders"]}).status_code == 403
    grant_role(env, "writer", "data_analyst")
    assert put("writer", {"cron": "0 3 * * *", "tables": ["nope"]}).status_code == 400
    assert put("writer", {"cron": "bad", "tables": []}).status_code == 400
    saved = put("writer", {"cron": "0 3 * * *", "tables": ["orders"]})
    assert saved.status_code == 200, saved.text
    assert saved.json()["cron"] == "0 3 * * *" and saved.json()["tables"] == ["orders"]

    assert saved.json()["timezone"] == "UTC"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        row = schedules.find(session, "dataset", sales)
        assert row is not None and row.cron == "0 3 * * *" and row.timezone == "UTC"
        assert row.next_fire_at.hour == 3 and row.next_fire_at.minute == 0
        row.next_fire_at = datetime.now(timezone.utc) - timedelta(seconds=5)
        schedule_id = row.id
    with env.factory() as session:
        fired = firing.fire_due(session, datetime.now(timezone.utc))
        session.commit()
    (run_id,) = [f.run_id for f in fired if f.schedule_id == schedule_id]
    executor.advance(env.factory, get_settings(), only={run_id})
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        job = session.scalar(
            select(CollectionJob)
            .where(CollectionJob.collection_id == sales, CollectionJob.trigger == "schedule")
            .order_by(CollectionJob.created_at.desc())
        )
        assert job is not None and job.kind == "refresh" and job.requested_tables == ["orders"]
        assert job.task_run_id == run_id
    assert put("writer", {"cron": None}).json()["cron"] is None, "关掉"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert schedules.find(session, "dataset", sales) is None


def test_the_first_thing_in_a_brand_new_space_can_be_a_dataset_apply(env: Env) -> None:  # noqa: F811

    import json as jsonlib

    from sqlalchemy import select, text

    from db.code_models import CodeApply, CodeRepo
    from modules.codebase import applying
    from tests.test_code_deploy import DATASET

    made = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "第一件事就是应用"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    sid = made.json()["id"]
    try:
        code = f"first_{sid.replace('-', '')[:8]}"
        definition = jsonlib.loads(jsonlib.dumps(DATASET)) | {"id": code}
        item = {"kind": "dataset", "code": code, "op": "save", "definition": definition, "base": {}}
        base = f"/api/v1/spaces/{sid}/code"
        checked = env.client.post(
            f"{base}/apply/check", json={"items": [item]}, headers=env.auth(admin=True)
        )
        assert checked.status_code == 200, checked.text
        body = {"idempotency_key": "first", "items": [item], "check_id": checked.json()["check_id"]}
        queued = env.client.post(f"{base}/apply", json=body, headers=env.auth(admin=True))
        assert queued.status_code == 200, queued.text
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == sid))
            applying.dispatch_repo(session, repo)
            row = session.get(CodeApply, queued.json()["id"])
            assert row.deployment_id is not None, "派出去了，不停在排队中"
    finally:
        with env.factory.begin() as session:
            session.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": sid})


def test_a_new_dataset_in_the_draft_is_not_moved_into_the_stash(env: Env) -> None:  # noqa: F811

    import json as jsonlib

    from tests.test_code_deploy import DATASET

    model_live(env)
    draft = env.ok("POST", "/draft")["id"]
    fresh = f"fresh_ds_{env.sid.replace('-', '')[:8]}"
    definition = jsonlib.loads(jsonlib.dumps(DATASET)) | {"id": fresh}
    env.ok(
        "PUT",
        f"/changes/{draft}/resources/dataset/{fresh}",
        json={"definition": definition, "base": {}},
    )
    assert env.ok("POST", f"/stash/dataset/{fresh}/from-draft") is None
    assert env.ok("GET", "/draft")["id"] == draft, "草稿还在"
