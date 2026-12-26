from __future__ import annotations

from decimal import Decimal

import pyarrow.parquet as pq
import pytest
from sqlalchemy import select

from core.settings import get_settings
from db.code_models import CodeDeployment
from db.models import CollectionJob, TableAsset
from modules.codebase import deploy
from modules.data_platform import collection_jobs, repository, versioning
from modules.data_platform.materialize import internal_asset_id
from modules.data_platform.storage import VersionLayout
from tests.test_code_deploy import codes, request, run, ship
from tests.test_code_repository import default_env  # noqa: F401  pytest
from tests.test_model_follow import (
    build_queued,
    chain,  # noqa: F401
    dataset,
    env,  # noqa: F401
    held,
    live,
    version_of,
    write_source,
)
from tests.test_task_executor import upstream_chain

pytestmark = pytest.mark.integration


def _sql(definition: dict, sql: str) -> dict:
    definition["tables"][0]["source"]["sql"] = sql
    return definition


def upstream(chain, sql: str) -> tuple[str, str, dict]:  # noqa: F811
    up = dataset(chain)
    return ("dataset", up["id"], _sql(up, sql), {})


def upstream_of(chain, code: str, sql: str) -> tuple[str, str, dict]:  # noqa: F811
    return ("dataset", code, _sql(dataset(chain, code=code), sql), {})


def downstream(chain, down: str, shared: str, sql: str) -> tuple[str, str, dict]:  # noqa: F811
    reading = dataset(chain, code=down)
    reading["tables"][0]["source"]["inputs"] = [{"alias": "src", "table_asset_id": shared}]
    return ("dataset", down, _sql(reading, sql), {})


def live_rows(chain, collection_id: str) -> list[dict]:  # noqa: F811

    asset_id = internal_asset_id(collection_id, "orders")
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        asset = session.get(TableAsset, asset_id)
        version = versioning.current_version(session, asset_id).version_id
        path = VersionLayout(chain.settings.data_root, asset_id, version).table_path(
            asset.table_name
        )
    return pq.read_table(path).to_pylist()


def current_version(chain, collection_id: str) -> str:  # noqa: F811
    with chain.env.factory() as session:
        session.info["tenant_id"] = chain.env.tenant
        return versioning.current_version(
            session, internal_asset_id(collection_id, "orders")
        ).version_id


def step(chain, deployment_id: str) -> CodeDeployment:  # noqa: F811
    deploy.advance(chain.env.factory, get_settings(), deployment_id, chain=False)
    with chain.env.factory() as session:
        return session.get(CodeDeployment, deployment_id)


def jobs_of(chain, deployment_id: str) -> dict[str, CollectionJob]:  # noqa: F811
    with chain.env.factory() as session:
        return {
            j.collection_id: j
            for j in session.scalars(
                select(CollectionJob).where(CollectionJob.deployment_id == deployment_id)
            )
        }


def test_D等U的暂存构建成功才入队_读U这次暂存的那一版_无关的照旧并行(chain) -> None:  # noqa: F811

    up, down, shared = upstream_chain(chain)
    other = up + "_i"
    ship(
        chain.env,
        [
            upstream(chain, "select id, upper(name) as name, amount from src"),
            downstream(chain, down, shared, "select id, name, amount from src where id > 0"),
            ("dataset", other, dataset(chain, code=other), {}),
        ],
    )
    deployment_id = request(chain.env)
    row = step(chain, deployment_id)
    for _ in range(5):
        if row.phase == "wait_builds":
            break
        row = step(chain, deployment_id)
    assert row.phase == "wait_builds", row.error
    items = row.state["datasets"]
    assert items[up]["job"] and items[other]["job"], "U 和无关的数据集一开始就入队"
    assert not items[down]["job"] and items[down]["after"] == [up], "D 等 U"
    assert set(jobs_of(chain, deployment_id)) == {up, other}
    build_queued(chain)
    jobs = jobs_of(chain, deployment_id)
    assert jobs[up].status == "success", jobs[up].error
    staged = version_of(chain, jobs[up].id)
    assert staged != current_version(chain, up), "U 这一版还只是暂存的"
    row = step(chain, deployment_id)
    row = step(chain, deployment_id)
    jobs = jobs_of(chain, deployment_id)
    assert down in jobs and row.state["datasets"][down]["job"] == jobs[down].id
    with chain.env.factory() as session:
        downs = session.scalars(
            select(CollectionJob.id).where(
                CollectionJob.deployment_id == deployment_id, CollectionJob.collection_id == down
            )
        ).all()
    assert len(downs) == 1, "D 只入队一次"
    assert jobs[down].input_versions[shared] == staged, "D 钉的是 U 这次暂存的那一版"
    done = run(chain.env, deployment_id)
    assert done.status == "succeeded", done.error
    assert current_version(chain, up) == staged
    assert [r["name"] for r in live_rows(chain, down)] == ["A"], "D 按 U 这次的新数据算"


