from __future__ import annotations

import copy
import io
import json
import uuid
import zipfile
from decimal import Decimal

import pyarrow.parquet as pq
import pytest
from sqlalchemy import select

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.code_models import FactoryImportSeed
from db.models import (
    AppUser,
    CollectionSnapshot,
    DataVersion,
    ExportJobRecord,
    SemanticModel,
    TableAsset,
)
from modules.codebase import migration
from modules.data_platform import collection_builds, sync
from modules.data_platform.materialize import internal_asset_id
from modules.data_platform.repository import dataset_spec
from tests.loop_burst import concurrently
from tests.test_code_deploy import (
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

pytestmark = pytest.mark.integration

TABLE = {
    "name": "原始订单",
    "primary_key": ["id"],
    "columns": [
        {"column": "id", "type": "string", "nullable": False},
        {"column": "amount", "type": "decimal", "precision": 18, "scale": 2},
    ],
}


@pytest.fixture
def env(deploy_env: Env):  # noqa: F811

    with deploy_env.factory.begin() as session:
        created = session.get(AppUser, "owner") is None
        if created:
            session.add(
                AppUser(id="owner", tenant_id="default", code="owner", role="admin", auth_version=0)
            )
    yield deploy_env
    with deploy_env.factory.begin() as session:
        session.info["tenant_id"] = deploy_env.tenant
        prefix = f"%{deploy_env.sid.replace('-', '')[:8]}"
        session.query(TableAsset).filter(
            TableAsset.id.like(prefix), TableAsset.origin != "dataset_internal"
        ).delete(synchronize_session=False)
        if created:
            session.delete(session.get(AppUser, "owner"))


def export(
    env: Env, items: list[dict], title: str = "包_20261026-173045", **extra: object
) -> bytes:
    queued = env.client.post(
        f"/api/v1/spaces/{env.sid}/code/factory-export",
        headers=env.auth(admin=True),
        json={"items": items, "title": title, **extra},
    )
    assert queued.status_code == 202, queued.text
    assert queued.json()["title"] == f"{title}.zip"
    with env.factory() as session:
        record = session.get(ExportJobRecord, queued.json()["id"])
        return migration.build_package(session, record, get_settings())


def renamed(package: bytes, codes: dict[str, str]) -> bytes:

    source = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(source.read("manifest.json"))
    for item in manifest["resources"]:
        new = codes.get(item["code"], item["code"])
        item["directory"] = item["directory"].rpartition("/")[0] + "/" + new
        item["directory"] = item["directory"].lstrip("/")
        item["code"] = new
    for table in manifest["tables"]:
        table["code"] = codes.get(table["code"], table["code"])
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in source.namelist():
            if name != "manifest.json":
                archive.writestr(name, source.read(name))
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
    return out.getvalue()


def stage(env: Env, package: bytes, *, user: str = "owner", admin: bool = True, **options):

    return env.client.post(
        f"/api/v1/spaces/{env.sid}/code/factory-import",
        headers=env.auth(user, admin=admin),
        files={"file": ("迁移包.zip", package, "application/zip")},
        data={"options": json.dumps(options)},
    )


def confirm(env: Env, change_id: str, *, user: str = "owner", admin: bool = True, **body):
    return env.client.post(
        f"/api/v1/spaces/{env.sid}/code/factory-import/{change_id}/confirm",
        headers=env.auth(user, admin=admin),
        json=body,
    )


def load(
    env: Env,
    package: bytes,
    *,
    user: str = "owner",
    admin: bool = True,
    mode: str = "publish",
    ignore_row_policy: bool = False,
    **options,
):

    staged = stage(env, package, user=user, admin=admin, **options)
    if staged.status_code != 200:
        return staged
    return confirm(
        env,
        staged.json()["change_id"],
        user=user,
        admin=admin,
        mode=mode,
        ignore_row_policy=ignore_row_policy,
    )


def set_environment(env: Env, **changes) -> None:
    production = env.ok("GET", "/environments")[0]
    body = {
        "auto_deploy": production["auto_deploy"],
        "row_policies": production["row_policies"],
        "expected_revision": production["revision"],
    }
    env.ok("PUT", "/environments/production", json=body | changes)


def unreachable(monkeypatch) -> list[str]:

    calls: list[str] = []

    def refuse(_session, entry, **_kwargs):
        calls.append(entry.id)
        return [], [], "数据源连不上"

    monkeypatch.setattr(collection_builds, "run_entry", refuse)
    return calls


def current_rows(env: Env, asset_id: str) -> list[dict]:
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        asset = session.get(TableAsset, asset_id)
        version = session.scalar(
            select(DataVersion).where(
                DataVersion.source_id == asset_id, DataVersion.is_current.is_(True)
            )
        )
        assert version is not None, f"{asset_id} 没有当前版本"
        path = migration.VersionLayout(get_settings().data_root, asset_id, version.version_id)
        return pq.read_table(path.table_path(asset.table_name)).to_pylist()


def test_导出包带线上的定义原文和数据_勾数据集构建的表就是勾它的数据集(env: Env) -> None:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    package = export(
        env,
        [
            {"kind": "table", "id": internal_asset_id(sales, "orders")},
            {"kind": "model", "id": finance},
        ],
    )
    archive = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(archive.read("manifest.json"))
    assert manifest["format"] == migration.FORMAT
    assert {(r["kind"], r["code"]) for r in manifest["resources"]} == {
        ("dataset", sales),
        ("model", finance),
    }
    data = {r["code"]: r for r in manifest["resources"]}[sales]
    main = env.ok("GET", f"/resources/dataset/{sales}")["files"]

    assert set(data["files"]) == set(main) and data["name"] == "销售"
    assert data["fingerprint"] == migration.fingerprint(data["files"])
    [table] = manifest["tables"]
    assert (table["kind"], table["code"], table["table_id"], table["rows"]) == (
        "dataset",
        sales,
        "orders",
        1,
    )
    rows = pq.read_table(io.BytesIO(archive.read(table["file"]))).to_pylist()
    assert rows == [{"id": 1, "name": "a"}]


def manifest_of(package: bytes) -> dict:
    return json.loads(zipfile.ZipFile(io.BytesIO(package)).read("manifest.json"))


def test_只勾模型也带上它用到的数据集_包里写明是线上哪一次发布(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    done = run(env, request(env))
    assert done.status == "succeeded"
    manifest = manifest_of(export(env, [{"kind": "model", "id": finance}]))
    assert {(r["kind"], r["code"]) for r in manifest["resources"]} == {
        ("dataset", sales),
        ("model", finance),
    }
    assert [t["code"] for t in manifest["tables"]] == [sales]
    assert manifest["deployment_id"] == done.id and manifest["commit"] == done.commit_sha


def test_导出可以选线上发布过的版本_默认最新一次_定义和数据都是那一版的(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    first = run(env, request(env))
    assert first.status == "succeeded"
    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    second = run(env, request(env))
    assert second.status == "succeeded"
    item = [{"kind": "collection", "id": sales}]

    latest = export(env, item)
    assert manifest_of(latest)["deployment_id"] == second.id
    older = export(env, item, deployment_id=first.id)
    manifest = manifest_of(older)
    assert manifest["deployment_id"] == first.id and manifest["commit"] == first.commit_sha
    [resource] = manifest["resources"]
    assert "select 1 as id" in "".join(resource["files"].values())
    [table] = manifest["tables"]
    rows = pq.read_table(io.BytesIO(zipfile.ZipFile(io.BytesIO(older)).read(table["file"])))
    assert rows.to_pylist() == [{"id": 1, "name": "a"}]

    path = f"/api/v1/spaces/{env.sid}/code/factory-export"
    wrong = env.client.post(
        path,
        headers=env.auth(admin=True),
        json={"items": item, "title": "x", "deployment_id": "00000000-0000-0000-0000-000000000000"},
    )
    assert wrong.status_code == 409 and "版本" in wrong.text


def test_没发布过的不能导出(env: Env) -> None:
    sales, _finance = codes(env)
    path = f"/api/v1/spaces/{env.sid}/code/factory-export"
    body = {"items": [{"kind": "collection", "id": sales}], "title": "x"}
    missing = env.client.post(path, headers=env.auth(admin=True), json=body)
    assert missing.status_code == 409 and "部署" in missing.text


def test_导入直接上线_用包里的数据构建_不连数据源_不用点发布(env: Env, monkeypatch) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    set_environment(env, auto_deploy=True)
    target = f"{sales}_b"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})

    calls = unreachable(monkeypatch)
    staged = stage(env, package)
    assert staged.status_code == 200, staged.text
    preview = staged.json()
    assert preview["items"] == [
        {
            "kind": "dataset",
            "code": target,
            "name": "销售",
            "action": "new",
            "tables": [{"table_id": "orders", "name": "订单", "rows": 1, "data": "imported"}],
            "source_code": target,
            "match": {"code": sales, "name": "销售"},
            "choice": "new",
        }
    ]
    assert (preview["blockers"], preview["data_only"]) == ([], False)
    imported = confirm(env, preview["change_id"])
    assert imported.status_code == 200, imported.text
    result = imported.json()

    assert result["state"] == "published" and result["deployment_id"], result

    written = env.ok("GET", f"/resources/dataset/{target}")["files"]
    assert written == env.ok("GET", f"/resources/dataset/{sales}")["files"]
    done = run(env, result["deployment_id"])
    assert done.status == "succeeded", done.error
    assert calls == [], "有导入数据的表不该再去连数据源"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 1, "name": "a"}]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        [seed] = session.scalars(
            select(FactoryImportSeed).where(FactoryImportSeed.code == target)
        ).all()
        assert seed.used_at is not None and seed.file == b"", "用过的导入数据只留回执"
        snapshot = session.scalar(
            select(CollectionSnapshot).where(
                CollectionSnapshot.collection_id == target, CollectionSnapshot.status == "ready"
            )
        )
        assert snapshot.tables["orders"]["origin"] == "imported"


