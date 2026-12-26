# ruff: noqa: F811  pytest


from __future__ import annotations

import shutil
from uuid import uuid4

import pytest
from sqlalchemy import select, text

from contracts.connection import OPEN_DIRECT_KINDS, WAREHOUSE_KINDS
from contracts.errors import LicenseRequiredError
from core.settings import get_settings
from modules.data_platform import warehouse
from tests.test_code_deploy import FakeCube, codes, env, request, run, ship  # noqa: F401
from tests.test_code_repository import Env, default_env  # noqa: F401
from tests.test_code_warehouse_model import _model, registration  # noqa: F401
from tests.test_warehouse_grants import SECRET, _publish, _session
from tests.test_warehouse_models import warehouse_model  # noqa: F401

pytestmark = pytest.mark.integration

OPEN = {
    "postgresql": "postgresql+psycopg://u:topsecret@pg.example:5432/biz",
    "clickhouse": "clickhouse+http://u:topsecret@ck.example:8123/biz",
    "hive": "impala://u:topsecret@hive.example:10000/biz?auth_mechanism=PLAIN",
    "spark": "impala://u:topsecret@sts.example:10000/biz?auth_mechanism=PLAIN",
    "mysql": "mysql+pymysql://u:topsecret@my.example:3306/biz",
    "oracle": "oracle+oracledb://u:topsecret@ora.example:1521/?service_name=ORCL",
    "sqlserver": "mssql+pymssql://u:topsecret@ms.example:1433/biz",
}
OTHERS = {
    "impala": "impala://u:topsecret@impalad.example:21050/biz?auth_mechanism=PLAIN",
    "doris": "mysql+pymysql://u:topsecret@doris.example:9030/biz",
}


@pytest.fixture
def community(request, monkeypatch) -> None:

    for app in ("connection_api", "env"):
        if app in request.fixturenames:
            request.getfixturevalue(app)
    monkeypatch.setattr(warehouse, "_direct_configs", {})
    monkeypatch.setattr(warehouse, "_direct_query_gate", None)
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()


def _refused(response, kind: str) -> None:  # noqa: ANN001
    assert response.status_code == 403, response.text
    error = response.json()["error"]
    assert error["code"] == "LICENSE_REQUIRED"
    assert error["params"] == {"feature": "warehouse_direct", "kind": kind}

    assert "实时直查" in error["message"] and "本地物化" in error["message"]
    assert "topsecret" not in response.text and ".example" not in response.text


def _save(api, kind: str, dsn: str, code: str, *, create: bool = False, **over):  # noqa: ANN001, ANN202
    client, auth, *_ = api
    return client.put(
        f"/api/v1/connections/{code}",
        params={"create": "true"} if create else {},
        json={"id": code, "name": code, "kind": kind, "dsn": dsn, **over},
        headers=auth(admin=True),
    )


def _driver(api, connection_id: str, kind: str):  # noqa: ANN001, ANN202
    return api[0].get(
        f"/api/v1/internal/cube/datasource/{warehouse.datasource_name(connection_id, kind)}",
        headers={"X-Cube-Model-Secret": SECRET},
    )


def test_every_open_kind_is_covered_here() -> None:
    assert set(OPEN) == OPEN_DIRECT_KINDS
    assert set(OPEN) | set(OTHERS) == WAREHOUSE_KINDS


@pytest.mark.parametrize("kind", sorted(OPEN))
def test_open_kinds_need_no_license(connection_api, community, monkeypatch, kind: str) -> None:
    from modules.data_platform import cube_driver

    checked: list[str] = []
    monkeypatch.setattr(cube_driver, "check_outbound_url", lambda url, _policy: checked.append(url))
    code = "od_" + uuid4().hex[:8]
    made = _save(connection_api, kind, OPEN[kind], code, create=True, direct_query=True)
    assert made.status_code == 200, made.text
    assert made.json()["direct_query"] is True
    got = _driver(connection_api, made.json()["id"], kind)
    assert got.status_code == 200, got.text
    config = got.json()["driver"]
    expected = {
        "postgresql": "postgres",
        "clickhouse": "clickhouse",
        "mysql": "mysql",
        "oracle": "oracle",
        "sqlserver": "mssql",
    }.get(kind, "jdbc")
    assert config["type"] == expected and config["readOnly"] is True
    assert len(checked) == 1