def test_U构建失败_D不构建_整次部署失败_线上不变(chain) -> None:  # noqa: F811

    up, down, shared = upstream_chain(chain)
    before = (current_version(chain, up), current_version(chain, down), held(chain))
    duplicate = "select id, name, amount from src union all select id, name, amount from src"
    ship(
        chain.env,
        [
            upstream(chain, duplicate),
            downstream(chain, down, shared, "select id, name, amount from src where id > 0"),
        ],
    )
    deployment_id = request(chain.env)
    done = run(chain.env, deployment_id)
    assert done.status == "failed" and up in (done.error or ""), done.error
    assert not done.state["datasets"][down]["job"]
    assert down not in jobs_of(chain, deployment_id), "U 失败，D 不构建"
    assert (current_version(chain, up), current_version(chain, down), held(chain)) == before


def test_同一次部署里数据集互相读_成环_退回同时构建并写明原因(chain) -> None:  # noqa: F811

    up, down, shared = upstream_chain(chain)
    down_shared = internal_asset_id(down, "orders")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repository.share_dataset(session, down_shared)
    reading = dataset(chain)
    reading["tables"][0]["source"]["inputs"] = [
        {"alias": "src", "table_asset_id": chain.source},
        {"alias": "d", "table_asset_id": down_shared},
    ]
    reading = _sql(reading, "select s.id, s.name, s.amount from src s join d on s.id = d.id")
    ship(
        chain.env,
        [
            ("dataset", up, reading, {}),
            downstream(chain, down, shared, "select id, name, amount from src where id > 0"),
        ],
    )
    deployment_id = request(chain.env)
    done = run(chain.env, deployment_id)
    assert done.status == "succeeded", done.error
    assert any("成环" in item["message"] for item in done.log)
    assert set(jobs_of(chain, deployment_id)) == {up, down}, "两个都构建（同时入队）"


