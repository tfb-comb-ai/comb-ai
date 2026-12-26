from __future__ import annotations

import uuid

import pytest
from sqlalchemy import delete, text

from contracts.dataset import DatasetColumn
from db.models import DataConnection
from db.space_connection_models import SpaceConnection
from modules.data_platform import warehouse
from tests.test_code_deploy import (  # noqa: F401  pytest
    codes,
    default_env,
    env,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env

pytestmark = pytest.mark.integration

LIVE = [
    DatasetColumn(column="id", type="integer"),
    DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
]


def _model(env: Env, registration: str, table: str = "fact") -> dict:  # noqa: F811
    _, finance = codes(env)
    return {
        "id": finance,
        "name": "直连",
        "native": {
            "cubes": [
                {
                    "name": "fact",
                    "dimensions": [
                        {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}
                    ],
                    "measures": [{"name": "total", "sql": '{CUBE}."amount"', "type": "sum"}],
                }
            ],
            "views": [
                {"name": "revenue", "cubes": [{"join_path": "fact", "includes": ["total", "id"]}]}
            ],
        },
        "bindings": {
            "fact": {
                "registration_id": registration,
                "schema_name": "dw",
                "table": table,
                "primary_key": ["id"],
                "columns": [c.model_dump() for c in LIVE],
            }
        },
    }


@pytest.fixture
def registration(env: Env, monkeypatch, request):  # noqa: F811

    hive = "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"
    kind, dsn = getattr(request, "param", ("hive", hive))
    connection = "wh_" + uuid.uuid4().hex[:10]
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
                "read_only,enabled,last_check_error,direct_query) VALUES (:id,'default','数仓','',"
                ":kind,:dsn,'',true,true,'',true)"
            ),
            {"id": connection, "kind": kind, "dsn": dsn},
        )
    response = env.client.put(
        f"/api/v1/spaces/{env.sid}/connections/{connection}/registration",
        json={"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]},
        headers=env.auth("owner", admin=True),
    )
    assert response.status_code == 200, response.text
    monkeypatch.setattr(warehouse, "table_columns", lambda *_a, **_k: (list(LIVE), []))
    yield response.json()["id"], connection
    with env.factory.begin() as session:
        session.execute(delete(SpaceConnection).where(SpaceConnection.connection_id == connection))
        session.execute(delete(DataConnection).where(DataConnection.id == connection))


def test_warehouse_models_round_trip_as_files_and_deploy_only_inside_the_approved_scope(
    env: Env,  # noqa: F811
    registration,
) -> None:
    reg, connection = registration
    _, finance = codes(env)
    ship(env, [("model", finance, _model(env, reg), {})])
    cube = env.ok("GET", "/file", "reader", params={"path": f"{finance}/cubes/fact.yml"})

    assert f"connection: {connection}" in cube["content"] and reg not in cube["content"]
    saved = env.ok("GET", f"/resources/model/{finance}", "reader")["definition"]
    assert saved["bindings"]["fact"]["registration_id"] == reg
    done = run(env, request(env))
    assert done.status == "succeeded", done.error

    ship(env, [("model", finance, _model(env, reg, table="secret"), {})])
    failed = run(env, request(env))
    assert failed.status == "failed" and "不在本空间获准的范围内" in failed.error


def test_unchanged_warehouse_model_deploys_while_the_warehouse_is_down(
    env: Env,  # noqa: F811
    registration,
    monkeypatch,
) -> None:

    reg, _ = registration
    _, finance = codes(env)
    ship(env, [("model", finance, _model(env, reg), {})])
    assert run(env, request(env)).status == "succeeded"

    def refused(*_a: object, **_k: object) -> None:
        raise ConnectionRefusedError("hive.example:10000")

    monkeypatch.setattr(warehouse, "table_columns", refused)
    ship(env, [("model", finance, _model(env, reg) | {"name": "直连·改名"}, {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert done.state["models_reused"] == [finance]


def test_changed_warehouse_model_still_needs_the_warehouse(
    env: Env,  # noqa: F811
    registration,
    monkeypatch,
) -> None:
    reg, _ = registration
    _, finance = codes(env)
    ship(env, [("model", finance, _model(env, reg), {})])
    assert run(env, request(env)).status == "succeeded"

    def refused(*_a: object, **_k: object) -> None:
        raise ConnectionRefusedError("hive.example:10000")

    monkeypatch.setattr(warehouse, "table_columns", refused)
    changed = _model(env, reg)

    changed["bindings"]["fact"]["columns"].append(
        DatasetColumn(column="note", type="string").model_dump()
    )
    ship(env, [("model", finance, changed, {})])
    failed = run(env, request(env))
    assert failed.status == "failed" and "读取数仓表结构失败" in failed.error


def test_recompiling_an_unchanged_warehouse_model_does_not_need_the_warehouse(
    env: Env,  # noqa: F811
    registration,
    monkeypatch,
) -> None:

    from modules.codebase import deploy

    reg, _ = registration
    _, finance = codes(env)
    ship(env, [("model", finance, _model(env, reg), {})])
    assert run(env, request(env)).status == "succeeded"

    def refused(*_a: object, **_k: object) -> None:
        raise ConnectionRefusedError("hive.example:10000")

    monkeypatch.setattr(warehouse, "table_columns", refused)
    monkeypatch.setattr(deploy, "COMPILE_EPOCH", deploy.COMPILE_EPOCH + 1)
    ship(env, [("model", finance, _model(env, reg) | {"name": "直连·改名"}, {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    assert done.state["models_reused"] == []
    assert any("没核对" in item["message"] for item in done.log), done.log
