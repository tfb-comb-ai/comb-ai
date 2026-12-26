from __future__ import annotations

import uuid

import pytest
from sqlalchemy import create_engine, delete, text

from core.settings import get_settings
from db.models import DatasetCollection, SemanticModel, TableAsset, Workflow, WorkflowVersion
from db.recycle_models import RecycleEntry
from db.report_models import LibraryEntry
from modules.codebase import deploy, instances
from modules.codebase.codecs import Resource, report_id
from modules.data_platform.materialize import internal_asset_id
from tests.test_code_deploy import (  # noqa: F401  pytest
    _flow,
    default_env,
    env,
    run,
    ship,
)
from tests.test_code_repository import Env, _env, purge_projections
from tests.test_code_tenant_instances import _definitions

pytestmark = pytest.mark.integration

TABLE = {
    "name": "原始订单",
    "primary_key": ["id"],
    "columns": [{"column": "id", "type": "string", "nullable": False}],
}
SCRIPT = {"name": "清洗", "code": "def handle(rows):\n    return rows\n"}


def _purge(conn, space_ids: list[str]) -> None:
    for sid in space_ids:
        purge_projections(conn, sid)
        flows = [
            r
            for (r,) in conn.execute(
                text("SELECT id FROM workflow WHERE space_id = :s"), {"s": sid}
            )
        ]
        tables = [
            r
            for (r,) in conn.execute(
                text("SELECT id FROM table_asset WHERE space_id = :s AND owner_dataset_id IS NULL"),
                {"s": sid},
            )
        ]
        conn.execute(
            delete(WorkflowVersion.__table__).where(WorkflowVersion.workflow_id.in_(flows))
        )
        conn.execute(delete(Workflow.__table__).where(Workflow.id.in_(flows)))
        conn.execute(
            delete(RecycleEntry.__table__).where(RecycleEntry.resource_id.in_(flows + tables))
        )
        conn.execute(text("DELETE FROM data_version WHERE source_id = ANY(:ids)"), {"ids": tables})
        conn.execute(delete(TableAsset.__table__).where(TableAsset.id.in_(tables)))


@pytest.fixture
def second(env: Env, monkeypatch, tmp_path):  # noqa: F811

    gen = _env(monkeypatch, tmp_path, "default")
    other = next(gen)
    other.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    yield other
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        _purge(conn, [env.sid, other.sid])
    engine.dispose()


def _deploy_everything(target: Env, sales: str, finance: str, raw: str, flow: str) -> None:
    production = target.ok("GET", "/environments")[0]
    target.ok(
        "PUT",
        "/environments/production",
        json={
            "auto_deploy": False,
            "row_policies": {finance: {"unrestricted": True}},
            "expected_revision": production["revision"],
        },
    )
    ship(
        target,
        [
            *_definitions(sales, finance),
            ("table", raw, TABLE, {}),
            ("script", "clean", SCRIPT, {}),
            ("workflow", flow, _flow(target), {}),
        ],
    )
    deployment = target.ok("POST", "/environments/production/deployments", admin=True, json={})
    done = run(target, deployment["id"])
    assert done.status == "succeeded", done.error


def test_two_spaces_in_one_tenant_deploy_the_same_codes(env: Env, second: Env) -> None:  # noqa: F811
    tag = uuid.uuid4().hex[:8]
    sales, finance, raw, flow = f"sales_s{tag}", f"finance_s{tag}", f"raw_s{tag}", f"flow_s{tag}"
    _deploy_everything(env, sales, finance, raw, flow)
    _deploy_everything(second, sales, finance, raw, flow)

    def own(sid: str, code: str) -> str:
        return instances.space_instance_id("default", "production", sid, code)

    first_ids = {"dataset": sales, "model": finance, "table": raw, "workflow": flow}
    second_ids = {k: own(second.sid, v) for k, v in first_ids.items()}
    for target, ids in ((env, first_ids), (second, second_ids)):
        with target.factory() as session:
            session.info["tenant_id"] = target.tenant
            collection = session.get(DatasetCollection, ids["dataset"])
            assert collection is not None and collection.space_id == target.sid
            model = session.get(SemanticModel, ids["model"])
            assert model is not None and model.space_id == target.sid and model.published_release_id

            assert model.draft["bindings"]["orders"]["collection_id"] == ids["dataset"]
            assert session.get(TableAsset, internal_asset_id(ids["dataset"], "orders")) is not None
            table = session.get(TableAsset, ids["table"])
            assert table is not None and table.space_id == target.sid
            workflow = session.get(Workflow, ids["workflow"])
            assert workflow is not None and workflow.space_id == target.sid

            report = session.get(LibraryEntry, report_id(target.sid, "chart", "monthly"))
            assert report.document["binding"]["model"]["id"] == ids["model"]
            assert report.document["config"]["tableName"] == f"{ids['model']}__revenue"

    for target in (env, second):
        again = target.ok("POST", "/environments/production/deployments", admin=True, json={})
        assert run(target, again["id"]).status == "succeeded"
    with second.factory() as session:
        session.info["tenant_id"] = second.tenant
        assert (
            instances.resolve(session, "model", "default", "production", second.sid, finance)
            == second_ids["model"]
        )
        assert (
            instances.resolve(session, "model", "default", "production", env.sid, finance)
            == finance
        )


