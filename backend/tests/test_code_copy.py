from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from sqlalchemy import select

from core.settings import get_settings
from db.models import DataVersion
from modules.data_platform.materialize import internal_asset_id
from tests.test_code_apply_deploy import current, main_head
from tests.test_code_apply_model import apply_model as apply_model_item
from tests.test_code_apply_model import (
    changed_model,
    env,  # noqa: F401  pytest
    live_ready,
    measures,
    model_item,
    record_of,
)
from tests.test_code_deploy import codes, run
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration


def check(e: Env, body: dict, *, admin: bool = False):
    return e.call("POST", "/copy/check", admin=admin, json=body)


def do_copy(e: Env, body: dict, *, admin: bool = False) -> dict:
    checked = check(e, body, admin=admin)
    assert checked.status_code == 200, checked.text
    assert checked.json()["blockers"] == [], checked.json()
    response = e.call(
        "POST",
        "/copy",
        admin=admin,
        json=body | {"idempotency_key": str(uuid.uuid4()), "check_id": checked.json()["check_id"]},
    )
    assert response.status_code == 200, response.text
    record = response.json()
    assert record["state"] == "queued", record
    done = run(e, record["deployment_id"])
    assert done.status == "succeeded", done.error
    after = record_of(e, record["id"])
    assert after["state"] == "applied", after["error"]
    return after


def test_copying_a_model_with_its_reports_leaves_the_original_alone(env: Env) -> None:  # noqa: F811
    live_ready(env)
    sales, finance = codes(env)
    body = {"kind": "model", "code": finance, "with_reports": True}
    checked = check(env, body).json()
    assert sorted((c["kind"], c["code"], c["to"]) for c in checked["copies"]) == [
        ("chart", "alpha", "alpha_copy"),
        ("chart", "gamma", "gamma_copy"),
        ("model", finance, f"{finance}_copy"),
    ]
    assert checked["shared_datasets"] == [sales], "副本模型仍绑原来的数据集"
    before = {c: current(env, c)["files"] for c in ("alpha", "gamma")}
    record = do_copy(env, body)
    assert record["candidate_commit"] == main_head(env)
    copy = f"{finance}_copy"

    assert current(env, copy, "model")["definition"]["name"].endswith("（副本）")
    alpha_copy = current(env, "alpha_copy")["definition"]
    assert alpha_copy["config"]["metricQuery"]["exploreName"] == f"{copy}__revenue"
    assert alpha_copy["config"]["metricQuery"]["metrics"] == ["revenue_n"], "字段编号不变"
    production = env.ok("GET", "/environments")[0]
    assert production["row_policies"][copy] == production["row_policies"][finance]
    source = env.ok("GET", f"/resources/model/{copy}/copy-source")
    assert (source["source_code"], source["kind"]) == (finance, "model")
    assert env.ok("GET", f"/resources/model/{finance}/copy-source") is None

    assert {c: current(env, c)["files"] for c in ("alpha", "gamma")} == before

    copied = current(env, copy, "model")
    item = model_item(env, changed_model(env) | {"id": copy})
    item = item | {"code": copy, "base": copied["files"]}
    response = apply_model_item(env, item)
    assert response.status_code == 200, response.text
    assert run(env, response.json()["deployment_id"]).status == "succeeded"
    assert "n2" not in measures(env), "原本的模型没变"


def test_a_non_admin_copies_a_dataset_with_its_first_version_of_data(env: Env) -> None:  # noqa: F811
    live_ready(env)
    sales, _ = codes(env)
    body = {"kind": "dataset", "code": sales}
    checked = check(env, body).json()
    assert checked["copied_tables"] == [f"{sales}_copy.orders"], checked
    assert checked["blockers"] == [], "全部表都复制数据：不要平台管理员"
    do_copy(env, body)

    def current_version(dataset: str) -> DataVersion:
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            row = session.scalar(
                select(DataVersion).where(
                    DataVersion.source_id == internal_asset_id(dataset, "orders"),
                    DataVersion.is_current.is_(True),
                )
            )
            assert row is not None
            session.expunge(row)
            return row

    original, copied = current_version(sales), current_version(f"{sales}_copy")
    assert copied.row_counts and list(copied.row_counts.values()) == list(
        original.row_counts.values()
    ), "行数和原本那一版一样"
    assert copied.path != original.path, "不共用原本的数据文件"

    root = Path(get_settings().data_root)
    for parquet in (
        (root / original.path).glob("*.parquet")
        if not Path(original.path).is_absolute()
        else Path(original.path).glob("*.parquet")
    ):
        parquet.unlink()
    copied_dir = Path(copied.path) if Path(copied.path).is_absolute() else root / copied.path
    assert list(copied_dir.glob("*.parquet")), "副本的数据还在"


def test_a_dataset_whose_tables_have_no_data_yet_needs_a_platform_admin(env: Env) -> None:  # noqa: F811

    from tests.test_code_apply_dataset import apply as apply_dataset
    from tests.test_code_apply_dataset import dataset_item

    live_ready(env)
    sales, _ = codes(env)

    item = dataset_item(env, "select 1 as id, 'a' as name")
    item["definition"]["tables"].append(
        item["definition"]["tables"][0] | {"id": "extra", "name": "额外"}
    )
    record = apply_dataset(env, item).json()
    assert run(env, record["deployment_id"]).status == "succeeded"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        for row in session.scalars(
            select(DataVersion).where(DataVersion.source_id == internal_asset_id(sales, "extra"))
        ):
            row.is_current = False
    checked = check(env, {"kind": "dataset", "code": sales}).json()
    assert [b["kind"] for b in checked["blockers"]] == ["needs_admin"], checked
    assert f"{sales}_copy.extra" in checked["blockers"][0]["message"]