@pytest.mark.parametrize("kind", sorted(OTHERS))
def test_other_kinds_cannot_open_direct(connection_api, community, kind: str) -> None:

    code = "od_" + uuid4().hex[:8]
    made = _save(connection_api, kind, OTHERS[kind], code, create=True)
    assert made.status_code == 200, made.text
    _refused(_save(connection_api, kind, OTHERS[kind], code, direct_query=True), kind)

    code = "od_" + uuid4().hex[:8]
    opened = _save(connection_api, "hive", OPEN["hive"], code, create=True, direct_query=True)
    assert opened.status_code == 200, opened.text
    _refused(_save(connection_api, kind, OTHERS[kind], code, direct_query=True), kind)

    assert _save(connection_api, kind, OTHERS[kind], code).status_code == 200


@pytest.fixture
def direct_space(connection_api, community):

    client, auth, source, _table, db = connection_api

    def make(kind: str) -> tuple[str, str]:
        db.execute(
            text("UPDATE data_connection SET kind=:kind, dsn=:dsn, direct_query=true WHERE id=:id"),
            {"id": source, "kind": kind, "dsn": {**OPEN, **OTHERS}[kind]},
        )
        made = client.post("/api/v1/spaces", json={"name": "直连"}, headers=auth())
        space = made.json()["id"]
        scope = {"tables": [{"schema_name": "dw", "name": "fact", "preview": True}]}
        registered = client.put(
            f"/api/v1/spaces/{space}/connections/{source}/registration",
            json=scope,
            headers=auth(admin=True),
        )
        assert registered.status_code == 200, registered.text
        return space, registered.json()["id"]

    return make


def _row_filter(api, key: str, actor: str):  # noqa: ANN001, ANN202
    client, _auth, _source, _table, db = api
    artifact = db.execute(
        text("SELECT id FROM cube_model_artifact WHERE model_key = :k"), {"k": key}
    ).scalar_one()
    return client.get(
        "/api/v1/internal/cube/row-filter",
        params={"tenant": "default", "actor": actor, "model": key, "artifact": artifact},
        headers={"X-Cube-Model-Secret": SECRET},
    )


@pytest.mark.parametrize("kind", sorted(OTHERS))
def test_direct_connections_left_open_are_refused_not_downgraded(
    connection_api, direct_space, kind: str
) -> None:
    client, auth, source, _table, db = connection_api
    space, reg = direct_space(kind)

    _refused(_row_filter(connection_api, _publish(db, source, reg, space), "u1"), kind)

    _refused(_driver(connection_api, source, kind), kind)

    base = f"/api/v1/spaces/{space}/connections/{reg}/catalog"
    _refused(client.get(f"{base}/schemas", headers=auth()), kind)
    with _session(db) as session, pytest.raises(LicenseRequiredError):
        warehouse.table_columns(session, source, "dw", "fact")

    scheme = OTHERS[kind].split("://")[0]
    spec = {"id": "p", "name": "p", "kind": kind, "dsn": f"{scheme}://u@127.0.0.1:1/biz"}
    checked = client.post(
        "/api/v1/connections/check", json={**spec, "direct_query": True}, headers=auth(admin=True)
    )
    assert checked.status_code == 200, checked.text
    step = next(s for s in checked.json()["steps"] if s["key"] == "direct_driver")
    assert step["status"] == "warning" and "商业版" in step["message"] and not step.get("link")

    still = db.execute(
        text("SELECT direct_query FROM data_connection WHERE id=:id"), {"id": source}
    )
    assert still.scalar_one() is True


def test_binding_a_model_to_another_kind_is_refused(
    connection_api,
    community,
    warehouse_model,
) -> None:
    from modules.semantic_models import service

    draft, source, _ = warehouse_model
    *_, db = connection_api
    with _session(db) as session:
        service.bind_model(session, draft(), get_settings())
    db.execute(text("UPDATE data_connection SET kind='impala' WHERE id=:id"), {"id": source})
    with _session(db) as session, pytest.raises(LicenseRequiredError, match="Impala"):
        service.bind_model(session, draft(), get_settings())