def test_resolve_prefers_shared_id_until_another_space_holds_it(env: Env) -> None:  # noqa: F811

    code = f"orders_r{uuid.uuid4().hex[:8]}"
    a, b = env.sid, str(uuid.uuid4())
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, 'default', '别的空间', 'team', 'someone')"
            ),
            {"id": b},
        )
    try:
        with env.factory.begin() as session:
            assert instances.resolve(session, "table", "default", "production", b, code) == code
            session.execute(
                TableAsset.__table__.insert().values(
                    id=code,
                    tenant_id="default",
                    space_id=a,
                    name="甲",
                    table_name=code,
                    primary_key=[],
                    columns=TABLE["columns"],
                    retention={},
                    enabled=True,
                )
            )

            assert instances.resolve(session, "table", "default", "production", a, code) == code
            mine = instances.space_instance_id("default", "production", b, code)
            assert instances.resolve(session, "table", "default", "production", b, code) == mine
            session.execute(
                TableAsset.__table__.insert().values(
                    id=mine,
                    tenant_id="default",
                    space_id=b,
                    name="乙",
                    table_name=code,
                    primary_key=[],
                    columns=TABLE["columns"],
                    retention={},
                    enabled=True,
                )
            )
            session.execute(delete(TableAsset.__table__).where(TableAsset.id == code))

            assert instances.resolve(session, "table", "default", "production", b, code) == mine
            session.execute(delete(TableAsset.__table__).where(TableAsset.id == mine))
    finally:
        with env.factory.begin() as session:
            session.execute(text("DELETE FROM workspace WHERE id = :id"), {"id": b})


def test_concurrent_first_deploy_collision_asks_to_redeploy(env: Env) -> None:  # noqa: F811

    code = f"orders_c{uuid.uuid4().hex[:8]}"
    other = str(uuid.uuid4())
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, 'default', '别的空间', 'team', 'someone')"
            ),
            {"id": other},
        )
        session.execute(
            TableAsset.__table__.insert().values(
                id=code,
                tenant_id="default",
                space_id=other,
                name="别人",
                table_name=code,
                primary_key=[],
                columns=TABLE["columns"],
                retention={},
                enabled=True,
            )
        )
    try:
        with (
            env.factory() as session,
            pytest.raises(deploy.DeploymentFailedError, match="请重新部署"),
        ):
            deploy._require_own_code(
                session,
                Resource(kind="table", code=code, directory=code),
                code,
                "default",
                env.sid,
            )
    finally:
        with env.factory.begin() as session:
            session.execute(delete(TableAsset.__table__).where(TableAsset.id == code))
            session.execute(text("DELETE FROM workspace WHERE id = :id"), {"id": other})


