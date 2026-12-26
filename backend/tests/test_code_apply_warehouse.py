from __future__ import annotations

import json
import os
import uuid

import pytest
from sqlalchemy import delete, text

from contracts.dataset import DatasetColumn
from db.models import DataConnection
from db.space_connection_models import SpaceConnection
from modules.data_platform import warehouse
from tests.test_code_apply_model import check, kinds, live_ready, model_item
from tests.test_code_deploy import (
    codes,
    env,  # noqa: F401  pytest
    ship,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration

DECLARED = [
    DatasetColumn(column="id", type="integer", nullable=False),
    DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
]


def _cube(measure_sql: str = '{CUBE}."amount"') -> dict:
    return {
        "name": "fact",
        "dimensions": [{"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}],
        "measures": [{"name": "total", "sql": measure_sql, "type": "sum"}],
    }


VIEWS = [{"name": "revenue", "cubes": [{"join_path": "fact", "includes": ["total", "id"]}]}]


def _warehouse_model(env: Env, reg: str, measure_sql: str = '{CUBE}."amount"') -> dict:  # noqa: F811

    _, finance = codes(env)
    return {
        "id": finance,
        "name": "直连",
        "native": {"cubes": [_cube(measure_sql)], "views": VIEWS},
        "bindings": {
            "fact": {
                "registration_id": reg,
                "schema_name": "dw",
                "table": "fact",
                "primary_key": ["id"],
                "columns": [c.model_dump() for c in DECLARED],
            }
        },
    }


@pytest.fixture
def connection(env: Env):  # noqa: F811

    cid = "wh_" + uuid.uuid4().hex[:10]
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
                "read_only,enabled,last_check_error,direct_query) VALUES (:id,'default','数仓','',"
                "'hive',:dsn,'dw',true,true,'',true)"
            ),
            {"id": cid, "dsn": "impala://u:p@hive.example:10000/dw?auth_mechanism=PLAIN"},
        )
    yield cid
    with env.factory.begin() as session:
        session.execute(delete(SpaceConnection).where(SpaceConnection.connection_id == cid))
        session.execute(delete(DataConnection).where(DataConnection.id == cid))


def _register(env: Env, cid: str) -> str:  # noqa: F811
    response = env.client.put(
        f"/api/v1/spaces/{env.sid}/connections/{cid}/registration",
        json={"all_tables": True},
        headers=env.auth("owner", admin=True),
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _live(monkeypatch, columns: list[DatasetColumn]) -> list[tuple]:
    asked: list[tuple] = []

    def table_columns(_session, connection_id, schema, table):
        asked.append((connection_id, schema, table))
        return list(columns), []

    def sql_columns(_session, connection_id, sql):
        asked.append((connection_id, sql))
        return list(columns), []

    monkeypatch.setattr(warehouse, "table_columns", table_columns)
    monkeypatch.setattr(warehouse, "sql_columns", sql_columns)
    return asked


def _text(found: dict) -> str:
    return json.dumps(found["blockers"], ensure_ascii=False)


def test_columns_missing_in_the_live_warehouse_block_before_deploy(
    env: Env,  # noqa: F811
    connection,
    monkeypatch,
) -> None:

    live_ready(env)
    reg = _register(env, connection)

    asked = _live(
        monkeypatch,
        [DECLARED[0], DatasetColumn(column="amounts", type="decimal", precision=38, scale=6)],
    )
    found = check(env, model_item(env, _warehouse_model(env, reg))).json()
    assert "invalid" in kinds(found), found
    text_ = _text(found)
    assert "数仓表里找不到字段" in text_ and "amount → amounts" in text_, text_
    assert asked, "应用前检查要去数仓读表结构"

    _live(monkeypatch, DECLARED)
    ghost = _warehouse_model(env, reg, 'CASE WHEN {CUBE}."ghost" > 0 THEN {CUBE}."amount" END')
    found = check(env, model_item(env, ghost)).json()
    assert "ghost" in _text(found), found

    found = check(env, model_item(env, _warehouse_model(env, reg))).json()
    assert "invalid" not in kinds(found), found
    assert found["warnings"] == [], found


def test_unreachable_warehouse_only_warns(
    env: Env,  # noqa: F811
    connection,
    monkeypatch,
) -> None:
    live_ready(env)
    reg = _register(env, connection)

    def refused(*_a: object, **_k: object) -> None:
        raise ConnectionRefusedError("hive.example:10000")

    monkeypatch.setattr(warehouse, "table_columns", refused)
    found = check(env, model_item(env, _warehouse_model(env, reg))).json()
    assert "invalid" not in kinds(found), found
    assert any("没能读到数仓表结构" in w for w in found["warnings"]), found
    assert "hive.example" not in json.dumps(found, ensure_ascii=False)


def test_double_quotes_on_hive_block_before_deploy(
    env: Env,  # noqa: F811
    connection,
    monkeypatch,
) -> None:
    live_ready(env)
    reg = _register(env, connection)
    _live(monkeypatch, DECLARED)
    found = check(env, model_item(env, _warehouse_model(env, reg, '"amount"'))).json()
    text_ = _text(found)
    assert "invalid" in kinds(found) and "双引号" in text_, text_


def _wh_code(env: Env) -> str:  # noqa: F811

    return codes(env)[0] + "_wh"


def _direct_dataset(env: Env, cid: str, **over: object) -> dict:  # noqa: F811
    sales = _wh_code(env)
    table = {
        "id": "orders",
        "name": "订单",
        "source": {
            "kind": "sql",
            "sql": "select id, amount from fact",
            "query_context": {"connection_id": cid, "schema_name": "dw"},
        },
        "columns": [c.model_dump() for c in DECLARED],
        "grain": ["id"],
        "storage_mode": "query_ref",
        **over,
    }
    return {"id": sales, "name": "直连数据集", "tables": [table]}


def _dataset_model(env: Env) -> dict:  # noqa: F811
    _, finance = codes(env)
    sales = _wh_code(env)
    cube = _cube() | {"name": "orders"}
    return {
        "id": finance,
        "name": "直连数据集模型",
        "native": {
            "cubes": [cube],
            "views": [
                {"name": "revenue", "cubes": [{"join_path": "orders", "includes": ["total", "id"]}]}
            ],
        },
        "bindings": {
            "orders": {"collection_id": sales, "definition_revision": 1, "table_id": "orders"}
        },
    }


def test_dataset_direct_table_preconditions_block_before_deploy(
    env: Env,  # noqa: F811
    connection,
    monkeypatch,
) -> None:

    live_ready(env)
    sales = _wh_code(env)
    _live(monkeypatch, DECLARED)
    ship(env, [("dataset", sales, _direct_dataset(env, connection), {})])
    found = check(env, model_item(env, _dataset_model(env))).json()
    assert "没有登记" in _text(found), found

    _register(env, connection)
    found = check(env, model_item(env, _dataset_model(env))).json()
    assert "invalid" not in kinds(found), found

    ship(env, [("dataset", sales, _direct_dataset(env, connection, grain=[]), {})])
    found = check(env, model_item(env, _dataset_model(env))).json()
    assert "结果唯一键" in _text(found), found

    ship(env, [("dataset", sales, _direct_dataset(env, connection), {})])
    _live(monkeypatch, [DECLARED[0]])
    found = check(env, model_item(env, _dataset_model(env))).json()
    assert "数仓表里找不到字段" in _text(found), found


def test_code_validate_lists_live_warehouse_problems_before_going_live(
    env: Env,  # noqa: F811
    connection,
    monkeypatch,
) -> None:

    from tests.test_mcp_factory_tools import call, data

    live_ready(env)
    reg = _register(env, connection)
    code = "wh_validate_m"
    definition = _warehouse_model(env, reg, 'CASE WHEN {CUBE}."ghost" > 0 THEN 1 END') | {
        "id": code
    }
    _live(monkeypatch, DECLARED)
    verdict = data(
        call(env, "code_validate", space=env.sid, kind="model", code=code, definition=definition)
    )
    assert verdict["ok"] is True and verdict["live_ready"] is False, verdict
    assert any("ghost" in item for item in verdict["before_live"]), verdict

    def refused(*_a: object, **_k: object) -> None:
        raise TimeoutError

    monkeypatch.setattr(warehouse, "table_columns", refused)
    verdict = data(
        call(env, "code_validate", space=env.sid, kind="model", code=code, definition=definition)
    )
    assert any("没能读到数仓表结构" in item for item in verdict["before_live"]), verdict


LIVE_DSN = os.environ.get("IMPALA_LIVE_DSN")


@pytest.mark.skipif(
    not LIVE_DSN, reason="真 Impala：IMPALA_LIVE_DSN=impala://主机:端口/库?auth_mechanism=NOSASL"
)
def test_real_impala_columns_are_checked_before_deploy(env: Env) -> None:  # noqa: F811

    live_ready(env)
    cid = "wh_live_" + uuid.uuid4().hex[:8]
    schema = LIVE_DSN.split("/")[-1].split("?")[0]
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO data_connection (id,tenant_id,name,description,kind,dsn,default_schema,"
                "read_only,enabled,last_check_error,direct_query) VALUES (:id,'default','真数仓','',"
                "'impala',:dsn,:schema,true,true,'',true)"
            ),
            {"id": cid, "dsn": LIVE_DSN, "schema": schema},
        )
    try:
        reg = _register(env, cid)
        definition = _warehouse_model(env, reg)
        definition["bindings"]["fact"]["schema_name"] = schema
        found = check(env, model_item(env, definition)).json()
        assert found["warnings"] == [], found
        text_ = _text(found)
        assert "数仓表里找不到字段" in text_ and "amount → amounts" in text_, text_
    finally:
        with env.factory.begin() as session:
            session.execute(delete(SpaceConnection).where(SpaceConnection.connection_id == cid))
            session.execute(delete(DataConnection).where(DataConnection.id == cid))