def test_导入后改过定义就不用包里的数据_照常从数据源构建(env: Env, monkeypatch) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_c"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    assert load(env, package).json()["state"] == "published"

    ship(
        env, [("dataset", target, dataset(env, "select 2 as id, 'b' as name") | {"id": target}, {})]
    )
    calls = unreachable(monkeypatch)
    done = run(env, request(env))

    assert done.status == "failed" and "数据源连不上" in (done.error or "")
    assert calls == ["orders"]


def test_共享表的数据在发布的构建阶段落成第一个版本(env: Env) -> None:
    suffix = env.sid.replace("-", "")[:8]
    code, target = f"raw_{suffix}", f"rawb_{suffix}"
    ship(env, [("table", code, TABLE, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        spec = dataset_spec(session.get(TableAsset, code))
    sync.land_rows(
        spec=spec,
        rows=[{"id": "a1", "amount": "12.50"}],
        session_factory=env.factory,
        data_root=get_settings().data_root,
    )
    package = renamed(export(env, [{"kind": "table", "id": code}]), {code: target})
    assert load(env, package).json()["state"] == "published"
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    rows = current_rows(env, target)
    assert [(r["id"], str(r["amount"])) for r in rows] == [("a1", "12.50")]


def test_同一空间同时导入两次_排队完成_不卡死进程(env: Env) -> None:

    sales, _ = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    package = export(env, [{"kind": "table", "id": internal_asset_id(sales, "orders")}])
    url = f"/api/v1/spaces/{env.sid}/code/factory-import"

    def send(client):
        files = {"file": ("迁移包.zip", package, "application/zip")}
        return client.post(url, headers=env.auth("owner", admin=True), files=files)

    assert concurrently(env.client.app, [send] * 3, env.factory) == [200] * 3


def test_不是迁移包的文件和没有编辑权限的人都被拒绝(env: Env) -> None:
    sales, _finance = codes(env)
    assert load(env, b"not a zip").status_code == 400
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: f"{sales}_d"})

    assert load(env, package, user="reader", admin=False).status_code == 403
    broken = io.BytesIO()
    with zipfile.ZipFile(broken, "w") as archive:
        manifest = json.loads(zipfile.ZipFile(io.BytesIO(package)).read("manifest.json"))
        manifest["tables"][0]["file"] = "data/missing.parquet"
        archive.writestr("manifest.json", json.dumps(manifest))
    refused = load(env, broken.getvalue())
    assert refused.status_code == 400 and "对不上" in refused.text


def test_导入数据不再过期删(env: Env) -> None:

    from datetime import datetime, timedelta, timezone

    from modules.codebase import deploy

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            FactoryImportSeed(
                repo_id=repo_id(env),
                kind="table",
                code="old_one",
                table_id="",
                tenant_id=env.tenant,
                fingerprint="x",
                file=b"",
                import_id="test-old",
                created_at=datetime.now(timezone.utc) - timedelta(days=30),
            )
        )
    with env.factory.begin() as session:
        deploy.sweep(session)
    assert [s.code for s in seeds_of(env, "old_one")] == ["old_one"]


def repo_id(env: Env) -> str:
    from db.code_models import CodeRepo

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        return session.scalar(select(CodeRepo.id).where(CodeRepo.space_id == env.sid))


def seeds_of(env: Env, code: str) -> list[FactoryImportSeed]:
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        rows = session.scalars(
            select(FactoryImportSeed).where(FactoryImportSeed.code == code)
        ).all()
        for row in rows:
            _ = row.file
        return list(rows)


def with_rows(package: bytes, rows: list[dict]) -> bytes:

    import pyarrow as pa

    source = zipfile.ZipFile(io.BytesIO(package))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in source.namelist():
            data = source.read(name)
            if name.startswith("data/"):
                schema = pq.read_table(io.BytesIO(data)).schema
                buffer = io.BytesIO()
                pq.write_table(pa.Table.from_pylist(rows, schema=schema), buffer)
                data = buffer.getvalue()
            archive.writestr(name, data)
    return out.getvalue()


def waiting_seed(env: Env, package: bytes) -> None:

    archive = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(archive.read("manifest.json"))
    prints = {
        (r["kind"], r["code"]): migration.fingerprint(r["files"]) for r in manifest["resources"]
    }
    repo = repo_id(env)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        for table in manifest["tables"]:
            session.merge(
                FactoryImportSeed(
                    repo_id=repo,
                    kind=table["kind"],
                    code=table["code"],
                    table_id=table["table_id"],
                    tenant_id=env.tenant,
                    fingerprint=prints[(table["kind"], table["code"])],
                    columns=table["columns"],
                    rows=table["rows"],
                    file=archive.read(table["file"]),
                    job_id=None,
                    import_id=f"test-{uuid.uuid4().hex[:8]}",
                    staged=False,
                    used_at=None,
                    used_version=None,
                )
            )


