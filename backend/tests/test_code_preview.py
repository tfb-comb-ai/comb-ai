from __future__ import annotations

import uuid

import pytest
from sqlalchemy import delete, text

from contracts.errors import AppError, ForbiddenError
from core.settings import get_settings
from db.models import AppUser, CollectionJob, CubeModelArtifact, SemanticModel
from modules.codebase import deploy
from modules.cube_gateway import execution, registry
from modules.data_platform import collection_jobs
from modules.governance import row_policy
from modules.governance.collection_execution import bind_runtime
from modules.semantic_models import service as models
from tests.test_code_deploy import (
    MODEL,
    FakeCube,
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


class QueryCube(FakeCube):
    def meta(self, _context, detail: bool = False) -> dict:
        meta = super().meta(_context, detail)
        meta["cubes"][0]["dimensions"].append({"name": "revenue.id", "type": "number"})
        return meta

    def load_response(self, _query, _context) -> dict:
        return {
            "data": [{"revenue.n": "1"}],
            "annotation": {"measures": {"revenue.n": {"type": "number"}}, "dimensions": {}},
        }

    def compile_sql(self, _query, _context) -> tuple[str, list]:
        return "SELECT 1 /* preview */", []


@pytest.fixture
def env(deploy_env: Env, monkeypatch) -> Env:  # noqa: F811
    monkeypatch.setattr(models, "CubeClient", QueryCube)
    monkeypatch.setattr(execution, "CubeClient", QueryCube)
    monkeypatch.setattr(execution, "_urls", lambda _service, _session: ["http://cube.invalid"])
    return deploy_env


def test_table_preview_runs_the_change_definition_and_only_the_initiator_reads_it(env: Env) -> None:
    sales, _ = codes(env)
    change = env.change("owner")
    saved = env.call(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": dataset(env), "base": {}},
    )
    assert saved.status_code == 200, saved.text
    path = f"/changes/{change}/preview/datasets/{sales}/tables/orders"

    assert env.call("POST", path, "writer").status_code == 403
    job_id = env.ok("POST", path, admin=True)["job_id"]
    with env.factory.begin() as session:
        job = session.get(CollectionJob, job_id)
        assert job.trigger == "change" and job.definition["id"] == sales
        job.status = "running"
    collection_jobs.execute(
        job_id,
        env.factory,
        data_root=get_settings().data_root,
        reachable_space_ids={env.sid},
        bind_execution=bind_runtime,
    )
    mine = env.client.get(
        f"/api/v1/dataset-collections/jobs/{job_id}", headers=env.auth(admin=True)
    )
    assert mine.status_code == 200, mine.text
    assert mine.json()["status"] == "success", mine.json()["error"]
    assert mine.json()["result"]["columns"]

    rows = env.client.get(
        f"/api/v1/dataset-collections/jobs/{job_id}/rows", headers=env.auth(admin=True)
    )
    assert rows.status_code == 200, rows.text
    assert rows.json()["rows"]
    values = env.client.get(
        f"/api/v1/dataset-collections/jobs/{job_id}/values",
        params={"column": "name"},
        headers=env.auth(admin=True),
    )
    assert values.status_code == 200, values.text
    other = env.client.get(
        f"/api/v1/dataset-collections/jobs/{job_id}", headers=env.auth("maint", admin=True)
    )
    assert other.status_code == 404
    other_rows = env.client.get(
        f"/api/v1/dataset-collections/jobs/{job_id}/rows", headers=env.auth("maint", admin=True)
    )
    assert other_rows.status_code == 404


def test_model_preview_compiles_the_change_and_queries_through_its_own_artifact(env: Env) -> None:
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    change = env.change("owner")
    current = env.ok("GET", f"/changes/{change}/resources/model/{finance}")
    widened = model(env) | {
        "native": MODEL["native"]
        | {
            "views": [
                {
                    "name": "revenue",
                    "cubes": [{"join_path": "orders", "includes": ["n", "name", "id"]}],
                }
            ]
        }
    }
    env.ok(
        "PUT",
        f"/changes/{change}/resources/model/{finance}",
        json={"definition": widened, "base": current["files"]},
    )
    preview = env.ok("POST", f"/changes/{change}/preview/models/{finance}", "reader")
    assert preview["views"] == ["revenue"]
    with env.factory() as session:
        stored = session.get(CubeModelArtifact, preview["artifact_id"])
        assert stored.definition["preview"] == {"space_id": env.sid, "change_id": change}

        assert stored.definition["snapshots"]["orders"]["version"]
    query = {
        "artifact_id": preview["artifact_id"],
        "model_id": finance,
        "view": "revenue",
        "query": {"measures": ["revenue.n"]},
    }
    result = env.ok("POST", f"/changes/{change}/preview/query", "reader", json=query)
    assert result["data"] == [{"revenue.n": "1"}] and result["release_id"].startswith("preview-")
    assert (
        env.call("POST", f"/changes/{change}/preview/query", "outsider", json=query).status_code
        == 403
    )


def _unmarked(env: Env, model_id: str) -> str:

    artifact = registry.Artifact(
        id=uuid.uuid4().hex * 2,
        semantic_revision="r",
        source_id="s",
        version_id="v",
        definition={"semantic_model": model_id, "snapshots": {}},
        model={"cubes": [], "views": [{"name": "revenue"}]},
        model_key=uuid.uuid4().hex * 2,
    )
    with env.factory.begin() as session:
        registry.persist(session, artifact)
    return artifact.id


def test_unmarked_artifact_only_queries_a_model_of_this_space(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    change = env.change("owner")
    url = f"/changes/{change}/preview/query"
    query = {"model_id": finance, "view": "revenue", "query": {"measures": ["revenue.n"]}}
    with env.factory() as session:
        live = session.get(SemanticModel, finance).published_artifact_id
    ok = env.call("POST", url, "reader", json=query | {"artifact_id": live})
    assert ok.status_code == 200, ok.text

    made = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "别的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert made.status_code == 201, made.text
    other, foreign = made.json()["id"], f"other_{finance}"
    try:
        with env.factory.begin() as session:
            session.add(
                SemanticModel(
                    id=foreign, tenant_id=env.tenant, space_id=other, draft={}, revision=1
                )
            )
        refused = env.call(
            "POST",
            url,
            "reader",
            json=query | {"model_id": foreign, "artifact_id": _unmarked(env, foreign)},
        )
        assert refused.status_code == 404 and "预览产物不存在" in refused.text, refused.text
    finally:
        with env.factory.begin() as session:
            session.execute(delete(SemanticModel).where(SemanticModel.id == foreign))
            session.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": other})


def test_first_deploy_failure_leaves_an_unmarked_artifact_that_still_previews(env: Env) -> None:

    change = env.change("owner")
    ghost = f"first_{uuid.uuid4().hex[:8]}"
    r = env.call(
        "POST",
        f"/changes/{change}/preview/query",
        "reader",
        json={
            "artifact_id": _unmarked(env, ghost),
            "model_id": ghost,
            "view": "revenue",
            "query": {"measures": ["revenue.n"]},
        },
    )
    assert r.status_code == 200, r.text


def test_a_later_draft_compiling_the_same_model_can_query_it(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    widened = model(env) | {
        "native": MODEL["native"]
        | {"views": [{"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["n"]}]}]}
    }
    artifacts = []
    for _ in range(2):
        change = env.change("owner")
        current = env.ok("GET", f"/changes/{change}/resources/model/{finance}")
        env.ok(
            "PUT",
            f"/changes/{change}/resources/model/{finance}",
            json={"definition": widened, "base": current["files"]},
        )
        preview = env.ok("POST", f"/changes/{change}/preview/models/{finance}", "reader")
        artifacts.append(preview["artifact_id"])
        query = {
            "artifact_id": preview["artifact_id"],
            "model_id": finance,
            "view": "revenue",
            "query": {"measures": ["revenue.n"]},
        }
        env.ok("POST", f"/changes/{change}/preview/sql", "reader", json=query)
    assert artifacts[0] == artifacts[1]


def test_model_preview_compiles_sql_without_running(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    change = env.change("owner")
    current = env.ok("GET", f"/changes/{change}/resources/model/{finance}")
    widened = model(env) | {
        "native": MODEL["native"]
        | {"views": [{"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["n"]}]}]}
    }
    env.ok(
        "PUT",
        f"/changes/{change}/resources/model/{finance}",
        json={"definition": widened, "base": current["files"]},
    )
    preview = env.ok("POST", f"/changes/{change}/preview/models/{finance}", "reader")
    query = {
        "artifact_id": preview["artifact_id"],
        "model_id": finance,
        "view": "revenue",
        "query": {"measures": ["revenue.n"]},
    }
    compiled = env.ok("POST", f"/changes/{change}/preview/sql", "reader", json=query)
    assert compiled == {"sql": "SELECT 1 /* preview */", "params": []}
    assert (
        env.call("POST", f"/changes/{change}/preview/sql", "outsider", json=query).status_code
        == 403
    )


def _user(env: Env, role: str | None) -> str:
    uid = f"u{uuid.uuid4().hex[:12]}"
    env.client.get("/api/v1/spaces", headers=env.auth(uid))
    if role is not None:
        roles = env.client.get(f"/api/v1/spaces/{env.sid}/roles", headers=env.auth()).json()
        role_id = next(r["id"] for r in roles if role in r["actions"])
        invited = env.client.put(
            f"/api/v1/spaces/{env.sid}/members/{uid}",
            headers=env.auth(),
            json={"actions": [], "role_ids": [role_id]},
        )
        assert invited.status_code == 200, invited.text
    with env.factory.begin() as session:
        session.add(AppUser(id=uid, tenant_id=env.tenant, code=uid, role="viewer"))
    return uid


def _artifact(env: Env, model_id: str) -> dict[str, str]:
    artifact = registry.Artifact(
        id=uuid.uuid4().hex * 2,
        semantic_revision="r",
        source_id="s",
        version_id="v",
        definition={
            "semantic_model": model_id,
            "preview": {"space_id": env.sid, "change_id": "c"},
            "snapshots": {},
        },
        model={"cubes": [], "views": []},
        model_key=uuid.uuid4().hex * 2,
    )
    with env.factory.begin() as session:
        registry.persist(session, artifact)
    return {"artifact_id": artifact.id, "model_key": str(artifact.model_key)}


def test_row_filter_only_relaxes_for_models_that_were_never_deployed(env: Env) -> None:
    sales, finance = codes(env)
    reader, stranger = _user(env, "code.view"), _user(env, None)
    try:
        undeployed = _artifact(env, f"ghost_{finance}")
        with env.factory() as session:
            decision = row_policy.decide(
                session, tenant=env.tenant, actor=reader, actor_type="user", **undeployed
            )
            assert decision.none
            with pytest.raises(ForbiddenError):
                row_policy.decide(
                    session,
                    tenant=env.tenant,
                    actor=stranger,
                    actor_type="user",
                    **undeployed,
                )

        ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
        assert run(env, request(env)).status == "succeeded"
        spoofed = _artifact(env, finance)
        from modules.governance import cube_context

        calls: list[str] = []
        original_model, original_preview = (
            cube_context.authorize_internal_model,
            cube_context.authorize_internal_preview,
        )
        cube_context.authorize_internal_model = lambda *a, **k: calls.append("model")  # type: ignore[assignment]
        cube_context.authorize_internal_preview = lambda *a, **k: calls.append("preview")  # type: ignore[assignment]
        try:
            with env.factory() as session:
                for key in (spoofed, undeployed):
                    row_policy.decide(
                        session, tenant=env.tenant, actor=reader, actor_type="user", **key
                    )
        finally:
            cube_context.authorize_internal_model = original_model  # type: ignore[assignment]
            cube_context.authorize_internal_preview = original_preview  # type: ignore[assignment]
        assert calls == ["model", "preview"]
    finally:
        with env.factory.begin() as session:
            for uid in (reader, stranger):
                session.delete(session.get(AppUser, uid))


def test_deploy_module_is_untouched_by_previews(env: Env) -> None:

    sales, _ = codes(env)
    change = env.change("owner")
    env.ok(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": dataset(env), "base": {}},
    )
    job = env.ok("POST", f"/changes/{change}/preview/datasets/{sales}/tables/orders", admin=True)
    assert env.ok("GET", "/environments")[0]["deployed_commit"] is None
    assert deploy.PRODUCTION == "production"

    with env.factory.begin() as session:
        session.delete(session.get(CollectionJob, job["job_id"]))


def test_preview_filters_are_pushed_into_the_query_sent_to_the_connection(monkeypatch) -> None:

    from types import SimpleNamespace

    from contracts.common import ColumnCondition
    from contracts.connection import ConnectionSpec
    from contracts.dataset_collection import DatasetCollectionDraft, PreviewFilters
    from modules.codebase import preview as code_preview
    from modules.data_platform import repository

    monkeypatch.setattr(repository, "get_connection", lambda *_a: SimpleNamespace())
    monkeypatch.setattr(
        repository,
        "connection_spec",
        lambda *_a: ConnectionSpec(id="dw", name="dw", kind="hive", dsn="impala://h:10000/dw"),
    )
    direct = {
        "kind": "sql",
        "sql": "SELECT region, amount FROM dw.fact",
        "query_context": {"connection_id": "dw", "schema_name": ""},
    }
    draft = DatasetCollectionDraft.model_validate(
        {
            "id": "sales",
            "name": "销售",
            "tables": [
                {"id": "fact", "name": "事实", "source": direct},
                {"id": "other", "name": "别的", "source": {"kind": "sql", "sql": "select 1 as x"}},
            ],
        }
    )
    body = PreviewFilters(
        filters=[ColumnCondition(column="amount", operator="gt", values=["10"])],
        types={"amount": "decimal"},
    )
    out = code_preview.filtered_draft(None, draft, "fact", body)  # type: ignore[arg-type]
    assert out.tables[0].source.sql == (
        "SELECT * FROM (\nSELECT region, amount FROM dw.fact\n) shuzi_filter WHERE amount > 10"
    )
    assert out.tables[1] == draft.tables[1]

    with pytest.raises(AppError, match="直接查连接"):
        code_preview.filtered_draft(None, draft, "other", body)  # type: ignore[arg-type]


def test_preview_with_filters_on_a_platform_table_is_refused(env: Env) -> None:
    sales, _ = codes(env)
    change = env.change("owner")
    env.ok(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": dataset(env), "base": {}},
    )
    body = {"filters": [{"column": "id", "operator": "eq", "values": ["1"]}], "types": {}}
    r = env.call(
        "POST",
        f"/changes/{change}/preview/datasets/{sales}/tables/orders",
        json=body,
        admin=True,
    )
    assert r.status_code == 400 and "直接查连接" in r.text


def test_value_list_comes_from_the_source_with_the_other_filters(monkeypatch) -> None:

    from datetime import datetime
    from decimal import Decimal
    from types import SimpleNamespace

    from contracts.common import ColumnCondition
    from contracts.connection import ConnectionSpec
    from contracts.dataset_collection import DatasetCollectionDraft, PreviewValues
    from modules.codebase import preview as code_preview
    from modules.data_platform import external_sql, repository

    monkeypatch.setattr(repository, "get_connection", lambda *_a: SimpleNamespace())
    monkeypatch.setattr(
        repository,
        "connection_spec",
        lambda *_a: ConnectionSpec(
            id="dw", name="dw", kind="postgresql", dsn="postgresql+psycopg://h/db"
        ),
    )
    sent = []

    def column_values(_session, connection_id, sql, *, limit):
        sent.append((connection_id, sql, limit))
        return [Decimal("12.500000"), datetime(2026, 1, 2, 3, 4, 5), True]

    monkeypatch.setattr(external_sql, "column_values", column_values)
    draft = DatasetCollectionDraft.model_validate(
        {
            "id": "sales",
            "name": "销售",
            "tables": [
                {
                    "id": "fact",
                    "name": "事实",
                    "source": {
                        "kind": "sql",
                        "sql": "SELECT region, amount FROM fact",
                        "query_context": {"connection_id": "dw", "schema_name": ""},
                    },
                }
            ],
        }
    )
    body = PreviewValues(
        column="region",
        limit=2,
        filters=[
            ColumnCondition(column="region", operator="in", values=["华东"]),
            ColumnCondition(column="amount", operator="gt", values=["10"]),
        ],
        types={"amount": "decimal"},
    )
    out = code_preview.source_values(None, draft, "fact", body)  # type: ignore[arg-type]
    [(connection_id, sql, limit)] = sent
    assert connection_id == "dw" and limit == 3
    assert sql.startswith("SELECT DISTINCT region FROM (\nSELECT region, amount FROM fact\n)")
    assert "amount > 10" in sql and "华东" not in sql
    assert out.values == ["12.500000", "2026-01-02 03:04:05"]
    assert out.truncated is True and out.distinct is None


def test_mssql_filtered_draft_and_source_values_handle_with_and_order_by(monkeypatch) -> None:

    from types import SimpleNamespace

    from contracts.common import ColumnCondition
    from contracts.connection import ConnectionSpec
    from contracts.dataset_collection import DatasetCollectionDraft, PreviewFilters, PreviewValues
    from core.sql_gate import assert_single_select
    from modules.codebase import preview as code_preview
    from modules.data_platform import external_sql, repository

    monkeypatch.setattr(repository, "get_connection", lambda *_a: SimpleNamespace())
    monkeypatch.setattr(
        repository,
        "connection_spec",
        lambda *_a: ConnectionSpec(
            id="ms", name="ms", kind="sqlserver", dsn="mssql+pymssql://u:p@h:1433/erp"
        ),
    )
    sent: list[str] = []

    def column_values(_session, _connection_id, sql, *, limit):
        sent.append(sql)
        return ["华东"]

    monkeypatch.setattr(external_sql, "column_values", column_values)

    def make_draft(sql: str) -> DatasetCollectionDraft:
        return DatasetCollectionDraft.model_validate(
            {
                "id": "sales",
                "name": "销售",
                "tables": [
                    {
                        "id": "fact",
                        "name": "事实",
                        "source": {
                            "kind": "sql",
                            "sql": sql,
                            "query_context": {"connection_id": "ms", "schema_name": "dbo"},
                        },
                    }
                ],
            }
        )

    cte_sql = (
        "WITH t AS (SELECT region, amount FROM dbo.orders) "
        "SELECT region, amount FROM t ORDER BY amount DESC"
    )
    filtered = code_preview.filtered_draft(
        None,  # type: ignore[arg-type]
        make_draft(cte_sql),
        "fact",
        PreviewFilters(
            filters=[ColumnCondition(column="region", operator="in", values=["华东"])],
            types={},
        ),
    )
    assert filtered.tables[0].source.sql == (
        "WITH t AS (SELECT region, amount FROM dbo.orders)\n"
        "SELECT * FROM (\n"
        "SELECT region, amount FROM t\n"
        ") shuzi_filter WHERE region IN (N'华东')"
    )
    assert_single_select(filtered.tables[0].source.sql, "sqlserver")

    order_sql = "SELECT region, amount FROM dbo.orders ORDER BY amount DESC"
    out = code_preview.source_values(
        None,  # type: ignore[arg-type]
        make_draft(order_sql),
        "fact",
        PreviewValues(column="region", filters=[], types={}),
    )
    assert out.values == ["华东"]
    assert sent[-1] == (
        "SELECT DISTINCT region FROM (\n"
        "SELECT region, amount FROM dbo.orders\n"
        ") shuzi_filter WHERE region IS NOT NULL ORDER BY region"
    )
    assert_single_select(sent[-1], "sqlserver")


def test_value_list_from_the_source_on_a_platform_table_is_refused(env: Env) -> None:
    sales, _ = codes(env)
    change = env.change("owner")
    env.ok(
        "PUT",
        f"/changes/{change}/resources/dataset/{sales}",
        json={"definition": dataset(env), "base": {}},
    )
    r = env.call(
        "POST",
        f"/changes/{change}/preview/datasets/{sales}/tables/orders/values",
        json={"column": "id", "filters": [], "types": {}},
        admin=True,
    )
    assert r.status_code == 400 and "直接查连接" in r.text


def test_value_list_query_runs_on_a_real_source(tmp_path, monkeypatch) -> None:

    import duckdb

    from contracts.common import ColumnCondition
    from contracts.connection import ConnectionSpec
    from core.settings import get_settings
    from modules.data_platform import connection as connections
    from modules.data_platform import external_sql

    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    get_settings.cache_clear()
    path = tmp_path / "dw.duckdb"
    with duckdb.connect(str(path)) as db:
        db.execute("CREATE TABLE fact(region VARCHAR, amount DECIMAL(18, 2))")
        db.execute(
            "INSERT INTO fact VALUES ('East', 5), ('east-2', 20), ('West', 30), (NULL, 40),"
            " ('East', 50), ('North', 60)"
        )
    spec = ConnectionSpec(id="dw", name="dw", kind="duckdb", dsn="duckdb:///dw.duckdb")
    monkeypatch.setattr(
        external_sql, "_prepare", lambda _session, sources: [(sources[0], spec, spec.dsn)]
    )
    sql = connections.distinct_sql(
        spec,
        "SELECT region, amount FROM fact",
        "region",
        "EAST",
        [ColumnCondition(column="amount", operator="gt", values=["10"])],
        {"amount": "decimal"},
    )
    assert external_sql.column_values(None, "dw", sql, limit=10) == ["East", "east-2"]  # type: ignore[arg-type]
    everything = connections.distinct_sql(spec, "SELECT * FROM fact", "region", "", [], {})
    assert external_sql.column_values(None, "dw", everything, limit=2) == ["East", "North"]  # type: ignore[arg-type]
    get_settings.cache_clear()


def test_model_preview_can_compile_my_stash_without_a_draft(env: Env) -> None:  # noqa: F811

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    live = env.ok("POST", f"/changes/stash/preview/models/{finance}")
    widened = model(env) | {
        "native": MODEL["native"]
        | {
            "views": [
                {
                    "name": "revenue",
                    "cubes": [{"join_path": "orders", "includes": ["n", "name", "id"]}],
                }
            ]
        }
    }
    env.ok("PUT", f"/stash/model/{finance}", json={"definition": widened})
    preview = env.ok("POST", f"/changes/stash/preview/models/{finance}")
    assert preview["artifact_id"] != live["artifact_id"], "编译的是暂存里的定义"
    with env.factory() as session:
        stored = session.get(CubeModelArtifact, preview["artifact_id"])
        includes = stored.model["views"][0]["cubes"][0]["includes"]
        assert "id" in str(includes), includes
        assert stored.definition["preview"] == {"space_id": env.sid, "change_id": "stash"}
    query = {
        "artifact_id": preview["artifact_id"],
        "model_id": finance,
        "view": "revenue",
        "query": {"measures": ["revenue.n"]},
    }
    result = env.ok("POST", "/changes/stash/preview/query", json=query)
    assert result["data"] == [{"revenue.n": "1"}]
    env.ok("POST", "/changes/stash/preview/sql", json=query)
    assert env.ok("GET", "/draft") is None, "预览暂存不建草稿"
    assert env.call("POST", f"/changes/stash/preview/models/{finance}", "reader").status_code == 403


def test_dataset_preview_runs_my_stash_without_a_draft(env: Env) -> None:  # noqa: F811

    sales, _finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {})])
    assert run(env, request(env)).status == "succeeded"
    path = f"/changes/stash/preview/datasets/{sales}/tables/orders"

    def preview_rows() -> list:
        job_id = env.ok("POST", path)["job_id"]
        with env.factory.begin() as session:
            session.get(CollectionJob, job_id).status = "running"
        collection_jobs.execute(
            job_id,
            env.factory,
            data_root=get_settings().data_root,
            reachable_space_ids={env.sid},
            bind_execution=bind_runtime,
        )
        rows = env.client.get(f"/api/v1/dataset-collections/jobs/{job_id}/rows", headers=env.auth())
        assert rows.status_code == 200, rows.text
        return rows.json()["rows"]

    assert preview_rows() == [{"id": 1, "name": "a"}], "没有暂存：预览线上的定义"
    env.ok(
        "PUT",
        f"/stash/dataset/{sales}",
        json={"definition": dataset(env, "select 7 as id, 'z' as name")},
    )
    assert preview_rows() == [{"id": 7, "name": "z"}], "有暂存：预览暂存里的定义"
    assert env.ok("GET", "/draft") is None, "预览暂存不建草稿"
    assert env.call("POST", path, "writer").status_code == 403


def test_table_trial_view_exposes_only_that_tables_public_members(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    change = env.change("owner")
    path = f"/changes/{change}/preview/models/{finance}"
    assert env.call("POST", f"{path}?trial=orders", "reader").status_code == 403
    assert env.call("POST", f"{path}?trial=nope", "owner").status_code == 404
    trial = env.ok("POST", f"{path}?trial=orders", "owner")

    with env.factory() as session:
        views = {
            v["name"]: v
            for v in session.get(CubeModelArtifact, trial["artifact_id"]).model["views"]
        }
    assert views["trial__orders"]["cubes"][0]["join_path"] == "orders"
    assert "n" in views["trial__orders"]["cubes"][0]["includes"]
    plain = env.ok("POST", path, "owner")
    assert plain["artifact_id"] != trial["artifact_id"]
    with env.factory() as session:
        stored = session.get(CubeModelArtifact, plain["artifact_id"])
        assert all(v["name"] != "trial__orders" for v in stored.model["views"])


def test_trial_view_includes_hidden_members_without_touching_the_definition() -> None:

    from modules.codebase.preview import _with_trial_view

    native = {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [{"name": "id", "sql": "id", "type": "string", "public": False}],
                "measures": [
                    {"name": "rows", "type": "count", "public": False},
                    {"name": "n", "type": "number", "sql": "{rows}"},
                ],
            },
            {"name": "other", "measures": [{"name": "x", "type": "count", "public": False}]},
        ],
        "views": [],
    }
    out = _with_trial_view(native, "orders")
    view = out["views"][-1]
    assert view["name"] == "trial__orders"
    assert view["cubes"] == [{"join_path": "orders", "includes": ["id", "rows", "n"]}]
    orders, other = out["cubes"]
    assert all("public" not in m for key in ("dimensions", "measures") for m in orders[key])
    assert other["measures"][0]["public"] is False, "别的表不动"
    assert native["cubes"][0]["measures"][0]["public"] is False and native["views"] == []


def test_stash_preview_query_reads_my_stash_preview_build(env: Env, monkeypatch) -> None:

    sent: list[dict] = []

    class Recording(QueryCube):
        def load_response(self, query, context) -> dict:
            sent.append(context)
            return super().load_response(query, context)

    monkeypatch.setattr(models, "CubeClient", Recording)
    monkeypatch.setattr(execution, "CubeClient", Recording)
    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    two_rows = dataset(env, "select 1 as id, 'a' as name union all select 2, 'b'")
    env.ok("PUT", f"/stash/dataset/{sales}", json={"definition": two_rows})
    build = env.ok("POST", f"/changes/stash/preview/datasets/{sales}/build")["deployment_id"]
    assert run(env, build).status == "succeeded"
    view = {"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["n"]}]}
    env.ok(
        "PUT",
        f"/stash/model/{finance}",
        json={"definition": model(env) | {"native": MODEL["native"] | {"views": [view]}}},
    )
    preview = env.ok("POST", f"/changes/stash/preview/models/{finance}")
    query = {
        "artifact_id": preview["artifact_id"],
        "model_id": finance,
        "view": "revenue",
        "query": {"measures": ["revenue.n"]},
    }
    response = env.call("POST", "/changes/stash/preview/query", json=query)
    assert response.status_code == 200, response.text
    assert [c["artifact"] for c in sent] == [preview["artifact_id"]]


def test_stash_preview_ignores_a_build_whose_dataset_left_my_stash(env: Env) -> None:

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"

    def pinned() -> str:
        preview = env.ok("POST", f"/changes/stash/preview/models/{finance}")
        with env.factory() as session:
            stored = session.get(CubeModelArtifact, preview["artifact_id"])
            return stored.definition["snapshots"]["orders"]["version"]

    live = pinned()
    two_rows = dataset(env, "select 1 as id, 'a' as name union all select 2, 'b'")
    env.ok("PUT", f"/stash/dataset/{sales}", json={"definition": two_rows})
    build = env.ok("POST", f"/changes/stash/preview/datasets/{sales}/build")["deployment_id"]
    assert run(env, build).status == "succeeded"
    assert pinned() != live, "暂存里还有这个数据集：用预览构建"
    env.ok("PUT", f"/stash/model/{finance}", json={"definition": model(env)})
    assert env.call("DELETE", f"/stash/dataset/{sales}").status_code == 204
    assert pinned() == live, "数据集不在暂存里了：钉回线上"