def test_只刷新数据的部署_D也读U这次刷新出的那一版(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    write_source(chain, "99.00")
    done = run(chain.env, request(chain.env, kind="refresh"))
    assert done.status == "succeeded", done.error
    assert [r["amount"] for r in live_rows(chain, up)] == [Decimal("99.00")]
    assert [r["amount"] for r in live_rows(chain, down)] == [Decimal("99.00")]


def test_只改了U_D没改_D读U的表也跟着重算_上线后是U的新数据(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    assert [r["name"] for r in live_rows(chain, down)] == ["a"]
    ship(chain.env, [upstream(chain, "select id, upper(name) as name, amount from src")])
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error
    assert [r["name"] for r in live_rows(chain, up)] == ["A"]
    assert [r["name"] for r in live_rows(chain, down)] == ["A"], (
        "D 读 U 的表跟着 U 这次的新数据重算"
    )


def test_数据集互相读但表之间没有环_只刷新数据的部署照常成功(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    down_shared = internal_asset_id(down, "orders")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repository.share_dataset(session, down_shared)
    looped = dataset(chain)
    back = {
        **looped["tables"][0],
        "id": "back",
        "name": "回读",
        "source": {
            "kind": "sql",
            "sql": "select id, name, amount from d",
            "inputs": [{"alias": "d", "table_asset_id": down_shared}],
        },
    }
    looped["tables"] = [looped["tables"][0], back]
    ship(chain.env, [("dataset", up, looped, {})])
    assert run(chain.env, request(chain.env)).status == "succeeded"
    done = run(chain.env, request(chain.env, kind="refresh"))
    assert done.status == "succeeded", done.error
    assert any("成环" in item["message"] for item in done.log), "退回同时构建时写明原因"


def test_等上游期间不提前占着导入数据_放行时才领(chain, monkeypatch) -> None:  # noqa: F811

    from datetime import datetime, timezone

    from db.code_models import CodeRepo
    from db.code_models import FactoryImportSeed as Seed

    up, down, shared = upstream_chain(chain)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == chain.env.sid))
        session.add(
            Seed(
                repo_id=repo.id,
                kind="dataset",
                code=down,
                table_id="orders",
                tenant_id=chain.env.tenant,
                fingerprint="x",
                file=b"",
                import_id="test-wait",
                created_at=datetime.now(timezone.utc),
            )
        )
    real = deploy._seed

    def seeds(session, repo, resource, files):
        if resource.code != down:
            return real(session, repo, resource, files)
        return list(session.scalars(select(Seed).where(Seed.import_id == "test-wait")))

    monkeypatch.setattr(deploy, "_seed", seeds)
    ship(
        chain.env,
        [
            upstream(chain, "select id, upper(name) as name, amount from src"),
            downstream(chain, down, shared, "select id, name, amount from src where id > 0"),
        ],
    )
    deployment_id = request(chain.env)
    row = step(chain, deployment_id)
    for _ in range(5):
        if row.phase == "wait_builds":
            break
        row = step(chain, deployment_id)
    assert row.state["datasets"][down].get("waiting"), "D 在等 U"

    def seed_job() -> str | None:
        with chain.env.factory() as session:
            session.info["tenant_id"] = chain.env.tenant
            return session.scalar(select(Seed.job_id).where(Seed.import_id == "test-wait"))

    assert seed_job() is None, "等着的时候不占着导入数据"
    build_queued(chain)
    row = step(chain, deployment_id)
    assert row.state["datasets"][down]["job"] and seed_job() == row.state["datasets"][down]["job"]
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        session.execute(Seed.__table__.delete().where(Seed.import_id == "test-wait"))


def _through(chain, down: str, shared: str, via: str) -> dict:  # noqa: F811

    reading = dataset(chain, code=down)
    orders = reading["tables"][0]
    if via == "ref":
        mid_source = {"kind": "table_asset", "table_asset_id": shared}
    else:
        mid_source = {
            "kind": "sql",
            "sql": "select id, name, amount from s",
            "inputs": [{"alias": "s", "table_asset_id": shared}],
        }
    mid = {
        "id": "mid",
        "name": "中间",
        "source": mid_source,
        "storage_mode": "query_ref",
        "readiness": "ready",
        "columns": orders["columns"],
    }
    orders["source"]["inputs"] = [{"alias": "src", "table_id": "mid"}]
    reading["tables"] = [mid, orders]
    return reading


@pytest.mark.parametrize("via", ["ref", "sql"])
def test_D经没物化的中间表读U_只改U_D也跟着重算(chain, via) -> None:  # noqa: F811

    from tests.test_model_follow import codes, live, model

    sales, finance = codes(chain.env)
    down = sales + "_r"
    live(chain)
    shared = internal_asset_id(sales, "orders")
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repository.share_dataset(session, shared)
    ship(
        chain.env,
        [
            ("dataset", down, _through(chain, down, shared, via), {}),
            ("model", finance, model(chain, {"orders": sales, "items": down}), {}),
        ],
    )
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error
    assert [r["name"] for r in live_rows(chain, down)] == ["a"]
    ship(chain.env, [upstream(chain, "select id, upper(name) as name, amount from src")])
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error
    assert [r["name"] for r in live_rows(chain, sales)] == ["A"]
    assert [r["name"] for r in live_rows(chain, down)] == ["A"], "D 跟着 U 这次的新数据重算"


def test_成环只退回环上的_同一次部署里无关的U2到D2照样按先后(chain) -> None:  # noqa: F811

    from tests.test_model_follow import codes, model

    up, down, shared = upstream_chain(chain)
    sales, finance = codes(chain.env)
    up2, down2 = sales + "_u2", sales + "_d2"
    shared2 = internal_asset_id(up2, "orders")
    down_shared = internal_asset_id(down, "orders")
    first = dataset(chain, code=up2)
    ship(chain.env, [("dataset", up2, first, {})])
    assert run(chain.env, request(chain.env)).status == "succeeded"
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        repository.share_dataset(session, down_shared)
        repository.share_dataset(session, shared2)
    looped = dataset(chain)
    looped["tables"][0]["source"]["inputs"] = [
        {"alias": "src", "table_asset_id": chain.source},
        {"alias": "d", "table_asset_id": down_shared},
    ]
    looped = _sql(looped, "select s.id, s.name, s.amount from src s join d on s.id = d.id")
    ship(
        chain.env,
        [
            ("dataset", up, looped, {}),
            downstream(chain, down, shared, "select id, name, amount from src where id > 0"),
            upstream_of(chain, up2, "select id, upper(name) as name, amount from src"),
            downstream(chain, down2, shared2, "select id, name, amount from src where id > 0"),
            ("model", finance, model(chain, {"orders": sales, "items": down}), {}),
        ],
    )
    deployment_id = request(chain.env)
    row = step(chain, deployment_id)
    for _ in range(5):
        if row.phase == "wait_builds":
            break
        row = step(chain, deployment_id)
    assert row.phase == "wait_builds", row.error
    items = row.state["datasets"]
    assert items[up]["job"] and items[down]["job"], "环上的两个同时入队"
    assert not items[down2]["job"] and items[down2]["after"] == [up2], "D2 照样等 U2"
    done = run(chain.env, deployment_id)
    assert done.status == "succeeded", done.error
    assert any("成环" in item["message"] for item in done.log)
    assert [r["name"] for r in live_rows(chain, down2)] == ["A"], "D2 按 U2 这次的新数据算"


def test_U这次没重算D读的那张表_D不跟着构建(chain) -> None:  # noqa: F811

    up, down, _shared = upstream_chain(chain)
    before = current_version(chain, down)
    ship(chain.env, [("dataset", up, dataset(chain, tables=("orders", "extra")), {})])
    deployment_id = request(chain.env)
    done = run(chain.env, deployment_id)
    assert done.status == "succeeded", done.error
    assert down not in jobs_of(chain, deployment_id), "D 读的 orders U 只是沿用，D 不构建"
    assert not any("跟着构建" in item["message"] for item in done.log), done.log
    assert current_version(chain, down) == before


def test_跟着构建的D入队前照样查发布权限和来源授权(chain, monkeypatch) -> None:  # noqa: F811

    from modules.governance import collection_execution

    up, down, _shared = upstream_chain(chain)
    checked: list[str] = []
    building = [False]
    real, real_build = collection_execution.authorize_sources, deploy._build

    def spy(session, principal, draft, **kwargs):
        if building[0]:
            checked.append(draft.id)
        return real(session, principal, draft, **kwargs)

    def build(*args, **kwargs):
        building[0] = True
        try:
            return real_build(*args, **kwargs)
        finally:
            building[0] = False

    monkeypatch.setattr(collection_execution, "authorize_sources", spy)
    monkeypatch.setattr(deploy, "_build", build)
    ship(chain.env, [upstream(chain, "select id, upper(name) as name, amount from src")])
    done = run(chain.env, request(chain.env))
    assert done.status == "succeeded", done.error
    assert any(down in c for c in checked), checked


def test_刷新部署复用排着的手动刷新_那一单归这次部署_领得走(chain) -> None:  # noqa: F811

    sales, _ = codes(chain.env)
    live(chain)
    with chain.env.factory.begin() as session:
        session.info["tenant_id"] = chain.env.tenant
        manual = collection_jobs.enqueue_refresh(
            session, collection_id=sales, actor_id="owner", trigger="manual", tables=None
        ).id
    deployment_id = request(chain.env, kind="refresh")
    for _ in range(5):
        row = step(chain, deployment_id)
        if row.state.get("datasets", {}).get(sales, {}).get("job"):
            break
    assert row.state["datasets"][sales]["job"] == manual
    build_queued(chain)
    with chain.env.factory() as session:
        job = session.get(CollectionJob, manual)
        assert job.deployment_id == deployment_id
        assert job.status != "queued"
    assert run(chain.env, deployment_id).status == "succeeded"