def run_jobs(env: Env, job_ids: list[str]) -> None:

    from db.models import CollectionJob
    from modules.governance.collection_execution import bind_runtime

    with env.factory.begin() as session:
        for job_id in job_ids:
            session.get(CollectionJob, job_id).status = "running"
    for job_id in job_ids:
        collection_builds.run_build(
            job_id,
            env.factory,
            data_root=get_settings().data_root,
            reachable_space_ids={env.sid},
            bind_execution=bind_runtime,
        )


def imported_once(env: Env, suffix: str) -> tuple[str, bytes]:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_{suffix}"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    imported = load(env, package)
    assert imported.status_code == 200, imported.text
    assert run(env, imported.json()["deployment_id"] or request(env)).status == "succeeded"
    return target, package


def test_用上之后留一行回执_第几版多少行_数据字节清掉(env: Env, monkeypatch) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_r"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    imported = load(env, package).json()
    unreachable(monkeypatch)
    assert run(env, imported["deployment_id"] or request(env)).status == "succeeded"
    receipt = env.ok("GET", f"/factory-seeds?import_id={imported['change_id']}")
    assert [(r["table_id"], r["status"], r["version"], r["rows"]) for r in receipt] == [
        ("orders", "used", "1", 1)
    ]
    assert [s.file for s in seeds_of(env, target)] == [b""], "用过的数据字节要清掉，只留回执"
    assert env.ok("GET", "/factory-seeds") == [], "用上的不在待用列表里"


def test_用上_排一单只含这些表的刷新_构建出导入版本(env: Env, monkeypatch) -> None:
    target, package = imported_once(env, "s")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    [pending] = env.ok("GET", "/factory-seeds")
    assert (pending["code"], pending["status"], pending["note"]) == (target, "waiting", "还没用上")
    assert pending["applicable"] is True
    used = env.ok(
        "POST", "/factory-seeds/use", admin=True, json={"kind": "dataset", "code": target}
    )
    assert [r["status"] for r in used] == ["running"]
    calls = unreachable(monkeypatch)
    run_jobs(env, [s.job_id for s in seeds_of(env, target) if s.job_id])
    assert calls == [], "用导入的数据，不连数据源"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 2, "name": "b"}]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        latest = session.scalar(
            select(CollectionSnapshot)
            .where(CollectionSnapshot.collection_id == target, CollectionSnapshot.status == "ready")
            .order_by(CollectionSnapshot.number.desc())
        )
        assert latest.number == 2 and latest.tables["orders"]["origin"] == "imported"
    [seed] = [s for s in seeds_of(env, target) if s.import_id.startswith("test-")]
    assert (seed.used_version, seed.file) == ("2", b"")


def test_刷新构建失败_暂存留着_说明上次没成功(env: Env, monkeypatch) -> None:
    target, package = imported_once(env, "x")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    env.ok("POST", "/factory-seeds/use", admin=True, json={"kind": "dataset", "code": target})
    monkeypatch.setattr(collection_builds, "_from_seed", lambda *_args: "坏了")
    run_jobs(env, [s.job_id for s in seeds_of(env, target) if s.job_id])
    [pending] = env.ok("GET", "/factory-seeds")
    assert pending["status"] == "waiting" and pending["note"].startswith("上次构建没成功"), pending
    waiting = [s for s in seeds_of(env, target) if s.used_at is None]
    assert [bool(s.file) for s in waiting] == [True], "没用上的数据要留着"


def test_定义和导出时不一样_用上被拒_说明原因(env: Env) -> None:
    target, package = imported_once(env, "d")
    waiting_seed(env, package)
    ship(
        env, [("dataset", target, dataset(env, "select 3 as id, 'c' as name") | {"id": target}, {})]
    )
    assert run(env, request(env)).status == "succeeded"
    refused = env.call(
        "POST", "/factory-seeds/use", admin=True, json={"kind": "dataset", "code": target}
    )
    assert refused.status_code == 409 and "定义和导出时不一样" in refused.text
    [pending] = env.ok("GET", "/factory-seeds")
    assert "定义和导出时不一样" in pending["note"] and pending["applicable"] is False


def test_用上要平台管理员(env: Env) -> None:
    target, package = imported_once(env, "a")
    waiting_seed(env, package)

    refused = env.call(
        "POST", "/factory-seeds/use", "writer", json={"kind": "dataset", "code": target}
    )
    assert refused.status_code == 403


def test_丢弃删掉这张表的暂存(env: Env) -> None:
    target, package = imported_once(env, "g")
    waiting_seed(env, package)
    env.ok("POST", "/factory-seeds/discard", json={"kind": "dataset", "code": target})
    assert seeds_of(env, target) == []


