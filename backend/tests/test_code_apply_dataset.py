from __future__ import annotations

import json
import uuid

import pytest

from tests.test_code_apply_deploy import current, deployed, main_head
from tests.test_code_apply_model import (
    apply_model,
    env,  # noqa: F401  pytest
    live_ready,
    model_item,
    record_of,
)
from tests.test_code_deploy import DATASET, MODEL, codes, model, run
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def dataset_item(e: Env, sql: str, columns: list[dict] | None = None) -> dict:
    sales, _ = codes(e)
    table = json.loads(json.dumps(DATASET["tables"][0]))
    table["source"] = {"kind": "sql", "sql": sql}
    if columns is not None:
        table["columns"] = columns
    return {
        "kind": "dataset",
        "code": sales,
        "op": "save",
        "definition": DATASET | {"id": sales, "tables": [table]},
        "base": current(e, sales, "dataset")["files"],
    }


def check(e: Env, item: dict, *, admin: bool = True):
    return e.call("POST", "/apply/check", admin=admin, json={"items": [item]})


def apply(e: Env, item: dict, *, admin: bool = True, check_id: str | None = None):
    if check_id is None:
        checked = check(e, item, admin=admin)
        assert checked.status_code == 200, checked.text
        check_id = checked.json()["check_id"]
    return e.call(
        "POST",
        "/apply",
        admin=admin,
        json={"idempotency_key": str(uuid.uuid4()), "items": [item], "check_id": check_id},
    )


def test_a_dataset_apply_builds_then_goes_live_with_main(env: Env) -> None:  # noqa: F811
    live_ready(env)
    before = main_head(env)
    item = dataset_item(env, "select 2 as id, 'b' as name")
    result = check(env, item).json()
    assert result["blockers"] == [] and result["using"] == 1, result
    record = apply(env, item).json()
    assert record["state"] == "queued" and record["deployment_id"], record
    assert main_head(env) == before and deployed(env) == before, "构建、切换之前主线和线上都不动"
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    after = record_of(env, record["id"])
    assert after["state"] == "applied", after["error"]
    assert after["candidate_commit"] == main_head(env) == deployed(env)


def grant_role(e: Env, user: str, system: str) -> None:

    roles = e.client.get(f"/api/v1/spaces/{e.sid}/roles", headers=e.auth()).json()
    role = next(r for r in roles if r["system"] == system)
    put = e.client.put(
        f"/api/v1/spaces/{e.sid}/members/{user}",
        headers=e.auth(),
        json={"actions": [], "role_ids": [role["id"]]},
    )
    assert put.status_code == 200, put.text


def test_dataset_apply_needs_the_space_publish_permission_not_a_platform_admin(
    env: Env,  # noqa: F811
) -> None:

    live_ready(env)
    item = dataset_item(env, "select 2 as id, 'b' as name")
    blocked = env.call("POST", "/apply/check", "writer", json={"items": [item]}).json()
    assert [b["kind"] for b in blocked["blockers"]] == ["needs_admin"], blocked
    assert "发布数据集" in blocked["blockers"][0]["message"], blocked

    grant_role(env, "writer", "data_analyst")
    checked = env.call("POST", "/apply/check", "writer", json={"items": [item]}).json()
    assert checked["blockers"] == [], checked
    queued = env.call(
        "POST",
        "/apply",
        "writer",
        json={"items": [item], "idempotency_key": "delegated", "check_id": checked["check_id"]},
    )
    assert queued.status_code in (200, 202), queued.text
    done = run(env, queued.json()["deployment_id"])
    assert done.status == "succeeded", done.error
    assert record_of(env, queued.json()["id"])["state"] == "applied"


def test_dropping_a_declared_column_the_model_uses_is_stopped_up_front(env: Env) -> None:  # noqa: F811

    live_ready(env)
    item = dataset_item(
        env, "select 1 as id", columns=[{"column": "id", "type": "integer", "nullable": False}]
    )
    result = check(env, item).json()
    kinds = [b["kind"] for b in result["blockers"]]
    assert "invalid" in kinds, result
    blocked = apply(env, item, check_id=result["check_id"])
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "APPLY_BLOCKED"