def test_truly_concurrent_switch_waits_then_fails_friendly(env: Env) -> None:  # noqa: F811

    import threading

    code = f"orders_r{uuid.uuid4().hex[:8]}"
    other = str(uuid.uuid4())
    resource = Resource(kind="table", code=code, directory=code)
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO workspace (id, tenant_id, name, kind, owner_id) "
                "VALUES (:id, 'default', '别的空间', 'team', 'someone')"
            ),
            {"id": other},
        )
    outcome: list[BaseException | None] = []
    first = env.factory()
    try:
        deploy._require_own_code(first, resource, code, "default", other, lock=True)
        first.execute(
            TableAsset.__table__.insert().values(
                id=code,
                tenant_id="default",
                space_id=other,
                name="先到",
                table_name=code,
                primary_key=[],
                columns=TABLE["columns"],
                retention={},
                enabled=True,
            )
        )

        def later() -> None:
            with env.factory() as session:
                try:
                    deploy._require_own_code(session, resource, code, "default", env.sid, lock=True)
                    outcome.append(None)
                except BaseException as error:  # noqa: BLE001
                    outcome.append(error)

        worker = threading.Thread(target=later)
        worker.start()
        worker.join(1.0)
        assert worker.is_alive(), "后到的应当等先到的提交"
        first.commit()
        worker.join(10)
        assert len(outcome) == 1
        assert isinstance(outcome[0], deploy.DeploymentFailedError), outcome
        assert "请重新部署" in str(outcome[0])
    finally:
        first.close()
        with env.factory.begin() as session:
            session.execute(delete(TableAsset.__table__).where(TableAsset.id == code))
            session.execute(text("DELETE FROM workspace WHERE id = :id"), {"id": other})


def _connection(session, cid: str, code: str, space_id: str) -> None:
    from db.models import DataConnection

    session.execute(
        DataConnection.__table__.insert().values(
            id=cid,
            tenant_id="default",
            code=code,
            name=code,
            kind="postgresql",
            dsn="postgresql+psycopg://u:p@127.0.0.1:5432/db",
            default_schema="public",
            space_id=space_id,
        )
    )


def test_workflow_files_name_the_connection_code_and_copy_to_another_space(
    env: Env,  # noqa: F811
    second: Env,
) -> None:

    tag = uuid.uuid4().hex[:8]
    code, flow = f"pg_{tag}", f"flow_w{tag}"
    theirs = f"{code}__{tag}"
    with env.factory.begin() as session:
        _connection(session, code, code, env.sid)
        _connection(session, theirs, code, second.sid)
    definition = {
        "name": "取数",
        "spec": {
            "nodes": [
                {"id": "s", "kind": "start", "label": "开始"},
                {
                    "id": "q",
                    "kind": "database",
                    "label": "查",
                    "config": {"connection_id": code, "sql": "SELECT 1"},
                },
                {"id": "e", "kind": "end", "label": "结束"},
            ],
            "edges": [{"source": "s", "target": "q"}, {"source": "q", "target": "e"}],
        },
    }
    for target in (env, second):
        production = target.ok("GET", "/environments")[0]
        target.ok(
            "PUT",
            "/environments/production",
            json={"auto_deploy": False, "expected_revision": production["revision"]},
        )
    try:
        ship(env, [("workflow", flow, definition, {})])
        files = {
            name: env.ok("GET", "/file", params={"path": f"{flow}/{name}"})["content"]
            for name in env.ok("GET", f"/resources/workflow/{flow}")["files"]
        }
        assert f"connection_id: {code}\n" in files["workflow.yaml"]
        change = second.change("owner")
        for name, content in files.items():
            second.write(change, f"{flow}/{name}", content, "owner")
        second.ok("POST", f"/changes/{change}/commit", "owner", json={})
        second.ok("POST", f"/changes/{change}/merge", "owner")
        decoded = second.ok("GET", f"/resources/workflow/{flow}")["definition"]
        [node] = [n for n in decoded["spec"]["nodes"] if n["kind"] == "database"]
        assert node["config"]["connection_id"] == theirs
        for target, expected in ((env, code), (second, theirs)):
            deployment = target.ok(
                "POST", "/environments/production/deployments", admin=True, json={}
            )
            done = run(target, deployment["id"])
            assert done.status == "succeeded", done.error
            with target.factory() as session:
                session.info["tenant_id"] = target.tenant
                wid = instances.resolve(
                    session, "workflow", "default", "production", target.sid, flow
                )
                graph = session.scalar(
                    text(
                        "SELECT graph FROM workflow_version WHERE workflow_id = :w "
                        "ORDER BY version DESC LIMIT 1"
                    ),
                    {"w": wid},
                )
            [node] = [n for n in graph["nodes"] if n["kind"] == "database"]
            assert node["config"]["connection_id"] == expected
    finally:
        with env.factory.begin() as session:
            session.execute(
                text("DELETE FROM data_connection WHERE id IN (:a, :b)"), {"a": code, "b": theirs}
            )