def shared_table(env: Env, code: str, rows: list[dict]) -> None:
    ship(env, [("table", code, TABLE, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        spec = dataset_spec(session.get(TableAsset, code))
    sync.land_rows(
        spec=spec, rows=rows, session_factory=env.factory, data_root=get_settings().data_root
    )


def test_共享表_用上导入的数据_排一单落地_落成新版本(env: Env) -> None:
    from db.models import LandingJob
    from modules.data_platform import landing

    suffix = env.sid.replace("-", "")[:8]
    code, target = f"raw_{suffix}", f"rawu_{suffix}"
    shared_table(env, code, [{"id": "a1", "amount": "12.50"}])
    package = renamed(export(env, [{"kind": "table", "id": code}]), {code: target})
    assert (
        run(env, load(env, package).json()["deployment_id"] or request(env)).status == "succeeded"
    )
    waiting_seed(env, with_rows(package, [{"id": "b2", "amount": Decimal("7.25")}]))
    env.ok("POST", "/factory-seeds/use", admin=True, json={"kind": "table", "code": target})
    [seed] = [s for s in seeds_of(env, target) if s.job_id]
    with env.factory.begin() as session:
        session.get(LandingJob, seed.job_id).status = "running"
    landing.execute(seed.job_id, env.factory, get_settings().data_root)
    assert [(r["id"], str(r["amount"])) for r in current_rows(env, target)] == [("b2", "7.25")]
    [seed] = [s for s in seeds_of(env, target) if s.import_id == seed.import_id]
    assert seed.used_at is not None and seed.file == b""


def test_共享表已有数据_发布时照样用导入的数据(env: Env) -> None:

    suffix = env.sid.replace("-", "")[:8]
    code, target = f"raw_{suffix}", f"rawe_{suffix}"
    shared_table(env, code, [{"id": "a1", "amount": "12.50"}])
    first = renamed(export(env, [{"kind": "table", "id": code}]), {code: target})
    assert run(env, load(env, first).json()["deployment_id"] or request(env)).status == "succeeded"

    changed = dict(TABLE, description="改过")
    ship(env, [("table", code, changed, {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        spec = dataset_spec(session.get(TableAsset, code))
    sync.land_rows(
        spec=spec,
        rows=[{"id": "c3", "amount": "1.00"}],
        session_factory=env.factory,
        data_root=get_settings().data_root,
    )
    second = renamed(export(env, [{"kind": "table", "id": code}]), {code: target})
    imported = load(env, second).json()
    assert run(env, imported["deployment_id"] or request(env)).status == "succeeded"
    assert [r["id"] for r in current_rows(env, target)] == ["c3"]
    [seed] = seeds_of(env, target)
    assert seed.used_at is not None


def on_connection(package: bytes, code: str, connection: str) -> bytes:

    source = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(source.read("manifest.json"))
    for item in manifest["resources"]:
        if item["code"] == code:
            item["files"]["orders.yaml"] = (
                item["files"]["orders.yaml"].rstrip("\n") + f"\nconnection: {connection}\n"
            )
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in source.namelist():
            if name != "manifest.json":
                archive.writestr(name, source.read(name))
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
    return out.getvalue()


def test_数据集用的连接在这个环境里没有_有导入数据照样发布_导入时说清楚(
    env: Env, monkeypatch
) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_e"
    unreachable(monkeypatch)
    package = on_connection(
        renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target}),
        target,
        "ds_gone",
    )
    preview = stage(env, package).json()

    assert any("ds_gone" in w for w in preview["warnings"]), preview
    assert confirm(env, preview["change_id"]).status_code == 200
    calls = unreachable(monkeypatch)
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert calls == []
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 1, "name": "a"}]


def test_导入的数据用过之后_加一张日期表照样发布_没变的表不连数据源也不为它授权(
    env: Env, monkeypatch
) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_g"
    package = on_connection(
        renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target}),
        target,
        "ds_gone",
    )
    assert load(env, package).status_code == 200
    unreachable(monkeypatch)
    assert run(env, request(env)).status == "succeeded"
    monkeypatch.undo()

    current = env.ok("GET", f"/resources/dataset/{target}")["definition"]
    calendar = {
        "id": "calendar",
        "name": "日期表",
        "source": {
            "kind": "date_table",
            "start": "2026-01-01",
            "end": "2026-03-31",
            "grain": "month",
        },
        "columns": [{"column": "date_key", "type": "date", "nullable": False}],
        "grain": ["date_key"],
        "storage_mode": "query_ref",
    }
    ship(env, [("dataset", target, current | {"tables": [*current["tables"], calendar]}, {})])
    real = collection_builds.run_entry
    asked: list[str] = []

    def only_dates(session, entry, **kwargs):
        asked.append(entry.id)
        if entry.id == "orders":
            return [], [], "数据源连不上"
        return real(session, entry, **kwargs)

    monkeypatch.setattr(collection_builds, "run_entry", only_dates)
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert asked == ["calendar"], "没变的 orders 沿用上一版，不读数据源"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        snapshot = session.scalar(
            select(CollectionSnapshot)
            .where(CollectionSnapshot.collection_id == target, CollectionSnapshot.status == "ready")
            .order_by(CollectionSnapshot.number.desc())
        )
        assert snapshot.number == 2 and snapshot.tables["orders"]["origin"] == "reused"

    edited = env.ok("GET", f"/resources/dataset/{target}")["definition"]
    orders = next(t for t in edited["tables"] if t["id"] == "orders")
    orders["source"]["sql"] = "select 2 as id, 'b' as name"
    ship(env, [("dataset", target, edited, {})])
    asked.clear()
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert asked == ["calendar"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        snapshot = session.scalar(
            select(CollectionSnapshot)
            .where(CollectionSnapshot.collection_id == target, CollectionSnapshot.status == "ready")
            .order_by(CollectionSnapshot.number.desc())
        )
        kept = snapshot.tables["orders"]
    assert kept["origin"] == "reused" and kept["from_number"] == 2
    assert "ds_gone" in kept["note"] and "没按新定义刷新" in kept["note"]

    edited = env.ok("GET", f"/resources/dataset/{target}")["definition"]
    fresh = copy.deepcopy(next(t for t in edited["tables"] if t["id"] == "orders"))
    fresh |= {"id": "orders_new", "name": "新订单"}
    ship(env, [("dataset", target, edited | {"tables": [*edited["tables"], fresh]}, {})])
    failed = run(env, request(env))
    assert failed.status == "failed"
    assert "ds_gone" in (failed.error or "") and "连接与上传" in (failed.error or ""), failed.error


def test_再导入一次更新过的表_用包里的新数据_不沿用旧数据(env: Env, monkeypatch) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_u"

    def package_now() -> bytes:
        return on_connection(
            renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target}),
            target,
            "ds_gone",
        )

    first = package_now()
    assert load(env, first).status_code == 200
    unreachable(monkeypatch)
    assert run(env, request(env)).status == "succeeded"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 1, "name": "a"}]
    monkeypatch.undo()

    ship(env, [("dataset", sales, dataset(env, "select 2 as id, 'b' as name"), {})])
    assert run(env, request(env)).status == "succeeded"
    second = package_now()
    imported = load(env, second)
    assert imported.status_code == 200, imported.text
    calls = unreachable(monkeypatch)
    done = run(env, imported.json()["deployment_id"] or request(env))
    assert done.status == "succeeded", done.error
    assert calls == [], "有导入数据的表不连数据源"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 2, "name": "b"}]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        snapshot = session.scalar(
            select(CollectionSnapshot)
            .where(CollectionSnapshot.collection_id == target, CollectionSnapshot.status == "ready")
            .order_by(CollectionSnapshot.number.desc())
        )
        assert snapshot.tables["orders"]["origin"] == "imported"
        assert not snapshot.tables["orders"].get("note")


def test_发布失败不丢导入数据_下一次发布照样用(env: Env, monkeypatch) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target, report = f"{sales}_f", f"{finance}_f"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    assert load(env, package).json()["state"] == "published"
    bound = model(env) | {
        "id": report,
        "bindings": {
            "orders": {"collection_id": target, "definition_revision": 1, "table_id": "orders"}
        },
    }
    ship(env, [("model", report, bound, {})])
    calls = unreachable(monkeypatch)
    failed = run(env, request(env))
    assert failed.status == "failed" and "行权限" in (failed.error or ""), failed.error
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        left = session.scalars(
            select(FactoryImportSeed.table_id).where(FactoryImportSeed.code == target)
        ).all()
    assert left == ["orders"], "发布没上线，导入的数据要留着"
    production = env.ok("GET", "/environments")[0]
    set_environment(
        env, row_policies={**production["row_policies"], report: {"unrestricted": True}}
    )
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert calls == [], "第二次发布照样用导入的数据，不连数据源"