def test_the_up_front_blocker_names_the_model_table_member_and_views(env: Env) -> None:  # noqa: F811

    live_ready(env)
    _, finance = codes(env)
    item = dataset_item(
        env, "select 1 as id", columns=[{"column": "id", "type": "integer", "nullable": False}]
    )
    blocker = next(b for b in check(env, item).json()["blockers"] if b["kind"] == "invalid")
    assert len(blocker["message"]) < 200, blocker["message"]
    hit = [i for i in blocker["issues"] if i["path"] == ["cubes", "orders", "dimensions", "name"]]
    assert len(hit) == 1, blocker["issues"]
    assert hit[0]["resource_kind"] == "model" and hit[0]["resource_code"] == finance
    assert hit[0]["resource_name"] == "财务"
    assert hit[0]["code"] == "unknown_column" and hit[0]["views"] == ["revenue"]


def test_sql_that_no_longer_outputs_a_column_fails_after_the_build(env: Env) -> None:  # noqa: F811

    live_ready(env)
    before, live = main_head(env), deployed(env)
    item = dataset_item(env, "select 1 as id")
    assert check(env, item).json()["blockers"] == []
    record = apply(env, item).json()
    done = run(env, record["deployment_id"])
    assert done.status == "failed", "真实输出少了模型在用的列，不能上线"
    after = record_of(env, record["id"])
    assert after["state"] == "failed" and after["error"], after
    assert main_head(env) == before and deployed(env) == live

    _, finance = codes(env)
    assert "编译失败" in after["error"] and len(after["error"]) < 200, after["error"]
    hit = [i for i in after["issues"] if i["path"] == ["cubes", "orders", "dimensions", "name"]]
    assert len(hit) == 1, after["issues"]
    assert hit[0]["resource_kind"] == "model" and hit[0]["resource_code"] == finance
    assert hit[0]["code"] == "unknown_column" and hit[0]["views"] == ["revenue"]


def test_reports_using_its_models_wait_while_the_dataset_is_applying(env: Env) -> None:  # noqa: F811

    from tests.test_code_apply_deploy import apply as apply_reports
    from tests.test_code_apply_deploy import save_item

    live_ready(env)
    record = apply(env, dataset_item(env, "select 2 as id, 'b' as name")).json()
    assert record["state"] == "queued"
    blocked = apply_reports(env, [save_item(env, "alpha", "甲·等")])
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "MODEL_DEPLOYING"
    assert run(env, record["deployment_id"]).status == "succeeded"
    ok = apply_reports(env, [save_item(env, "alpha", "甲·之后")])
    assert ok.status_code == 200 and ok.json()["state"] == "applied", ok.text


def draft_items(e: Env) -> set[tuple[str, str]]:
    draft = e.ok("GET", "/draft")
    return {(i["kind"], i["code"]) for i in (draft or {}).get("items", [])}


def put_in_draft(e: Env, item: dict) -> None:
    draft = e.ok("POST", "/draft")
    sales, _ = codes(e)
    mine = e.call("GET", f"/changes/{draft['id']}/resources/dataset/{sales}")
    e.ok(
        "PUT",
        f"/changes/{draft['id']}/resources/dataset/{sales}",
        json={"definition": item["definition"], "base": mine.json()["files"]},
    )


def apply_from_draft(e: Env, item: dict):
    checked = check(e, item)
    assert checked.status_code == 200, checked.text
    return e.call(
        "POST",
        "/apply",
        admin=True,
        json={
            "idempotency_key": str(uuid.uuid4()),
            "items": [item],
            "check_id": checked.json()["check_id"],
            "discard_draft": True,
        },
    )


def test_applying_a_dataset_from_my_draft_drops_it_only_once_it_is_live(env: Env) -> None:  # noqa: F811

    live_ready(env)
    sales, _ = codes(env)
    item = dataset_item(env, "select 2 as id, 'b' as name")
    put_in_draft(env, item)
    assert ("dataset", sales) in draft_items(env)
    record = apply_from_draft(env, item).json()
    assert record["state"] == "queued", record
    assert ("dataset", sales) in draft_items(env), "还没上线：草稿里留着"
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert record_of(env, record["id"])["state"] == "applied"
    assert ("dataset", sales) not in draft_items(env), "上线了：草稿里不再有它"