def test_renaming_on_a_copy_then_replacing_the_original_carries_its_reports(
    env: Env,  # noqa: F811
    monkeypatch,
) -> None:

    import json

    from tests.test_code_apply_deploy import apply, save_item
    from tests.test_code_apply_model import check_with, cube_after_rename

    live_ready(env)
    _sales, finance = codes(env)
    copy = f"{finance}_copy"
    do_copy(env, {"kind": "model", "code": finance})

    copied = current(env, copy, "model")
    native = json.loads(json.dumps(copied["definition"]["native"]))
    native["cubes"][0]["measures"][0]["name"] = "n_total"
    native["views"][0]["cubes"][0]["includes"] = ["n_total", "name"]
    renamed = copied["definition"] | {"native": native, "lineage": {"orders.n_total": "orders.n"}}
    response = apply_model_item(
        env,
        {
            "kind": "model",
            "code": copy,
            "op": "save",
            "definition": renamed,
            "base": copied["files"],
        },
    )
    assert run(env, response.json()["deployment_id"]).status == "succeeded"

    cube_after_rename(monkeypatch)
    original = current(env, finance, "model")
    latest = current(env, copy, "model")["definition"]
    item = {
        "kind": "model",
        "code": finance,
        "op": "save",
        "definition": latest | {"id": finance, "name": original["definition"]["name"]},
        "base": original["files"],
    }
    first = check_with(env, item, []).json()
    assert [(r["old"], r["new"]) for r in first["renames"]] == [("revenue_n", "revenue_n_total")]
    followers = [
        save_item(env, c, n, ["revenue_n_total"]) for c, n in (("alpha", "甲"), ("gamma", "丙"))
    ]
    checked = check_with(env, item, followers).json()
    assert checked["blockers"] == [], checked
    record = apply(env, [item], check_id=checked["check_id"], followers=followers).json()
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert "n_total" in measures(env)
    assert current(env, "alpha")["definition"]["config"]["metricQuery"]["metrics"] == [
        "revenue_n_total"
    ]
    assert not current(env, finance, "model")["definition"]["name"].endswith("（副本）")


def test_replacing_with_a_copy_that_took_its_datasets_keeps_the_original_datasets(
    env: Env,  # noqa: F811
) -> None:

    from tests.test_code_apply_deploy import apply
    from tests.test_code_apply_model import check_with

    live_ready(env)
    sales, finance = codes(env)
    record = do_copy(env, {"kind": "model", "code": finance, "with_datasets": True})
    copy = f"{finance}_copy"
    copied = current(env, copy, "model")["definition"]
    assert copied["bindings"]["orders"]["collection_id"] == f"{sales}_copy"

    source = env.ok("GET", f"/resources/dataset/{sales}_copy/copy-source")
    assert (source["source_code"], source["apply_id"]) == (sales, record["id"])
    original = current(env, finance, "model")
    mapped = copied | {
        "id": finance,
        "name": original["definition"]["name"],
        "bindings": {cube: b | {"collection_id": sales} for cube, b in copied["bindings"].items()},
    }
    item = {
        "kind": "model",
        "code": finance,
        "op": "save",
        "definition": mapped,
        "base": original["files"],
    }
    checked = check_with(env, item, []).json()
    assert checked["blockers"] == [], checked
    replaced = apply(env, [item], check_id=checked["check_id"]).json()
    assert run(env, replaced["deployment_id"]).status == "succeeded"
    assert (
        current(env, finance, "model")["definition"]["bindings"]["orders"]["collection_id"] == sales
    )


def test_in_a_space_with_approvals_a_copy_is_submitted_and_approved(env: Env) -> None:  # noqa: F811

    live_ready(env)
    _sales, finance = codes(env)
    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    body = {"kind": "model", "code": finance}
    checked = env.ok("POST", "/copy/check", "writer", json=body)
    direct = env.call(
        "POST",
        "/copy",
        "writer",
        json=body | {"idempotency_key": "d", "check_id": checked["check_id"]},
    )
    assert direct.status_code == 409
    pending = env.ok(
        "POST",
        "/copy/request",
        "writer",
        json=body | {"idempotency_key": "r", "check_id": checked["check_id"]},
    )
    assert (
        pending["state"] == "pending_review"
        and pending["resources"][0]["code"] == f"{finance}_copy"
    )
    copied = current(env, finance, "model")["definition"]["name"] + "（副本）"
    assert pending["note"] == f"复制自 {finance}"
    assert (pending["title"], pending["resources"][0]["name"]) == (f"复制：{copied}", copied)
    assert env.call("GET", f"/resources/model/{finance}_copy").status_code == 404, (
        "批准之前没有副本"
    )
    queued = env.ok("POST", f"/applies/{pending['id']}/approve", "maint", json={})
    assert queued["state"] == "queued" and queued["created_by"] == "writer", queued
    assert run(env, queued["deployment_id"]).status == "succeeded"
    assert record_of(env, queued["id"])["state"] == "applied"
    assert current(env, f"{finance}_copy", "model")["definition"]["name"].endswith("（副本）")