def test_模型没选行权限_发布前就拦住_不再合并后才部署失败(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    draft = env.ok("POST", "/draft", "owner")["id"]
    other = f"{finance}_g"
    env.ok(
        "PUT",
        f"/changes/{draft}/resources/model/{other}",
        "owner",
        json={"definition": model(env) | {"id": other}, "base": {}},
    )
    checked = env.ok("GET", f"/changes/{draft}/preflight", "owner")
    [blocker] = checked["blockers"]
    assert other in blocker["message"] and "行权限" in blocker["message"]
    result = env.ok("POST", f"/changes/{draft}/publish", "owner", json={})
    assert result["state"] == "blocked"
    assert "行权限" in result["blockers"][0]["message"]


def both(env: Env, suffix: str) -> tuple[bytes, str, str]:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target, report = f"{sales}_{suffix}", f"{finance}_{suffix}"
    exported = export(env, [{"kind": "collection", "id": sales}, {"kind": "model", "id": finance}])
    return renamed(exported, {sales: target, finance: report}), target, report


def test_只导入勾选的_不按原目录就放到仓库根目录(env: Env) -> None:
    package, target, report = both(env, "h")
    preview = stage(env, package, select=[f"dataset:{target}"], keep_directories=False).json()
    assert [i["code"] for i in preview["items"]] == [target]
    assert confirm(env, preview["change_id"]).status_code == 200
    assert env.ok("GET", f"/resources/dataset/{target}")["directory"] == target
    assert env.call("GET", f"/resources/model/{report}").status_code == 404, "没勾的模型不导入"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        seeded = session.scalars(
            select(FactoryImportSeed.code).where(FactoryImportSeed.code.in_([target, report]))
        ).all()
    assert seeded == [target]


def test_按原目录导入_目录和源环境一样(env: Env) -> None:
    package, target, _report = both(env, "i")
    source = json.loads(zipfile.ZipFile(io.BytesIO(package)).read("manifest.json"))
    directory = next(r["directory"] for r in source["resources"] if r["code"] == target)
    load(env, package, select=[f"dataset:{target}"])
    assert env.ok("GET", f"/resources/dataset/{target}")["directory"] == directory


def test_模型没选行权限_预检里是可选的阻断_确认时先按不受限上线(env: Env) -> None:

    package, target, report = both(env, "j")
    preview = stage(env, package).json()
    [blocker] = preview["blockers"]
    assert blocker["kind"] == "row_policy" and report in blocker["paths"], blocker
    held = confirm(env, preview["change_id"]).json()
    assert held["state"] == "blocked" and held["blockers"][0]["kind"] == "row_policy", held
    assert env.call("GET", f"/resources/model/{report}").status_code == 404, "被拦就不上线"

    mine = stage(env, package, user="writer", admin=False).json()
    refused = confirm(env, mine["change_id"], user="writer", admin=False, ignore_row_policy=True)
    assert refused.status_code == 403, refused.text
    env.client.delete(
        f"/api/v1/spaces/{env.sid}/code/factory-import/{mine['change_id']}",
        headers=env.auth("writer"),
    )
    done = confirm(env, preview["change_id"], ignore_row_policy=True).json()
    assert done["state"] == "published", done
    production = env.ok("GET", "/environments")[0]
    assert production["row_policies"][report]["unrestricted"] is True
    assert run(env, request(env)).status == "succeeded"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 1, "name": "a"}]


def test_不是平台管理员导入_交给平台管理员批准上线(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_k"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})

    result = load(env, package, user="writer", admin=False).json()

    assert result["state"] == "awaiting_approval", result


def test_空间不许自批_导入等别人批_说清原因和在哪改(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    target = f"{sales}_sa"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    result = load(env, package).json()
    assert result["state"] == "awaiting_approval", result
    assert "不能批准自己" in result["warnings"][0], result


def environment_deployment(env: Env) -> str | None:
    return (env.ok("GET", "/environments")[0].get("deployment") or {}).get("id")


def test_导入先预检_逐项新增覆盖不变_确认前不发布不用数据(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_p"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    live = environment_deployment(env)
    preview = stage(env, package).json()
    assert [(i["code"], i["action"]) for i in preview["items"]] == [(target, "new")]
    assert environment_deployment(env) == live, "预检不部署"
    assert env.call("GET", f"/resources/dataset/{target}").status_code == 404, "确认前不上线"
    [seed] = env.ok("GET", "/factory-seeds")
    assert (seed["code"], seed["status"]) == (target, "staged")
    assert confirm(env, preview["change_id"]).json()["state"] == "published"
    assert run(env, request(env)).status == "succeeded"
    same = stage(env, package).json()
    assert [i["action"] for i in same["items"]] == ["same"] and same["data_only"]
    changed = stage(env, on_connection(package, target, "ds_x")).json()
    assert [i["action"] for i in changed["items"]] == ["replace"]


def test_只更新数据_不发版_构建一版导入数据_模型跟着走(env: Env, monkeypatch) -> None:
    from db.models import DatasetCollection
    from modules.data_platform import collection_snapshots

    target, package = imported_once(env, "o")
    preview = stage(env, with_rows(package, [{"id": 2, "name": "b"}])).json()
    assert preview["data_only"] and preview["blockers"] == [], preview
    assert preview["items"][0]["tables"] == [
        {"table_id": "orders", "name": "订单", "rows": 1, "data": "imported"}
    ]
    live = environment_deployment(env)
    result = confirm(env, preview["change_id"]).json()
    assert result["state"] == "building" and result["deployment_id"] is None, result
    assert environment_deployment(env) == live, "只更新数据不发版"
    calls = unreachable(monkeypatch)
    run_jobs(env, [s.job_id for s in seeds_of(env, target)])
    assert calls == [], "用导入的数据，不连数据源"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 2, "name": "b"}]
    receipt = env.ok("GET", f"/factory-seeds?import_id={preview['change_id']}")
    assert [(r["status"], r["version"]) for r in receipt] == [("used", "2")]

    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        record = session.get(DatasetCollection, target)
        latest = collection_snapshots.latest_ready(
            session, target, revision=record.published_revision
        )
        assert latest is not None and latest.number == 2


def test_只放进草稿_不发版_之后发布时用上暂存(env: Env, monkeypatch) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_q"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    preview = stage(env, package).json()
    live = environment_deployment(env)
    result = confirm(env, preview["change_id"], mode="draft").json()
    assert result["state"] == "draft" and result["deployment_id"] is None, result
    assert environment_deployment(env) == live, "只放进草稿不发版"
    assert env.call("GET", f"/resources/dataset/{target}").status_code == 404
    draft = result["change_id"]
    assert env.ok("GET", f"/changes/{draft}/resources/dataset/{target}")["code"] == target
    [seed] = env.ok("GET", "/factory-seeds")
    assert seed["status"] == "waiting", seed
    published = env.ok("POST", f"/changes/{draft}/publish", admin=True, json={})
    assert published["state"] == "published", published
    calls = unreachable(monkeypatch)
    assert run(env, published["deployment_id"] or request(env)).status == "succeeded"
    assert calls == []
    receipt = env.ok("GET", f"/factory-seeds?import_id={preview['change_id']}")
    assert [r["status"] for r in receipt] == ["used"]


def test_取消导入_关掉变更_删掉它名下的暂存(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_n"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    preview = stage(env, package).json()
    env.ok("DELETE", f"/factory-import/{preview['change_id']}")
    assert seeds_of(env, target) == []
    assert env.ok("GET", f"/changes/{preview['change_id']}")["status"] == "closed"
    assert confirm(env, preview["change_id"]).status_code == 409


def test_待用列表包含没确认的预检_丢弃即取消(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_l"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    preview = stage(env, package).json()
    [seed] = env.ok("GET", "/factory-seeds")
    assert seed["status"] == "staged" and seed["import_id"] == preview["change_id"]
    env.ok("POST", "/factory-seeds/discard", json={"kind": "dataset", "code": target})
    assert seeds_of(env, target) == []
    assert env.ok("GET", f"/changes/{preview['change_id']}")["status"] == "closed"


def test_确认一次导入_不会用到另一份还没确认的暂存(env: Env, monkeypatch) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_w"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    first = stage(env, package).json()

    second = stage(
        env, with_rows(package, [{"id": 9, "name": "z"}]), user="writer", admin=False
    ).json()
    assert confirm(env, first["change_id"]).json()["state"] == "published"
    calls = unreachable(monkeypatch)
    done = run(env, request(env))

    assert done.status == "succeeded" and calls == [], done.error
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 1, "name": "a"}]
    staged = [s for s in seeds_of(env, target) if s.staged]
    assert [s.import_id for s in staged] == [second["change_id"]]


def test_只更新数据_确认前线上定义变了_拒绝不构建(env: Env) -> None:
    target, package = imported_once(env, "v")
    preview = stage(env, with_rows(package, [{"id": 2, "name": "b"}])).json()
    assert preview["data_only"]
    ship(
        env, [("dataset", target, dataset(env, "select 3 as id, 'c' as name") | {"id": target}, {})]
    )
    assert run(env, request(env)).status == "succeeded"
    refused = confirm(env, preview["change_id"])
    assert refused.status_code == 409 and "定义和导出时不一样" in refused.text
    assert [(s.job_id, s.staged) for s in seeds_of(env, target) if s.staged] == [(None, True)]


def test_只更新数据要平台管理员(env: Env) -> None:
    target, package = imported_once(env, "m")
    preview = stage(env, with_rows(package, [{"id": 2, "name": "b"}]), user="writer", admin=False)
    refused = confirm(env, preview.json()["change_id"], user="writer", admin=False)
    assert refused.status_code == 403, refused.text
    assert all(s.job_id is None for s in seeds_of(env, target))


def test_重复确认_不排第二单(env: Env) -> None:
    from db.models import CollectionJob

    target, package = imported_once(env, "t")
    preview = stage(env, with_rows(package, [{"id": 2, "name": "b"}])).json()
    assert confirm(env, preview["change_id"]).json()["state"] == "building"
    again = confirm(env, preview["change_id"])
    assert again.status_code == 409 and "已经确认过" in again.text
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        jobs = session.scalars(
            select(CollectionJob.id).where(
                CollectionJob.collection_id == target, CollectionJob.kind == "refresh"
            )
        ).all()
    assert len(jobs) == 1


def test_旧格式的包照样能导(env: Env, monkeypatch) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_y"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    source = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(source.read("manifest.json"))
    manifest["format"] = "shuzi-factory/1"
    for table in manifest["tables"]:
        table.pop("included", None)
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in source.namelist():
            if name != "manifest.json":
                archive.writestr(name, source.read(name))
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
    preview = stage(env, out.getvalue()).json()
    assert preview["items"][0]["tables"][0]["data"] == "imported", preview
    unreachable(monkeypatch)
    assert confirm(env, preview["change_id"]).json()["state"] == "published"
    assert run(env, request(env)).status == "succeeded"
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 1, "name": "a"}]