@pytest.mark.parametrize("kind", sorted(OPEN))
def test_row_policy_filters_direct_queries(
    connection_api, direct_space, monkeypatch, tmp_path, kind: str
) -> None:

    from db.space_models import Space
    from tests.test_cube_js_row_policy import rewrite
    from tests.test_row_policy_values import Env as PolicyEnv

    *_, source, _table, db = connection_api
    space, reg = direct_space(kind)
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    get_settings.cache_clear()
    with _session(db) as session:
        people = PolicyEnv(session, tmp_path)
        people.publish([(f"zhangsan{people.tag}", "C1"), (f"lisi{people.tag}", "*")])
        policy = people.policy().id
        zhang, wang = people.users["zhang"].id, people.users["wang1"].id
        session.commit()

    def decide(actor: str) -> dict:

        with _session(db) as session:
            session.get_one(Space, space).owner_id = actor
            session.commit()
        answer = _row_filter(connection_api, key, actor)
        assert answer.status_code == 200, answer.text
        return answer.json()

    key = _publish(db, source, reg, space, policy=policy)
    mine = decide(zhang)
    assert (mine["member"], mine["values"]) == ("fact.id", ["C1"])
    nothing = decide(wang)
    assert nothing["filters"] == [{"member": "fact.id", "values": []}]
    if shutil.which("node"):
        query = {"measures": ["v.total"]}
        added = rewrite((200, mine), query=query)["ok"]["filters"]
        assert added == [{"member": "fact.id", "operator": "equals", "values": ["C1"]}]
        assert rewrite((200, nothing), query=query)["ok"]["filters"]