def test_a_failed_dataset_apply_keeps_it_in_my_draft(env: Env) -> None:  # noqa: F811
    live_ready(env)
    sales, _ = codes(env)
    item = dataset_item(env, "select 1 as id")
    put_in_draft(env, item)
    record = apply_from_draft(env, item).json()
    assert run(env, record["deployment_id"]).status == "failed"
    assert ("dataset", sales) in draft_items(env), "没上线：草稿里的内容还在，接着改"


def test_edits_made_while_it_was_building_stay_in_my_draft(env: Env) -> None:  # noqa: F811
    live_ready(env)
    sales, _ = codes(env)
    item = dataset_item(env, "select 2 as id, 'b' as name")
    put_in_draft(env, item)
    record = apply_from_draft(env, item).json()
    put_in_draft(env, dataset_item(env, "select 3 as id, 'c' as name"))
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert ("dataset", sales) in draft_items(env), "之后又改的没应用过，留着"


def renamed_dataset_item(e: Env, *, recorded: bool = True) -> dict:
    item = dataset_item(
        e,
        "select 1 as id, 'a' as title",
        columns=[
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "title", "type": "string"},
        ],
    )
    if recorded:
        item["definition"]["tables"][0]["lineage"] = {"columns": {"title": "orders.name"}}
    return item


def model_dimensions(e: Env) -> dict[str, str]:
    _, finance = codes(e)
    native = current(e, finance, "model")["definition"]["native"]
    return {d["name"]: d["sql"] for d in native["cubes"][0]["dimensions"]}


def test_a_column_rename_rewrites_the_models_sql_and_goes_live_together(env: Env) -> None:  # noqa: F811
    live_ready(env)
    _, finance = codes(env)
    item = renamed_dataset_item(env)
    result = check(env, item).json()
    assert result["blockers"] == [], result
    assert [(f["kind"], f["code"], f["auto"], f["changes"]) for f in result["follow"]] == [
        ("model", finance, True, ["orders.name → title"])
    ]
    record = apply(env, item, check_id=result["check_id"]).json()
    assert [(r["kind"], r["follow"]) for r in record["resources"]] == [
        ("dataset", False),
        ("model", True),
    ]
    assert model_dimensions(env)["name"] == '"name"', "上线之前模型不动"
    done = run(env, record["deployment_id"])
    assert done.status == "succeeded", done.error
    assert record_of(env, record["id"])["state"] == "applied"

    assert model_dimensions(env) == {"id": '"id"', "name": '"title"'}


def test_without_a_recorded_id_a_renamed_column_is_still_a_drop(env: Env) -> None:  # noqa: F811

    live_ready(env)
    result = check(env, renamed_dataset_item(env, recorded=False)).json()
    assert result["follow"] == []
    assert "invalid" in [b["kind"] for b in result["blockers"]], result


def test_unused_members_whose_columns_are_gone_go_away_with_the_dataset(env: Env) -> None:  # noqa: F811
    live_ready(env)
    _, finance = codes(env)

    native = json.loads(json.dumps(MODEL["native"]))
    native["cubes"][0]["dimensions"].append({"name": "gone", "sql": '"gone"', "type": "string"})
    record = apply_model(env, model_item(env, model(env) | {"native": native})).json()
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert "gone" in model_dimensions(env)
    item = dataset_item(env, "select 2 as id, 'b' as name")
    result = check(env, item).json()
    assert result["blockers"] == [], result
    assert [(f["code"], f["auto"], f["removed"]) for f in result["follow"]] == [
        (finance, True, ["orders.gone"])
    ]
    record = apply(env, item, check_id=result["check_id"]).json()
    assert [(r["kind"], r["follow"]) for r in record["resources"]] == [
        ("dataset", False),
        ("model", True),
    ]
    assert "gone" in model_dimensions(env), "上线之前模型不动"
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert record_of(env, record["id"])["state"] == "applied"
    assert model_dimensions(env) == {"id": '"id"', "name": '"name"'}


def test_a_dataset_apply_with_nothing_stale_drags_no_model_along(env: Env) -> None:  # noqa: F811
    live_ready(env)
    result = check(env, dataset_item(env, "select 2 as id, 'b' as name")).json()
    assert result["blockers"] == [] and result["follow"] == [], result