def test_编码被别的空间占用_照原编码导入_不再拦也不改名(env: Env) -> None:

    from db.models import DatasetCollection
    from modules.codebase import instances

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_z"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    taken = instances.instance_id(env.tenant, "production", target)
    with env.factory.begin() as session:
        session.execute(
            DatasetCollection.__table__.insert().values(
                id=taken, tenant_id="someone_else", draft={}, draft_revision=1
            )
        )
    try:
        preview = stage(env, package).json()
        assert preview["blockers"] == [], preview["blockers"]
        [item] = preview["items"]
        assert item["source_code"] == target and item["code"] == target
        assert item["action"] == "new"
    finally:
        with env.factory.begin() as session:
            session.execute(
                DatasetCollection.__table__.delete().where(DatasetCollection.id == taken)
            )


def test_上线被拦之后改成只放进草稿_定义照样写进草稿(env: Env) -> None:

    package, target, report = both(env, "u")
    preview = stage(env, package).json()
    assert confirm(env, preview["change_id"]).json()["state"] == "blocked"
    result = confirm(env, preview["change_id"], mode="draft").json()
    assert result["state"] == "draft", result
    draft = result["change_id"]
    assert env.ok("GET", f"/changes/{draft}/resources/model/{report}")["code"] == report
    assert env.ok("GET", f"/changes/{draft}/resources/dataset/{target}")["code"] == target


def test_导出向导列出线上那一版的资源和目录(env: Env) -> None:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    listed = {r["code"]: r for r in env.ok("GET", "/factory-export/resources", admin=True)}
    assert (listed[sales]["kind"], listed[sales]["name"]) == ("collection", "销售")
    assert listed[sales]["directory"] == env.ok("GET", f"/resources/dataset/{sales}")["directory"]
    assert listed[finance]["kind"] == "model"