def _use_kind(api, model, kind: str):  # noqa: ANN001, ANN202

    draft, source, _ = model
    client, auth, *_, db = api
    db.execute(
        text("UPDATE data_connection SET kind=:kind, dsn=:dsn WHERE id=:id"),
        {"id": source, "kind": kind, "dsn": OPEN[kind]},
    )
    again = client.put(
        f"/api/v1/spaces/{draft().space_id}/connections/{source}/registration",
        json={"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]},
        headers=auth(admin=True),
    )
    assert again.status_code == 200, again.text
    return draft


@pytest.mark.parametrize("kind", sorted(OPEN))
def test_view_and_field_permissions_compile_into_direct_models(
    connection_api, community, warehouse_model, kind: str
) -> None:
    from modules.semantic_models import service

    _, source, _ = warehouse_model
    draft = _use_kind(connection_api, warehouse_model, kind)
    granted = draft().model_copy(
        update={"view_groups": {"analysis": [{"group": "dag_x", "includes": ["total"]}]}}
    )
    granted = type(granted).model_validate(granted.model_dump())
    with _session(connection_api[-1]) as session:
        artifact = service.bind_model(session, granted, get_settings())
    assert artifact.model["views"][0]["access_policy"] == [
        {"group": "dag_x", "member_level": {"includes": ["total"]}}
    ]
    cube = artifact.model["cubes"][0]
    assert cube["data_source"] == warehouse.datasource_name(source, kind)
    quote = "`" if warehouse.uses_backticks(kind) else '"'
    assert cube["dimensions"][0]["sql"] == f"{{CUBE}}.{quote}id{quote}"


def test_binding_sqlserver_promotes_integer_measures(
    connection_api, community, warehouse_model
) -> None:

    from modules.semantic_models import service

    measures = [
        {"name": "id_avg", "sql": '{CUBE}."id"', "type": "avg"},
        {"name": "total", "sql": '{CUBE}."amount"', "type": "sum"},
    ]
    plain = '{CUBE}."id"'
    for kind in ("sqlserver", "postgresql"):
        draft = _use_kind(connection_api, warehouse_model, kind)
        with _session(connection_api[-1]) as session:
            artifact = service.bind_model(session, draft(measures=measures), get_settings())
        found = {m["name"]: m["sql"] for m in artifact.model["cubes"][0]["measures"]}
        promoted = f"({plain}) + CAST(0 AS DECIMAL(1, 0))"
        assert found["id_avg"] == (promoted if kind == "sqlserver" else plain)
        assert found["total"] == '{CUBE}."amount"'


def test_publishing_mysql_refuses_an_untyped_policy_dimension(
    connection_api, community, warehouse_model, monkeypatch
) -> None:

    from contracts.errors import AppError
    from contracts.row_policy import RowPolicyChoice
    from modules.semantic_models import service

    monkeypatch.setattr(service, "check_row_policy", lambda *_: None)
    draft = _use_kind(connection_api, warehouse_model, "mysql")
    key = {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}

    def publish(member: str, sql: str, kind: str, strict: bool = True) -> None:
        wanted = draft(dimensions=[key, {"name": "dept", "sql": sql, "type": kind}])
        choice = RowPolicyChoice(policy_id="p1", member=f"fact.{member}")
        with _session(connection_api[-1]) as session:
            service.bind_model(
                session,
                wanted.model_copy(update={"row_policy": choice}),
                get_settings(),
                strict=strict,
            )

    zero = 'IFNULL({CUBE}."id", 0)'
    with pytest.raises(AppError, match="判断不了是文本还是数值"):
        publish("dept", zero, "string")
    publish("dept", zero, "string", strict=False)
    publish("dept", zero, "number")
    publish("id", zero, "string")


@pytest.mark.parametrize("kind", sorted(OPEN))
def test_another_space_cannot_use_the_registration(connection_api, direct_space, kind: str) -> None:

    client, auth, source, _table, db = connection_api
    _space, reg = direct_space(kind)
    other = client.post("/api/v1/spaces", json={"name": "别处"}, headers=auth()).json()["id"]
    refused = _row_filter(connection_api, _publish(db, source, reg, other), "u1")
    assert refused.status_code == 403 and "撤销" in refused.text


@pytest.mark.parametrize("kind", sorted(OPEN))
def test_reading_the_source_is_readonly_and_capped(connection_api, direct_space, kind: str) -> None:

    *_, source, _table, db = connection_api
    direct_space(kind)
    db.execute(
        text("UPDATE data_connection SET read_only=false, query_timeout=600 WHERE id=:id"),
        {"id": source},
    )
    with _session(db) as session:
        spec, _dsn = warehouse.ready_readonly(session, source)
    assert spec.read_only is True and spec.query_timeout == 30


@pytest.mark.parametrize(
    "registration",
    [(kind, OPEN[kind]) for kind in ("hive", "mysql", "oracle", "sqlserver")],
    ids=lambda value: value[0],
    indirect=True,
)
def test_mcp_query_on_a_direct_model_is_capped_timed_and_logged(
    env: Env,
    registration,
    community,
    monkeypatch,
) -> None:

    from modules.cube_gateway import execution, mcp_log, runtime_config
    from tests.test_mcp_call_log import TABLE, _tool

    asked: dict = {}

    class QueryCube(FakeCube):
        def __init__(self, *args, **kwargs) -> None:  # noqa: ANN002, ANN003
            asked["timeout"] = kwargs["timeout"]

        def load_response(self, query, _context) -> dict:  # noqa: ANN001
            asked["limit"] = query["limit"]
            rows = [{"revenue.name": f"row-{i}", "revenue.n": "1"} for i in range(query["limit"])]
            annotation = {
                "measures": {"revenue.n": {"type": "number"}},
                "dimensions": {"revenue.name": {"type": "string"}},
            }
            return {"data": rows, "annotation": annotation}

    reg, _connection = registration
    _, finance = codes(env)
    ship(env, [("model", finance, _model(env, reg), {})])
    done = run(env, request(env))
    assert done.status == "succeeded", done.error
    monkeypatch.setattr(execution, "CubeClient", QueryCube)

    with env.factory.begin() as session:
        fallback = get_settings().cube_timeout_seconds
        expected = runtime_config.platform_timeout(session, fallback)
    query = {"measures": ["revenue.n"], "dimensions": ["revenue.name"], "limit": 2}
    arguments = {"model_id": finance, "view": "revenue", "query": query}
    answer = _tool(env, "cube_query", **arguments)
    assert answer.status_code == 200 and not answer.json()["result"].get("isError"), answer.text
    assert asked["limit"] == 3
    assert asked["timeout"] == expected
    assert "row-1" in answer.text and "row-2" not in answer.text

    _tool(env, "cube_query", "stranger", **arguments)
    mcp_log.WRITER.flush()
    with env.factory.begin() as session:
        rows = session.execute(
            select(TABLE).where(TABLE.c.model_id == finance).order_by(TABLE.c.id)
        ).all()
    assert [(r.actor_id, r.tool, r.status) for r in rows] == [
        ("owner", "cube_query", "ok"),
        ("stranger", "cube_query", "error"),
    ]
    assert rows[0].space_id == env.sid
