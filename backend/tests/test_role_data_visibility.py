from __future__ import annotations

import pytest

from contracts.errors import ForbiddenError, NotFoundError
from modules.governance.authorization import require_resource
from modules.governance.tokens import Principal
from tests.test_code_deploy import (  # noqa: F401  pytest
    codes,
    default_env,
    env,
)
from tests.test_code_repository import Env
from tests.test_space_preset_roles import assign, deploy_dashboard, preset_id

pytestmark = pytest.mark.integration


def _datasets(env: Env, user: str) -> list[str]:  # noqa: F811
    response = env.client.get("/api/v1/dataset-collections", headers=env.auth(user))
    assert response.status_code == 200, response.text
    return [d["draft"]["id"] for d in response.json()]


def _principal(env: Env, user: str) -> Principal:  # noqa: F811
    return Principal(actor_type="user", actor_id=user, role="viewer", tenant_id=env.tenant)


def test_报表用户看不到数据集_但能打开报表_能用模型查数(env: Env) -> None:  # noqa: F811
    finance, _chart, board = deploy_dashboard(env)
    sales, _ = codes(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    assert sales not in _datasets(env, "viewer")
    detail = env.client.get(f"/api/v1/dataset-collections/{sales}", headers=env.auth("viewer"))
    assert detail.status_code in (403, 404)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        with pytest.raises((ForbiddenError, NotFoundError)):
            require_resource(session, _principal(env, "viewer"), "collection", sales, "view")

        assert require_resource(session, _principal(env, "viewer"), "model", finance, "use")
    files = f"/api/v1/spaces/{env.sid}/files"
    assert env.client.get(f"{files}/{board}", headers=env.auth("viewer")).status_code == 200


def test_数据分析师照旧看得到数据集(env: Env) -> None:  # noqa: F811
    deploy_dashboard(env)
    sales, _ = codes(env)
    assign(env, "analyst", preset_id(env, "data_analyst"))
    assert sales in _datasets(env, "analyst")


def test_单独授权一个数据集_没有数据集查看权限的人也看得到那一个(env: Env) -> None:  # noqa: F811

    deploy_dashboard(env)
    sales, _ = codes(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    assert sales not in _datasets(env, "viewer")
    granted = env.client.put(
        f"/api/v1/spaces/{env.sid}/resources/collection/{sales}/access",
        headers=env.auth(),
        json={
            "inherit": True,
            "grants": [{"subject_type": "user", "subject_id": "viewer", "actions": ["view"]}],
        },
    )
    assert granted.status_code == 200, granted.text
    assert sales in _datasets(env, "viewer")


def test_平台级共享表只给在团队空间里看得到数据表的人(env: Env) -> None:  # noqa: F811

    import uuid

    from db.models import TableAsset

    suffix = uuid.uuid4().hex[:8]
    viewer, analyst, table = f"pv_{suffix}", f"pa_{suffix}", f"t_platform_{suffix}"
    assign(env, viewer, preset_id(env, "report_viewer"))
    assign(env, analyst, preset_id(env, "data_analyst"))
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            TableAsset(
                id=table,
                tenant_id=env.tenant,
                name="平台共享表",
                table_name=table,
                primary_key=["id"],
                columns=[{"column": "id", "type": "string"}],
                space_id=None,
            )
        )
    try:
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            with pytest.raises((ForbiddenError, NotFoundError)):
                require_resource(session, _principal(env, viewer), "table", table, "use")
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            assert require_resource(session, _principal(env, analyst), "table", table, "use")
    finally:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            session.query(TableAsset).filter(TableAsset.id == table).delete()


MARKER = "zz_secret_sql_marker"


def _code_gets(env: Env) -> list[str]:  # noqa: F811

    prefix = "/api/v1/spaces/{space_id}/code"
    paths = env.client.app.openapi()["paths"]
    found = sorted(p for p, ops in paths.items() if p.startswith(prefix) and "get" in ops)
    assert len(found) > 30, found
    return found


def test_报表用户读代码仓库的任何接口都拿不到数据集的定义(env: Env) -> None:  # noqa: F811
    from tests.test_code_deploy import chart, dataset, model, request, run, ship

    sales, finance = codes(env)
    sql = f"select 1 as id, '{MARKER}' as name"
    ship(
        env,
        [
            ("dataset", sales, dataset(env, sql), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    resources = env.ok("GET", "/resources", "owner")
    directory = next(r["directory"] for r in resources if r["kind"] == "dataset")

    moving = env.change("owner", "挪目录")
    _copy_tree(env, moving, directory, f"a0/{directory}")
    env.ok("POST", f"/changes/{moving}/commit", "owner", json={})
    env.ok("POST", f"/changes/{moving}/merge", "owner")

    change = env.change("owner", "改数据集")
    current = env.call("GET", f"/changes/{change}/resources/dataset/{sales}", "owner").json()
    saved = env.call(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        "owner",
        json={
            "definition": dataset(env, sql + " union all select 2, 'b'"),
            "base": current["files"],
        },
    )
    assert saved.status_code == 200, saved.text

    planted = env.change("owner", "多一份清单")
    env.write(planted, f"0/{directory}/dataset.yaml", f"id: {sales}\nname: {MARKER}\n", "owner")
    env.write(planted, f"a0/{directory}/orders.yaml", f"{MARKER}: [\n", "owner")
    env.ok("POST", f"/changes/{planted}/commit", "owner", json={})
    _point_production_at(env, env.ok("GET", f"/changes/{planted}")["head"])
    assert any(p["code"] == sales for p in env.ok("GET", "/problems", "owner")["problems"])
    history = env.ok("GET", "/history", "owner")
    deployments = env.ok("GET", "/environments/production/deployments", "owner")
    values = {
        "space_id": env.sid,
        "change_id": change,
        "sha": history[0]["sha"],
        "kind": "dataset",
        "code": sales,
        "name": "production",
        "deployment_id": deployments[0]["id"],
        "apply_id": "none",
        "import_id": "none",
    }
    assign(env, "viewer", preset_id(env, "report_viewer"))
    leaks = []
    for template in _code_gets(env):
        try:
            path = template.format(**values)
        except KeyError as missing:
            raise AssertionError(f"守护用例不认识路径参数 {missing}：{template}") from None
        for params in (
            {},
            {"change": change},
            {"path": f"a0/{directory}/dataset.yaml", "q": MARKER, "change": change},
            {"path": f"a0/{directory}/dataset.yaml", "q": MARKER, "change": planted},
            {"at": values["sha"], "parent": "true"},
            {"at": values["sha"], "parent": "false"},
        ):
            response = env.client.get(path, params=params, headers=env.auth("viewer"))
            text = response.text
            if MARKER in text or f"{directory}/" in text:
                leaks.append(f"{template} {params} → {response.status_code}")
    problems = env.call("GET", "/problems", "viewer").json()["problems"]
    if any(p["code"] == sales for p in problems):
        leaks.append("/problems 列出了数据集的问题")
    if sales in env.call("GET", f"/changes/{change}/impact", "viewer").text:
        leaks.append("/impact 列出了数据集")
    body = {"kind": "dataset", "code": sales, "idempotency_key": "k", "check_id": "x"}
    for route in ("/copy/check", "/copy", "/copy/request"):
        got = env.call("POST", route, "viewer", json=body)
        if MARKER in got.text or f"{sales}_copy" in got.text:
            leaks.append(f"POST {route} → {got.status_code}")
    assert not leaks, "这些读接口把数据集的定义 / 路径给了报表用户：\n" + "\n".join(leaks)
    listed = env.client.get(f"/api/v1/spaces/{env.sid}/code/resources", headers=env.auth("viewer"))
    assert {r["kind"] for r in listed.json()} == {"model", "chart"}, listed.text
    import io
    import zipfile

    exported = env.client.get(
        f"/api/v1/spaces/{env.sid}/code/export",
        params={"format": "zip", "branch": "main"},
        headers=env.auth("viewer"),
    )
    assert exported.status_code == 200, exported.text
    names = zipfile.ZipFile(io.BytesIO(exported.content)).namelist()
    assert names and not [n for n in names if n.startswith(f"{directory}/")], names
    bundle = env.client.get(f"/api/v1/spaces/{env.sid}/code/export", headers=env.auth("viewer"))
    assert bundle.status_code == 403, "整仓 bundle 带着全部历史，没法按路径去掉"

    assign(env, "analyst", preset_id(env, "data_analyst"))
    got = env.client.get(
        f"/api/v1/spaces/{env.sid}/code/search", params={"q": MARKER}, headers=env.auth("analyst")
    )
    assert got.status_code == 200 and f"{directory}/" in got.text


def test_审批人看不到的改动_不列给他_也批不了_只改报表和普通文件的照常(env: Env) -> None:  # noqa: F811

    from tests.test_code_deploy import dataset

    deploy_dashboard(env)
    sales, _ = codes(env)
    assign(env, "analyst", preset_id(env, "data_analyst"))
    assign(env, "boss", preset_id(env, "report_admin"))
    hidden = env.change("analyst", "改数据集")
    current = env.call("GET", f"/changes/{hidden}/resources/dataset/{sales}", "analyst").json()
    saved = env.call(
        "PUT",
        f"/changes/{hidden}/resources/dataset/{sales}",
        "analyst",
        json={"definition": dataset(env, "select 2 as id, 'b' as name"), "base": current["files"]},
    )
    assert saved.status_code == 200, saved.text
    env.ok("POST", f"/changes/{hidden}/submit", "analyst")
    plain = env.change("analyst", "改说明")
    env.write(plain, "README.md", "说明", "analyst")
    env.ok("POST", f"/changes/{plain}/submit", "analyst")

    listed = [i["id"] for i in env.ok("GET", "/publish-requests", "boss")]
    assert hidden not in listed and plain in listed
    review = {"state": "approved"}
    refused = env.call("POST", f"/changes/{hidden}/reviews", "boss", json=review)
    assert refused.status_code == 403 and "没有权限查看" in refused.text, refused.text
    assert env.call("POST", f"/changes/{hidden}/merge", "boss").status_code == 403
    assert env.call("POST", f"/changes/{plain}/reviews", "boss", json=review).status_code == 200

    assign(env, "lead", preset_id(env, "space_admin"))
    assert env.call("POST", f"/changes/{hidden}/reviews", "lead", json=review).status_code == 200


def test_接物理表的报表_报表用户按报表能读_光拿表编号读不了_换表也读不了(env: Env) -> None:  # noqa: F811

    import uuid

    from db.report_models import LibraryEntry
    from modules.data_platform.materialize import internal_asset_id

    deploy_dashboard(env)
    sales, _ = codes(env)
    table = internal_asset_id(sales, "orders")
    other = internal_asset_id(sales + "_x", "orders")
    report = str(uuid.uuid4())
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            LibraryEntry(
                id=report,
                space_id=env.sid,
                name="订单明细图",
                kind="graphic",
                document={
                    "kind": "graphic",
                    "binding": {"kind": "dataset", "dataset_id": table, "version": None},
                    "config": [],
                },
                created_by="owner",
                updated_by="owner",
                latest_version=1,
                published_version=1,
            )
        )
    assign(env, "viewer", preset_id(env, "report_viewer"))

    def rows(user: str, **body):
        return env.client.post(
            "/api/v1/table-data/rows",
            json={"dataset_id": table, "limit": 10, **body},
            headers=env.auth(user),
        )

    try:
        assert rows("viewer").status_code in (403, 404), "光拿表编号读不了"
        got = rows("viewer", report_id=report)
        assert got.status_code == 200, got.text
        assert got.json()["rows"], "按报表读到了这张表的数据"
        assert rows("viewer", report_id=report, dataset_id=other).status_code in (403, 404), (
            "报表绑的不是这张表：不能借它的名义读别的表"
        )
        listed = env.client.get("/api/v1/table-data/datasets", headers=env.auth("viewer"))
        assert table not in [d["id"] for d in listed.json()], "选数据源的列表里没有它：不能拿它新建"

        assign(env, "analyst", preset_id(env, "data_analyst"))
        assert rows("analyst").status_code == 200
    finally:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            session.query(LibraryEntry).filter(LibraryEntry.id == report).delete()


def test_模型血缘对看不到数据集的人遮掉直连SQL和数据集名(env: Env, monkeypatch) -> None:  # noqa: F811

    from tests.test_code_deploy import _direct, direct_model, request, run, ship

    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, _direct(env, monkeypatch), {}),
            ("model", finance, direct_model(env), {}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    assign(env, "viewer", preset_id(env, "report_viewer"))
    assign(env, "analyst", preset_id(env, "data_analyst"))
    path = f"/api/v1/semantic-models/{finance}/lineage"
    sql = "select id, name"
    hidden = env.client.get(path, headers=env.auth("viewer"))
    assert hidden.status_code == 200, hidden.text
    assert sql not in hidden.text, "直连 SQL 不给看不到数据集的人"
    assert "无权查看" in hidden.json()["sources"]["orders"]
    shown = env.client.get(path, headers=env.auth("analyst")).json()
    assert sql in shown["bindings"]["orders"]["sql"]
    assert "无权查看" not in shown["sources"]["orders"]


def test_环境级定时只给看得到数据集的人_报表用户看不到(env: Env) -> None:  # noqa: F811

    import uuid

    from db.task_models import TaskSchedule

    environment = env.ok("GET", "/environments")[0]["id"]
    schedule = str(uuid.uuid4())
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            TaskSchedule(
                id=schedule,
                tenant_id=env.tenant,
                space_id=env.sid,
                kind="environment",
                target_id=environment,
                tables=[],
                cron="0 4 * * *",
                timezone="UTC",
                enabled=True,
                retry_max=2,
                retry_interval_seconds=300,
                timeout_seconds=3600,
                with_upstream=True,
                after=[],
                channel_ids=[],
                consecutive_skips=0,
            )
        )
    assign(env, "viewer", preset_id(env, "report_viewer"))
    assign(env, "analyst", preset_id(env, "data_analyst"))
    path = f"/api/v1/spaces/{env.sid}/tasks/schedules"

    def ids(user: str) -> list[str]:
        response = env.client.get(path, headers=env.auth(user))
        assert response.status_code == 200, response.text
        return [s["id"] for s in response.json()]

    assert schedule not in ids("viewer")
    assert schedule in ids("analyst")


def test_按提交读资源和平时读一样_看不到的数据集读不到_单独授权的那一个照样读得到(env: Env) -> None:  # noqa: F811

    from tests.test_code_deploy import chart, ship

    deploy_dashboard(env)
    sales, _ = codes(env)

    sha = ship(env, [("chart", "probe", chart(env), {"name": "探针"})])
    path = f"/api/v1/spaces/{env.sid}/code/resources/dataset/{sales}"

    def at(user: str, parent: bool):
        params = {"at": sha, "parent": str(parent).lower()}
        return env.client.get(path, params=params, headers=env.auth(user))

    assert at("owner", False).status_code == 200 and at("owner", True).status_code == 200
    assign(env, "viewer", preset_id(env, "report_viewer"))
    assert env.client.get(path, headers=env.auth("viewer")).status_code == 404
    assert at("viewer", False).status_code == 404
    assert at("viewer", True).status_code == 404
    granted = env.client.put(
        f"/api/v1/spaces/{env.sid}/resources/collection/{sales}/access",
        headers=env.auth(),
        json={
            "inherit": True,
            "grants": [{"subject_type": "user", "subject_id": "viewer", "actions": ["view"]}],
        },
    )
    assert granted.status_code == 200, granted.text
    for parent in (False, True):
        got = at("viewer", parent)
        assert got.status_code == 200, got.text
        assert got.json()["definition"]["id"] == sales


def _point_production_at(env: Env, commit: str) -> None:  # noqa: F811

    from sqlalchemy import select

    from db.code_models import CodeEnvironment, CodeRepo

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        row = session.scalar(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == "production"
            )
        )
        row.deployed_commit = commit


def _copy_tree(env: Env, change: str, src: str, dst: str, user: str = "owner") -> None:  # noqa: F811

    for entry in env.ok("GET", "/tree", user, params={"change": change})["files"]:
        path = entry["path"]
        if not path.startswith(src + "/"):
            continue
        content = env.ok("GET", "/file", user, params={"path": path, "change": change})["content"]
        assert env.save(change, dst + path[len(src) :], content, user).status_code == 200
        gone = env.client.delete(
            f"/api/v1/spaces/{env.sid}/code/changes/{change}/files",
            params={"path": path, "expected_blob": entry["blob"]},
            headers=env.auth(user),
        )
        assert gone.status_code == 204, gone.text


def _leaks(env: Env, change: str, directory: str, code: str) -> list[str]:  # noqa: F811

    import io
    import zipfile

    found = []
    tree = env.call("GET", "/tree", "viewer", params={"change": change}).json()
    found += [f"tree {e['path']}" for e in tree["files"] if e["path"].startswith(directory + "/")]
    read = env.call(
        "GET", "/file", "viewer", params={"path": f"{directory}/dataset.yaml", "change": change}
    )
    if read.status_code != 404:
        found.append(f"file {read.status_code}")
    hits = env.call("GET", "/search", "viewer", params={"q": code, "change": change}).json()
    found += [f"search {m['path']}" for m in hits["matches"] if m["path"].startswith(directory)]
    zipped = env.client.get(
        f"/api/v1/spaces/{env.sid}/code/export",
        params={"format": "zip", "branch": f"changes/{change}"},
        headers=env.auth("viewer"),
    )
    assert zipped.status_code == 200, zipped.text
    names = zipfile.ZipFile(io.BytesIO(zipped.content)).namelist()
    found += [f"zip {n}" for n in names if n.startswith(directory + "/")]
    return found


def test_挪过目录的数据集和多出来的清单文件不影响可见范围(env: Env) -> None:  # noqa: F811
    deploy_dashboard(env)
    sales, _ = codes(env)
    old = next(
        r["directory"] for r in env.ok("GET", "/resources", "owner") if r["kind"] == "dataset"
    )
    assert old == sales
    assign(env, "viewer", preset_id(env, "report_viewer"))

    planted = env.change("viewer", "同编码")
    assert env.save(planted, f"a0/{sales}/dataset.yaml", "id: x\n", "viewer").status_code == 200
    env.ok("POST", f"/changes/{planted}/commit", "viewer", json={})
    assert _leaks(env, planted, old, sales) == []

    moving = env.change("owner", "挪目录")
    _copy_tree(env, moving, old, f"a0/{sales}")
    env.ok("POST", f"/changes/{moving}/commit", "owner", json={})
    after = env.ok("POST", f"/changes/{moving}/merge", "owner")["merge_commit"]
    path = f"/api/v1/spaces/{env.sid}/code/resources/dataset/{sales}"

    def at(user: str, parent: bool):
        params = {"at": after, "parent": str(parent).lower()}
        return env.client.get(path, params=params, headers=env.auth(user))

    diff = f"/changes/{moving}/diff/file"
    assert at("owner", True).status_code == 200 and at("owner", False).status_code == 200
    assert env.call("GET", diff, "owner", params={"path": f"{old}/dataset.yaml"}).status_code == 200
    assert at("viewer", True).status_code == 404
    assert at("viewer", False).status_code == 404
    assert (
        env.call("GET", diff, "viewer", params={"path": f"{old}/dataset.yaml"}).status_code == 404
    )
    detail = env.call("GET", f"/commits/{after}", "viewer").json()
    assert not [c["path"] for c in detail["changes"] if sales in c["path"]], detail

    above = env.change("viewer", "上一层")
    assert env.save(above, "a0/chart.yaml", "kind: chart\n", "viewer").status_code == 200
    env.ok("POST", f"/changes/{above}/commit", "viewer", json={})
    assert _leaks(env, above, f"a0/{sales}", sales) == []


def test_复制只认看得到的资源(env: Env) -> None:  # noqa: F811
    deploy_dashboard(env)
    sales, finance = codes(env)
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": True,
            "row_policies": {finance: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    assign(env, "viewer", preset_id(env, "report_viewer"))
    body = {"kind": "dataset", "code": sales}
    bogus = {"idempotency_key": "k", "check_id": "x"}
    for route, extra in (("/copy/check", {}), ("/copy", bogus)):
        got = env.call("POST", route, "viewer", json=body | extra)
        assert got.status_code == 404 and sales + "_copy" not in got.text, (route, got.text)

    for to in ("1 不合法", sales):
        got = env.call("POST", "/copy/check", "viewer", json=body | {"to": to})
        assert got.status_code == 404, (to, got.text)

    with_datasets = {"kind": "model", "code": finance, "with_datasets": True}
    got = env.call("POST", "/copy/check", "viewer", json=with_datasets)
    assert got.status_code == 404 and sales + "_copy" not in got.text, got.text
    env.ok(
        "PUT",
        "/settings",
        json={"required_approvals": 1, "require_code_owner_review": False},
    )
    got = env.call("POST", "/copy/request", "viewer", json=body | bogus)
    assert got.status_code == 404 and sales + "_copy" not in got.text, got.text

    granted = env.client.put(
        f"/api/v1/spaces/{env.sid}/resources/collection/{sales}/access",
        headers=env.auth(),
        json={
            "inherit": True,
            "grants": [{"subject_type": "user", "subject_id": "viewer", "actions": ["view"]}],
        },
    )
    assert granted.status_code == 200, granted.text
    assert env.call("POST", "/copy/check", "viewer", json=body).status_code == 403

    assign(env, "analyst", preset_id(env, "data_analyst"))
    assert env.call("POST", "/copy/check", "analyst", json=body).status_code == 200


def _grant_dataset(env: Env, code: str, user: str = "viewer") -> None:  # noqa: F811
    granted = env.client.put(
        f"/api/v1/spaces/{env.sid}/resources/collection/{code}/access",
        headers=env.auth(),
        json={
            "inherit": True,
            "grants": [{"subject_type": "user", "subject_id": user, "actions": ["view"]}],
        },
    )
    assert granted.status_code == 200, granted.text


def test_改编码只认看得到的资源(env: Env) -> None:  # noqa: F811
    from tests.test_code_deploy import dataset, ship

    deploy_dashboard(env)
    sales, _ = codes(env)
    other = f"other_{sales}"
    ship(
        env,
        [
            (
                "dataset",
                other,
                dataset(env, f"select 1 as id, '{MARKER}' as name") | {"id": other},
                {},
            )
        ],
    )
    assign(env, "viewer", preset_id(env, "report_viewer"))
    _grant_dataset(env, sales)
    change = env.change("viewer", "改编码")
    for entry in env.ok("GET", "/tree", "viewer", params={"change": change})["files"]:
        if entry["path"].startswith(sales + "/"):
            gone = env.client.delete(
                f"/api/v1/spaces/{env.sid}/code/changes/{change}/files",
                params={"path": entry["path"], "expected_blob": entry["blob"]},
                headers=env.auth("viewer"),
            )
            assert gone.status_code == 204, gone.text
    renamed = env.call(
        "POST", f"/changes/{change}/resources/dataset/{other}/rename", "viewer", json={"to": sales}
    )
    assert renamed.status_code == 404 and MARKER not in renamed.text, renamed.text
    tree = env.ok("GET", "/tree", "owner", params={"change": change})["files"]
    assert any(e["path"].startswith(other + "/") for e in tree), "没改动"


def test_发布时上一层新加的清单文件不会让删掉的模型漏出改动清单(env: Env) -> None:  # noqa: F811
    from tests.test_code_deploy import model, request, run, ship

    sales, finance = codes(env)
    spare = f"spare_{finance}"
    production = env.ok("GET", "/environments")[0]
    env.ok(
        "PUT",
        "/environments/production",
        json={
            "row_policies": {finance: {"unrestricted": True}, spare: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    deploy_dashboard(env)
    ship(env, [("model", spare, model(env) | {"id": spare}, {"directory": f"x/{spare}"})])
    assert run(env, request(env)).status == "succeeded"
    assign(env, "viewer", preset_id(env, "report_viewer"))
    draft = env.ok("POST", "/draft", "viewer")["id"]
    board = env.ok("GET", "/file", "viewer", params={"path": "overview/dashboard.yaml"})["content"]
    assert env.save(draft, "x/dashboard.yaml", board, "viewer").status_code == 200
    for entry in env.ok("GET", "/tree", "viewer", params={"change": draft})["files"]:
        if entry["path"].startswith(f"x/{spare}/"):
            gone = env.client.delete(
                f"/api/v1/spaces/{env.sid}/code/changes/{draft}/files",
                params={"path": entry["path"], "expected_blob": entry["blob"]},
                headers=env.auth("viewer"),
            )
            assert gone.status_code == 204, gone.text
    published = env.call("POST", f"/changes/{draft}/publish", "viewer", json={})
    assert published.status_code == 200, published.text
    assert published.json()["state"] == "blocked" and spare in published.text, published.text
    assert any(r["code"] == spare for r in env.ok("GET", "/resources", "owner")), "主线上的模型还在"


def _publish_beside_chart(env: Env, kind: str, delete: bool, user: str = "viewer"):  # noqa: F811

    from tests.test_code_deploy import dataset, model, request, run, ship

    _, finance = codes(env)
    spare = f"spare_{finance}"
    production = env.ok("GET", "/environments")[0]
    policies = {finance: {"unrestricted": True}, spare: {"unrestricted": True}}
    env.ok(
        "PUT",
        "/environments/production",
        json={"row_policies": policies, "expected_revision": production["revision"]},
    )
    deploy_dashboard(env)
    definition = (model(env) if kind == "model" else dataset(env)) | {"id": spare}
    ship(env, [(kind, spare, definition, {"directory": f"x/{spare}"})])
    assert run(env, request(env)).status == "succeeded"
    assign(env, user, preset_id(env, "report_viewer"))
    if kind == "dataset":
        _grant_dataset(env, spare, user)
    draft = env.ok("POST", "/draft", user)["id"]
    entries = [
        e
        for e in env.ok("GET", "/tree", user, params={"change": draft})["files"]
        if e["path"].startswith(f"x/{spare}/")
    ]
    assert entries
    for entry in entries:
        if delete:
            gone = env.client.delete(
                f"/api/v1/spaces/{env.sid}/code/changes/{draft}/files",
                params={"path": entry["path"], "expected_blob": entry["blob"]},
                headers=env.auth(user),
            )
            assert gone.status_code == 204, gone.text
        elif entry["path"].endswith(f"/{kind}.yaml"):
            text = env.ok("GET", "/file", user, params={"path": entry["path"]})["content"]
            saved = env.save(draft, entry["path"], text + "# 改\n", user, entry["blob"])
            assert saved.status_code == 200, saved.text
    chart_text = env.ok("GET", "/file", user, params={"path": "monthly/chart.yaml"})["content"]
    assert env.save(draft, f"x/{spare}/chart.yaml", chart_text, user).status_code == 200
    published = env.call("POST", f"/changes/{draft}/publish", user, json={})
    assert published.status_code == 200, published.text
    return spare, published


@pytest.mark.parametrize(("kind", "delete"), [("model", False), ("model", True), ("dataset", True)])
def test_同一目录里另加一份图表清单_改动清单照样列出原来的资源(
    env: Env,  # noqa: F811
    kind: str,
    delete: bool,
) -> None:
    spare, published = _publish_beside_chart(env, kind, delete)
    label = "模型" if kind == "model" else "数据集"
    assert published.json()["state"] == "blocked", published.text
    assert f"{label} {spare}" in published.text, published.text
    assert any(r["code"] == spare for r in env.ok("GET", "/resources", "owner")), "主线上的还在"


def test_别人的看板换成图表_改动清单列出看板(env: Env) -> None:  # noqa: F811
    deploy_dashboard(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    draft = env.ok("POST", "/draft", "viewer")["id"]
    board = env.ok("GET", "/file", "viewer", params={"path": "overview/dashboard.yaml"})
    gone = env.client.delete(
        f"/api/v1/spaces/{env.sid}/code/changes/{draft}/files",
        params={"path": "overview/dashboard.yaml", "expected_blob": board["blob"]},
        headers=env.auth("viewer"),
    )
    assert gone.status_code == 204, gone.text
    chart_text = env.ok("GET", "/file", "viewer", params={"path": "monthly/chart.yaml"})["content"]
    assert env.save(draft, "overview/chart.yaml", chart_text, "viewer").status_code == 200
    published = env.call("POST", f"/changes/{draft}/publish", "viewer", json={})
    assert published.status_code == 200, published.text
    assert published.json()["state"] == "blocked", published.text
    assert "看板 overview" in published.text, published.text
    assert env.ok("GET", "/file", "owner", params={"path": "overview/dashboard.yaml"})


def test_改动清单_同目录几种清单_表资产与数据集互换_挪目录() -> None:
    from modules.codebase.publishing import changed_items

    def items(diff, universe):
        return sorted(changed_items(diff, universe))

    assert items([("x/m/chart.yaml", "added")], ["x/m/model.yaml", "x/m/chart.yaml"]) == [
        ("chart", "m", "added", "x/m")
    ]

    assert items(
        [("x/m/chart.yaml", "added"), ("x/m/model.yaml", "deleted"), ("x/m/a.yaml", "deleted")],
        ["x/m/model.yaml", "x/m/chart.yaml", "x/m/a.yaml"],
    ) == [("chart", "m", "added", "x/m"), ("model", "m", "deleted", "x/m")]

    assert items([("t/dataset.yaml", "added")], ["t/dataset.yaml", "t/table.yaml"]) == [
        ("dataset", "t", "added", "t"),
        ("table", "t", "deleted", "t"),
    ]

    assert items(
        [("t/dataset.yaml", "deleted"), ("t/orders.yaml", "deleted")],
        ["t/dataset.yaml", "t/table.yaml", "t/orders.yaml"],
    ) == [("dataset", "t", "deleted", "t"), ("table", "t", "added", "t")]

    assert items(
        [("t/dataset.yaml", "added"), ("t/table.yaml", "added")], ["t/dataset.yaml", "t/table.yaml"]
    ) == [("dataset", "t", "added", "t")]

    moved = [("a/m/model.yaml", "deleted"), ("b/m/model.yaml", "added")]
    for diff in (moved, moved[::-1]):
        assert items(diff, ["a/m/model.yaml", "b/m/model.yaml"]) == [
            ("model", "m", "modified", "b/m")
        ]


def test_有默认看不到的种类就不能整仓导出(env: Env) -> None:  # noqa: F811

    readme = env.change("owner", "说明")
    env.write(readme, "README.md", "hi\n", "owner")
    env.ok("POST", f"/changes/{readme}/commit", "owner", json={})
    env.ok("POST", f"/changes/{readme}/merge", "owner")
    assign(env, "viewer", preset_id(env, "report_viewer"))
    path = f"/api/v1/spaces/{env.sid}/code/export"
    assert env.client.get(path, headers=env.auth("viewer")).status_code == 403
    assign(env, "analyst", preset_id(env, "data_analyst"))
    assert env.client.get(path, headers=env.auth("analyst")).status_code == 200


def test_按路径写文件和读一样_看不到的资源目录里写不了(env: Env) -> None:  # noqa: F811
    deploy_dashboard(env)
    sales, _ = codes(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    change = env.change("viewer", "写文件")
    blob = env.ok("GET", "/file", "owner", params={"path": f"{sales}/dataset.yaml"})["blob"]
    sql = env.ok("GET", "/file", "owner", params={"path": f"{sales}/orders.sql"})["blob"]
    assert env.save(change, f"{sales}/orders.sql", "select 2", "viewer", sql).status_code == 404
    assert env.save(change, f"{sales}/table.yaml", "x: 1\n", "viewer").status_code == 404
    gone = env.client.delete(
        f"/api/v1/spaces/{env.sid}/code/changes/{change}/files",
        params={"path": f"{sales}/dataset.yaml", "expected_blob": blob},
        headers=env.auth("viewer"),
    )
    assert gone.status_code == 404, gone.text

    _grant_dataset(env, sales)
    current = env.ok("GET", "/file", "viewer", params={"path": f"{sales}/orders.sql"})
    saved = env.save(change, f"{sales}/orders.sql", "select 2", "viewer", current["blob"])
    assert saved.status_code == 200, saved.text