def test_导出前列出要带的表_可以逐表不带(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    items = [{"kind": "collection", "id": sales}]
    tables = env.ok("POST", "/factory-export/tables", admin=True, json={"items": items})
    assert [(t["code"], t["table_id"], t["rows"]) for t in tables] == [(sales, "orders", 1)]
    body = {"items": items, "title": "包"}
    skipped = body | {"skip_tables": [f"dataset:{sales}:orders"]}
    assert env.call("POST", "/factory-export", admin=True, json=skipped).status_code == 202


def test_导出可以不带数据_导入时写明从数据源构建(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    package = export(env, [{"kind": "collection", "id": sales}], include_data=False)
    archive = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(archive.read("manifest.json"))
    assert manifest["format"] == "shuzi-factory/2"
    assert [(t["table_id"], t["included"], t["rows"]) for t in manifest["tables"]] == [
        ("orders", False, 1)
    ]
    assert not [name for name in archive.namelist() if name.startswith("data/")]
    target = f"{sales}_nd"
    preview = stage(env, renamed(package, {sales: target})).json()
    assert preview["items"][0]["tables"] == [
        {"table_id": "orders", "name": "订单", "rows": None, "data": "source"}
    ]
    assert seeds_of(env, target) == []


def test_导出逐表不带数据(env: Env) -> None:
    sales, _finance = codes(env)
    suffix = env.sid.replace("-", "")[:8]
    raw = f"raw_{suffix}"
    ship(env, [("table", raw, TABLE, {}), ("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        spec = dataset_spec(session.get(TableAsset, raw))
    sync.land_rows(
        spec=spec,
        rows=[{"id": "a1", "amount": "12.50"}],
        session_factory=env.factory,
        data_root=get_settings().data_root,
    )
    package = export(
        env,
        [{"kind": "collection", "id": sales}, {"kind": "table", "id": raw}],
        skip_tables=[f"dataset:{sales}:orders"],
    )
    manifest = json.loads(zipfile.ZipFile(io.BytesIO(package)).read("manifest.json"))
    assert sorted((t["code"], t["included"]) for t in manifest["tables"]) == [
        (raw, True),
        (sales, False),
    ]


def test_已有数据的共享表_定义没变_别的发布不拿导入的数据覆盖(env: Env) -> None:

    suffix = env.sid.replace("-", "")[:8]
    code, target = f"raw_{suffix}", f"rawk_{suffix}"
    shared_table(env, code, [{"id": "a1", "amount": "12.50"}])
    package = renamed(export(env, [{"kind": "table", "id": code}]), {code: target})
    assert (
        run(env, load(env, package).json()["deployment_id"] or request(env)).status == "succeeded"
    )
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        spec = dataset_spec(session.get(TableAsset, target))
    sync.land_rows(
        spec=spec,
        rows=[{"id": "n9", "amount": "1.00"}],
        session_factory=env.factory,
        data_root=get_settings().data_root,
    )
    waiting_seed(env, with_rows(package, [{"id": "old", "amount": Decimal("9.99")}]))
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    assert [r["id"] for r in current_rows(env, target)] == ["n9"], "别的发布不能覆盖共享表"
    [pending] = [s for s in seeds_of(env, target) if s.used_at is None]
    assert pending.job_id is None


def test_预检不动已有的待用数据_取消后还在(env: Env) -> None:

    target, package = imported_once(env, "c")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    preview = stage(env, with_rows(package, [{"id": 3, "name": "c"}])).json()
    env.ok("DELETE", f"/factory-import/{preview['change_id']}")
    waiting = [s for s in seeds_of(env, target) if s.used_at is None]
    assert [(s.staged, s.import_id.startswith("test-")) for s in waiting] == [(False, True)]


def test_确认导入时才替换同一张表旧的待用数据(env: Env, monkeypatch) -> None:
    target, package = imported_once(env, "rr")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    preview = stage(env, with_rows(package, [{"id": 3, "name": "c"}])).json()
    assert confirm(env, preview["change_id"]).json()["state"] == "building"
    unreachable(monkeypatch)
    run_jobs(env, [s.job_id for s in seeds_of(env, target) if s.job_id])
    assert current_rows(env, internal_asset_id(target, "orders")) == [{"id": 3, "name": "c"}]
    assert not [s for s in seeds_of(env, target) if s.import_id.startswith("test-")]


def test_正在用的导入数据不能丢弃(env: Env) -> None:
    target, package = imported_once(env, "qq")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    env.ok("POST", "/factory-seeds/use", admin=True, json={"kind": "dataset", "code": target})
    refused = env.call("POST", "/factory-seeds/discard", json={"kind": "dataset", "code": target})
    assert refused.status_code == 409, refused.text
    assert [s for s in seeds_of(env, target) if s.used_at is None]


def test_放进草稿等发布的数据_说明发布后用上_不说用不上(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_dd"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    preview = stage(env, package).json()
    assert confirm(env, preview["change_id"], mode="draft").json()["state"] == "draft"
    [seed] = env.ok("GET", "/factory-seeds")
    assert seed["status"] == "waiting" and "发布后用上" in seed["note"], seed
    assert seed["applicable"] is False

    refused = env.call(
        "POST", "/factory-seeds/use", admin=True, json={"kind": "dataset", "code": target}
    )
    assert refused.status_code == 409 and "发布后用上" in refused.text, refused.text


def test_发布中途出错_导入还能取消_什么都没留下(env: Env, monkeypatch) -> None:

    from contracts.errors import ConflictError
    from modules.codebase import publishing, service

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_ee"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    preview = stage(env, package).json()

    def broken(session, principal, space_id, _repo, change):
        service.submit(session, principal, space_id, change.id)
        raise ConflictError("合并失败")

    monkeypatch.setattr(publishing, "_merge_now", broken)
    held = confirm(env, preview["change_id"]).json()
    assert held["state"] == "blocked", held
    assert env.ok("GET", f"/changes/{preview['change_id']}")["status"] == "open"
    env.ok("DELETE", f"/factory-import/{preview['change_id']}")
    assert seeds_of(env, target) == []


def test_导入的数据构建途中不见了_失败_不退回去读数据源(env: Env, monkeypatch) -> None:

    from db.models import CollectionJob

    target, package = imported_once(env, "gg")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    env.ok("POST", "/factory-seeds/use", admin=True, json={"kind": "dataset", "code": target})
    [job_id] = {s.job_id for s in seeds_of(env, target) if s.job_id}
    with env.factory.begin() as session:
        session.execute(
            FactoryImportSeed.__table__.delete().where(FactoryImportSeed.job_id == job_id)
        )
    calls = unreachable(monkeypatch)

    monkeypatch.setattr(
        collection_builds, "_build_table", _seeded(collection_builds._build_table, "orders")
    )
    run_jobs(env, [job_id])
    assert calls == [], "不能退回去读数据源"
    with env.factory() as session:
        job = session.get(CollectionJob, job_id)
        assert job.status == "failed" and "导入的数据在构建途中不见了" in (job.error or "")


def _seeded(real, table_id: str):
    def build(*args, **kwargs):
        if args[3].id == table_id:
            kwargs["imported"] = True
        return real(*args, **kwargs)

    return build


def test_再次预检取代自己上一次没确认的预检_以最后一次为准(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_ss"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    first = stage(env, package).json()
    second = stage(env, package).json()
    assert env.ok("GET", f"/changes/{first['change_id']}")["status"] == "closed"
    assert [s.import_id for s in seeds_of(env, target)] == [second["change_id"]]
    assert confirm(env, first["change_id"]).status_code == 409
    assert confirm(env, second["change_id"]).json()["state"] == "published"


def test_别人的预检不受影响(env: Env) -> None:
    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    target = f"{sales}_so"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    theirs = stage(env, package, user="writer", admin=False).json()
    stage(env, package)
    assert env.ok("GET", f"/changes/{theirs['change_id']}")["status"] == "open"


def test_连点两次用上_只排一单(env: Env) -> None:
    from db.models import CollectionJob

    target, package = imported_once(env, "ww")
    waiting_seed(env, with_rows(package, [{"id": 2, "name": "b"}]))
    body = {"kind": "dataset", "code": target}
    first = env.ok("POST", "/factory-seeds/use", admin=True, json=body)
    second = env.ok("POST", "/factory-seeds/use", admin=True, json=body)
    assert [r["status"] for r in first] == [r["status"] for r in second] == ["running"]
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        queued = session.scalars(
            select(CollectionJob.id).where(
                CollectionJob.collection_id == target, CollectionJob.status == "queued"
            )
        ).all()
    assert len(queued) == 1


def test_连点两次刷新_只排一单(env: Env) -> None:
    target, _package = imported_once(env, "rf")
    path = f"/api/v1/dataset-collections/{target}/refresh"
    first = env.client.post(path, headers=env.auth(admin=True), json={"tables": None})
    second = env.client.post(path, headers=env.auth(admin=True), json={"tables": None})
    assert first.status_code == second.status_code == 202, (first.text, second.text)
    assert first.json()["job_id"] == second.json()["job_id"]


def test_预检和回执带上数据集名和表名_界面不用显示编码(env: Env, monkeypatch) -> None:

    package, target, _report = both(env, "names")
    preview = stage(env, package).json()
    tables = [t for item in preview["items"] for t in item["tables"]]
    assert tables and all(t["name"] == "订单" for t in tables), tables
    seeds = env.ok("GET", f"/factory-seeds?import_id={preview['change_id']}", "owner")
    assert seeds, "这次导入带了数据"
    assert {(s["code"], s["name"], s["table_name"]) for s in seeds} == {(target, "销售", "订单")}


def test_只导入不上线_能直接应用的空间里数据集放进编辑暂存_应用时用上导入的数据(
    env: Env, monkeypatch
) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    set_environment(env, auto_deploy=True)
    assert env.ok("GET", "")["apply_ready"]
    target = f"{sales}_s"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: target})
    preview = stage(env, package).json()
    result = confirm(env, preview["change_id"], mode="draft").json()
    assert result["state"] == "draft" and any("编辑暂存" in w for w in result["warnings"]), result
    assert env.ok("GET", "/draft") is None, "数据集不进草稿"
    stashed = env.ok("GET", f"/stash/dataset/{target}")
    assert stashed["definition"]["id"] == target and stashed["base"] == {}

    item = {
        "kind": "dataset",
        "code": target,
        "op": "save",
        "definition": stashed["definition"],
        "base": {},
    }
    checked = env.ok("POST", "/apply/check", admin=True, json={"items": [item]})
    assert checked["blockers"] == [], checked
    calls = unreachable(monkeypatch)
    record = env.ok(
        "POST",
        "/apply",
        admin=True,
        json={"idempotency_key": "imp", "items": [item], "check_id": checked["check_id"]},
    )
    assert run(env, record["deployment_id"]).status == "succeeded"
    assert calls == [], "用导入的数据，不连数据源"
    receipt = env.ok("GET", f"/factory-seeds?import_id={preview['change_id']}")
    assert [r["status"] for r in receipt] == ["used"]


def test_跨空间导入_编码在原空间用着_照原编码导入_模型绑本空间的数据集_原空间不动(
    env: Env, monkeypatch
) -> None:

    from db.models import DatasetCollection
    from modules.codebase import instances
    from tests.test_code_repository import purge_projections

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    package = export(env, [{"kind": "collection", "id": sales}, {"kind": "model", "id": finance}])
    source = env.sid
    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": f"导入目标{uuid.uuid4().hex[:6]}"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    target_space = created.json()["id"]
    try:
        env.sid = target_space
        set_environment(env, auto_deploy=True)
        calls = unreachable(monkeypatch)
        preview = stage(env, package).json()
        items = {i["source_code"]: i for i in preview["items"]}
        new_sales, new_finance = items[sales]["code"], items[finance]["code"]
        assert (new_sales, new_finance) == (sales, finance), "空间之间独立，编码不换"
        assert all(i["action"] == "new" and i["match"] is None for i in items.values())
        assert [b["kind"] for b in preview["blockers"]] == ["row_policy"], preview["blockers"]

        bound = env.ok("GET", f"/changes/{preview['change_id']}/resources/model/{new_finance}")
        assert bound["definition"]["bindings"]["orders"]["collection_id"] == new_sales

        result = confirm(env, preview["change_id"], ignore_row_policy=True).json()
        assert result["state"] == "published" and result["deployment_id"], result
        done = run(env, result["deployment_id"])
        assert done.status == "succeeded", done.error
        assert calls == [], "有导入数据的表不该再去连数据源"
        own_sales = instances.space_instance_id(env.tenant, "production", target_space, sales)
        own_finance = instances.space_instance_id(env.tenant, "production", target_space, finance)
        with env.factory() as session:
            session.info["tenant_id"] = env.tenant
            mine = session.get(SemanticModel, own_finance)
            assert mine is not None and mine.space_id == target_space
            assert mine.draft["bindings"]["orders"]["collection_id"] == own_sales
        assert current_rows(env, internal_asset_id(own_sales, "orders")) == [{"id": 1, "name": "a"}]
    finally:
        env.sid = source
        with env.factory.begin() as session:
            purge_projections(session.connection(), target_space)
            session.execute(
                DatasetCollection.__table__.delete().where(
                    DatasetCollection.__table__.c.space_id == target_space
                )
            )
            session.connection().exec_driver_sql(
                "DELETE FROM workspace WHERE id = %s", (target_space,)
            )

    assert env.ok("GET", f"/resources/dataset/{sales}")["code"] == sales
    assert env.ok("GET", f"/resources/model/{finance}")["code"] == finance


def test_目标空间里有同名的_选替换就沿用它的编码_不新建(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    other = f"{sales}_r"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: other})

    as_new = stage(env, package).json()
    [item] = as_new["items"]
    assert (item["code"], item["choice"], item["match"]["code"]) == (other, "new", sales)

    replaced = stage(env, package, resolutions={f"dataset:{other}": "replace"}).json()
    [item] = replaced["items"]
    assert (item["code"], item["source_code"], item["choice"]) == (sales, other, "replace")
    assert item["action"] == "same", "定义一字不差：替换等于不变"
    assert (
        env.call("GET", f"/changes/{replaced['change_id']}/resources/dataset/{other}").status_code
        == 404
    ), "选了替换就不该多出一份"


def test_报表也能导出_带上它用的模型和数据集_导入时认得出(env: Env) -> None:

    from modules.codebase.codecs import report_id
    from tests.test_code_deploy import chart

    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    listed = {r["code"]: r for r in env.ok("GET", "/factory-export/resources", admin=True)}
    assert (listed["monthly"]["kind"], listed["monthly"]["report_kind"]) == ("report", "chart")

    package = export(env, [{"kind": "report", "id": report_id(env.sid, "chart", "monthly")}])
    manifest = manifest_of(package)
    assert {(r["kind"], r["code"]) for r in manifest["resources"]} == {
        ("chart", "monthly"),
        ("model", finance),
        ("dataset", sales),
    }
    assert {r["code"]: r for r in manifest["resources"]}["monthly"]["name"] == "月度成交"

    staged = stage(env, package)
    assert staged.status_code == 200, staged.text
    items = {(i["kind"], i["code"]): i for i in staged.json()["items"]}
    assert items[("chart", "monthly")]["action"] == "same"


def test_导入报表_覆盖空间里改过的那份并上线(env: Env) -> None:
    from modules.codebase.codecs import report_id
    from tests.test_code_deploy import chart

    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    package = export(env, [{"kind": "report", "id": report_id(env.sid, "chart", "monthly")}])
    ship(env, [("chart", "monthly", chart(env), {"name": "改过的名字"})])
    assert run(env, request(env)).status == "succeeded"

    staged = stage(env, package)
    assert staged.status_code == 200, staged.text
    items = {(i["kind"], i["code"]): i for i in staged.json()["items"]}
    assert items[("chart", "monthly")]["action"] == "replace"
    done = confirm(env, staged.json()["change_id"], mode="publish")
    assert done.status_code == 200, done.text

    assert env.ok("GET", "/resources/chart/monthly")["name"] == "月度成交"


def test_中文编码的报表导出的包能导回来(env: Env) -> None:

    from modules.codebase.codecs import report_id
    from tests.test_code_deploy import chart

    sales, finance = codes(env)
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "月度成交", chart(env), {"name": "月度成交"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    package = export(env, [{"kind": "report", "id": report_id(env.sid, "chart", "月度成交")}])
    staged = stage(env, package)
    assert staged.status_code == 200, staged.text
    assert ("chart", "月度成交") in {(i["kind"], i["code"]) for i in staged.json()["items"]}


def test_package_that_unzips_too_big_is_refused_before_reading(monkeypatch) -> None:

    monkeypatch.setattr(migration, "MAX_PACKAGE_BYTES", 1000)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps({"format": "shuzi-factory/2"}))
        archive.writestr("tables/x.parquet", b"\0" * 5000)
    assert len(buffer.getvalue()) < 1000
    with pytest.raises(InvalidRequestError, match="解压后"):
        migration._read(buffer.getvalue())


def test_包里的可视化图表已下线_勾了就拒绝_不勾照常导入(env: Env) -> None:

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    package = renamed(export(env, [{"kind": "collection", "id": sales}]), {sales: f"{sales}_g"})
    source = zipfile.ZipFile(io.BytesIO(package))
    manifest = json.loads(source.read("manifest.json"))
    manifest["resources"].append(
        {
            "kind": "graphic",
            "code": "legacy_g",
            "name": "存量探索",
            "directory": "legacy_g",
            "files": {
                "graphic.yaml": f"name: 存量探索\ndataset: {sales}_g\ntable: orders\n",
                "config.json": "[]\n",
            },
        }
    )
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name in source.namelist():
            if name != "manifest.json":
                archive.writestr(name, source.read(name))
        archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
    with_graphic = out.getvalue()
    refused = stage(env, with_graphic)
    assert refused.status_code == 400 and "已下线" in refused.text
    picked = stage(env, with_graphic, select=[f"dataset:{sales}_g"])
    assert picked.status_code == 200, picked.text
