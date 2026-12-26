from __future__ import annotations

from types import SimpleNamespace

import pytest
from sqlalchemy import text

from contracts.errors import ForbiddenError
from tests.test_space_connections import legacy_share

pytestmark = pytest.mark.integration


@pytest.fixture
def grant(connection_api):
    client, auth, source, _table, db = connection_api
    db.execute(
        text("UPDATE data_connection SET kind='hive', dsn=:dsn, direct_query=true WHERE id=:id"),
        {"id": source, "dsn": "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"},
    )
    space = client.post("/api/v1/spaces", json={"name": "owner"}, headers=auth()).json()["id"]
    base = f"/api/v1/spaces/{space}/connections"
    scope = {"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]}
    reg = client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True)).json()[
        "id"
    ]

    def check(tables=frozenset({("dw", "fact")})) -> None:
        from sqlalchemy.orm import Session

        from modules.governance.space_connections import require_live_grant

        with Session(bind=db, join_transaction_mode="create_savepoint") as session:
            require_live_grant(
                session,
                tenant_id="default",
                space_id=space,
                registration_id=reg,
                tables=set(tables),
            )

    return client, auth, source, db, base, reg, check


def test_live_grant_passes_then_follows_changes(grant) -> None:
    client, auth, source, db, base, reg, check = grant
    check()
    with pytest.raises(ForbiddenError):
        check({("dw", "other")})
    db.execute(text("UPDATE data_connection SET direct_query=false WHERE id=:id"), {"id": source})
    with pytest.raises(ForbiddenError, match="直连"):
        check()
    db.execute(
        text("UPDATE data_connection SET direct_query=true, enabled=false WHERE id=:id"),
        {"id": source},
    )
    with pytest.raises(ForbiddenError):
        check()
    db.execute(text("UPDATE data_connection SET enabled=true WHERE id=:id"), {"id": source})
    check()
    assert client.delete(base + f"/{reg}/registration", headers=auth(admin=True)).status_code == 204
    with pytest.raises(ForbiddenError, match="撤销"):
        check()


def test_row_filter_denies_revoked_warehouse_model(grant, monkeypatch) -> None:

    from core.settings import get_settings
    from modules.cube_gateway import registry

    secret = "warehouse-grant-secret-at-least-32-bytes!!"
    monkeypatch.setenv("CUBEJS_API_SECRET", secret)
    get_settings.cache_clear()
    client, auth, source, db, base, reg, _check = grant
    artifact = SimpleNamespace(
        id="no_such_artifact",
        model={},
        definition={
            "semantic_model": "no_such_model",
            "bindings": {"fact": {"registration_id": reg, "schema_name": "dw", "table": "fact"}},
        },
    )
    monkeypatch.setattr(registry, "fetch", lambda _s, _a: artifact)
    params = {"tenant": "default", "actor": "u1", "model": "a" * 64, "artifact": "b" * 64}
    headers = {"X-Cube-Model-Secret": secret}
    r = client.get("/api/v1/internal/cube/row-filter", params=params, headers=headers)

    assert r.status_code == 403


SECRET = "warehouse-grant-secret-at-least-32-bytes!!"


def _session(db):
    from sqlalchemy.orm import Session

    session = Session(bind=db, join_transaction_mode="create_savepoint")
    session.info["tenant_id"] = "default"
    return session


def _publish(
    db,
    source: str,
    reg: str | None,
    space: str,
    *,
    policy: str | None = None,
    sql: str | None = None,
    table: str = "fact",
    model: dict | None = None,
) -> str:

    from uuid import uuid4

    from db.models import SemanticModel
    from modules.cube_gateway import registry
    from modules.data_platform import warehouse

    model_id = f"wh_{uuid4().hex[:8]}"
    definition: dict = {
        "semantic_model": model_id,
        "bindings": {
            "fact": {"registration_id": reg, "schema_name": "", "table": None, "sql": sql}
            if sql is not None
            else {"registration_id": reg, "schema_name": "dw", "table": table}
        }
        if reg
        else {"fact": {"dataset_id": "ta_local", "collection_id": None}},
        "snapshots": {"fact": warehouse.live_snapshot(source)},
    }
    if policy:
        definition["row_policy"] = {"policy_id": policy, "member": "fact.id"}
    key = registry.digest({"k": uuid4().hex})
    built = registry.Artifact(
        registry.digest({"a": key}),
        "r",
        warehouse.LIVE_PREFIX + source,
        warehouse.LIVE_VERSION,
        definition,
        model or {"cubes": [], "views": []},
        key,
    )
    registry.persist(_session(db), built)
    session = _session(db)
    session.add(
        SemanticModel(
            id=model_id,
            tenant_id="default",
            revision=1,
            draft={"id": model_id, "name": "m"},
            published_artifact_id=built.id,
            space_id=space,
        )
    )
    session.commit()
    return key


@pytest.fixture
def row_filter(grant, monkeypatch):

    from contracts.row_policy import RowFilterDecision
    from core.settings import get_settings
    from modules.governance import row_policy

    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    monkeypatch.setattr(row_policy, "decide", lambda *_a, **_k: RowFilterDecision(none=True))
    client, auth, source, db, base, reg, _check = grant
    space = base.split("/")[4]

    def call(model_key: str):

        artifact = db.execute(
            text("SELECT id FROM cube_model_artifact WHERE model_key = :k"), {"k": model_key}
        ).scalar_one()
        return client.get(
            "/api/v1/internal/cube/row-filter",
            params={"tenant": "default", "actor": "u1", "model": model_key, "artifact": artifact},
            headers={"X-Cube-Model-Secret": SECRET},
        )

    return call, client, auth, source, db, base, reg, space


def test_row_filter_rechecks_registration_every_query(row_filter) -> None:

    call, client, auth, source, db, base, reg, space = row_filter
    key = _publish(db, source, reg, space)
    assert call(key).status_code == 200

    db.execute(text("UPDATE data_connection SET direct_query=false WHERE id=:id"), {"id": source})
    assert call(key).status_code == 403
    db.execute(
        text("UPDATE data_connection SET direct_query=true, enabled=false WHERE id=:id"),
        {"id": source},
    )
    r = call(key)

    assert r.status_code == 403 and "停用" in r.text
    db.execute(text("UPDATE data_connection SET enabled=true WHERE id=:id"), {"id": source})
    assert call(key).status_code == 200

    narrowed = {"tables": [{"schema_name": "dw", "name": "other", "preview": False}]}
    r = client.put(base + f"/{source}/registration", json=narrowed, headers=auth(admin=True))
    assert r.status_code == 200, r.text
    assert call(key).status_code == 403

    assert client.delete(base + f"/{reg}/registration", headers=auth(admin=True)).status_code == 204
    r = call(key)
    assert r.status_code == 403 and "撤销" in r.text


def test_scope_follows_the_account_and_exclusions_hold_for_tables_and_sql(row_filter) -> None:

    call, client, auth, source, db, base, reg, space = row_filter
    scope = {"excluded": [{"schema_name": "dw", "name": "secret"}]}
    r = client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["all_tables"] and body["tables"] == [] and body["preview_all"]
    assert body["excluded"] == [{"schema_name": "dw", "name": "secret"}]

    assert call(_publish(db, source, reg, space, table="other")).status_code == 200
    assert call(_publish(db, source, reg, space, table="secret")).status_code == 403
    assert call(_publish(db, source, reg, space, sql="SELECT id FROM dw.fact")).status_code == 200
    joined = "SELECT f.id FROM dw.fact f JOIN DW.SECRET s ON f.id = s.id"
    assert call(_publish(db, source, reg, space, sql=joined)).status_code == 403

    assert call(_publish(db, source, reg, space, sql="SELECT FROM WHERE")).status_code == 403

    later = _publish(db, source, reg, space, sql="SELECT id FROM dw.later")
    assert call(later).status_code == 200
    scope["excluded"].append({"schema_name": "dw", "name": "later"})
    client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert call(later).status_code == 403

    assert client.delete(base + f"/{reg}/registration", headers=auth(admin=True)).status_code == 204
    r = call(later)
    assert r.status_code == 403 and "撤销" in r.text


def test_existing_share_stays_within_the_source_scope(grant) -> None:

    from sqlalchemy.orm import Session

    from modules.governance.space_connections import require_live_grant

    client, auth, source, db, base, reg, _check = grant
    scope = {"excluded": [{"schema_name": "dw", "name": "secret"}]}
    registered = client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert registered.status_code == 200, registered.text
    target = client.post("/api/v1/spaces", json={"name": "receiver"}, headers=auth()).json()["id"]
    narrower = {
        "excluded": [
            {"schema_name": "dw", "name": "secret"},
            {"schema_name": "dw", "name": "pii"},
        ]
    }
    legacy_share(db, reg, target, narrower)

    def check(table: str) -> None:
        with Session(bind=db, join_transaction_mode="create_savepoint") as session:
            require_live_grant(
                session,
                tenant_id="default",
                space_id=target,
                registration_id=reg,
                tables={("dw", table)},
            )

    check("fact")
    for table in ("secret", "pii"):
        with pytest.raises(ForbiddenError):
            check(table)


def test_sql_run_shows_rows_only_when_the_space_may_read_them(grant, monkeypatch) -> None:

    from contracts.dataset import DatasetColumn
    from contracts.errors import InvalidQueryError
    from contracts.sql import SqlResult
    from modules.data_platform import warehouse

    client, auth, source, _db, base, reg, _check = grant
    url = base + f"/{reg}/sql-run"
    limits: list[int] = []

    def run(_session, connection_id, sql, *, limit):
        limits.append(limit)
        assert connection_id == source
        result = SqlResult(
            columns=[],
            rows=[[1]] if limit else [],
            row_count=0,
            truncated=False,
            duration_ms=1,
            versions={},
        )
        return [DatasetColumn(column="id", type="integer")], ["tags"], result

    monkeypatch.setattr(warehouse, "sql_run", run)

    def post(sql: str, who: str = "owner"):
        return client.post(url, json={"sql": sql}, headers=auth(who))

    r = post("SELECT id FROM dw.fact")
    assert r.status_code == 200, r.text
    assert r.json()["result"] is None and "预览" in r.json()["hidden"] and limits[-1] == 0
    assert [c["column"] for c in r.json()["columns"]] == ["id"] and r.json()["skipped"] == ["tags"]
    assert post("SELECT id FROM dw.other").status_code == 403

    client.put(base + f"/{source}/registration", json={"tables": []}, headers=auth(admin=True))
    r = post("SELECT id FROM dw.other")
    assert r.json()["result"]["rows"] == [[1]] and limits[-1] == 100

    assert post("SELECT FROM WHERE").json()["result"] is None

    def bad_sql(*_a, **_k):
        raise InvalidQueryError("SQL 在数仓上执行失败：Table not found 'nope'")

    monkeypatch.setattr(warehouse, "sql_run", bad_sql)
    r = post("SELECT 1 FROM nope")
    assert r.status_code == 422 and "Table not found 'nope'" in r.text

    def unreachable(*_a, **_k):
        raise RuntimeError("could not connect to hive.example:10000")

    monkeypatch.setattr(warehouse, "sql_run", unreachable)
    r = post("SELECT 1")
    assert r.status_code == 502 and "hive.example" not in r.text
    assert post("SELECT 1", "stranger").status_code in (403, 404)


def test_catalog_lists_only_tables_in_scope(grant, monkeypatch) -> None:

    from types import SimpleNamespace

    from contracts.connection import SchemaRef, TableDetail, TableRef
    from modules.data_platform import connection as engine
    from modules.data_platform import warehouse

    client, auth, source, _db, base, reg, _check = grant
    monkeypatch.setattr(
        warehouse, "ready_readonly", lambda *_a: (SimpleNamespace(default_schema="dw"), "dsn")
    )
    monkeypatch.setattr(
        engine, "list_schemas", lambda *_a, **_k: [SchemaRef(name="dw"), SchemaRef(name="ods")]
    )
    monkeypatch.setattr(
        engine,
        "list_tables",
        lambda *_a, **_k: [TableRef(name="fact"), TableRef(name="secret")],
    )
    samples: list[bool] = []

    def describe(_spec, _dsn, *, table, schema, data_root=None, sample=True):
        samples.append(sample)
        return TableDetail(table=TableRef(name=table, schema_name=schema))

    monkeypatch.setattr(engine, "describe", describe)

    def get(path: str):
        return client.get(base + f"/{reg}/catalog/{path}", headers=auth())

    assert [s["name"] for s in get("schemas").json()] == ["dw"]
    assert [t["name"] for t in get("tables?schema=dw").json()] == ["fact"]
    assert get("tables/fact?schema=dw").status_code == 200 and samples[-1] is False
    assert get("tables/secret?schema=dw").status_code == 403

    scope = {"excluded": [{"schema_name": "dw", "name": "secret"}]}
    client.put(base + f"/{source}/registration", json=scope, headers=auth(admin=True))
    assert [s["name"] for s in get("schemas").json()] == ["dw", "ods"]
    assert [t["name"] for t in get("tables?schema=dw").json()] == ["fact"]
    assert [t["name"] for t in get("tables?schema=ods").json()] == ["fact", "secret"]
    assert get("tables/fact").status_code == 200 and samples[-1] is True
    assert get("tables/fact?sample=false").status_code == 200 and samples[-1] is False
    assert get("tables/secret").status_code == 403


def test_row_filter_denies_when_connection_config_changed(row_filter) -> None:

    call, _client, _auth, source, db, _base, reg, space = row_filter
    key = _publish(db, source, reg, space)
    assert call(key).status_code == 200
    db.execute(
        text(
            "UPDATE data_connection SET dsn=replace(dsn, 'hive.example', 'other.example') WHERE id=:id"
        ),
        {"id": source},
    )
    r = call(key)
    assert r.status_code == 403 and "重新批准" in r.text


def test_row_filter_denies_when_model_has_no_space(row_filter) -> None:

    call, _client, _auth, source, db, _base, reg, _space = row_filter
    key = _publish(db, source, reg, space=None)  # type: ignore[arg-type]
    assert call(key).status_code == 403


def test_row_filter_denies_registration_of_another_space(row_filter) -> None:

    call, client, auth, source, db, _base, reg, _space = row_filter
    other = client.post("/api/v1/spaces", json={"name": "other"}, headers=auth("reader")).json()[
        "id"
    ]
    key = _publish(db, source, reg, other)
    assert call(key).status_code == 403

    owner_space = _base.split("/")[4]
    scope = {"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]}
    url = f"/api/v1/spaces/{owner_space}/connections/{reg}/grants/{other}"
    legacy_share(db, reg, other, scope)
    assert call(key).status_code == 200
    assert client.delete(url, headers=auth()).status_code == 204
    assert call(key).status_code == 403


def test_identical_models_in_two_spaces_are_rechecked_against_their_own_space(
    row_filter, monkeypatch
) -> None:

    from contracts.semantic_model import SemanticModelDraft
    from core.settings import get_settings
    from db.models import SemanticModel
    from modules.cube_gateway import registry
    from modules.data_platform import warehouse
    from modules.semantic_models import service
    from tests.test_warehouse_models import LIVE, VIEWS, _binding, _cube

    call, client, auth, _source, db, base, reg, space_a = row_filter
    space_b = client.post("/api/v1/spaces", json={"name": "reader"}, headers=auth("reader")).json()[
        "id"
    ]
    scope = {"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]}
    legacy_share(db, reg, space_b, scope)
    url = f"{base}/{reg}/grants/{space_b}"
    monkeypatch.setattr(warehouse, "table_columns", lambda *_a, **_k: (list(LIVE), []))

    def publish(model_id: str, space: str, age: str) -> str:
        draft = SemanticModelDraft(
            id=model_id,
            name="直连",
            space_id=space,
            native={"cubes": [_cube()], "views": VIEWS},
            bindings={"fact": _binding(reg)},
            row_policy={"unrestricted": True},
        )
        session = _session(db)
        built = service.bind_model(session, draft, get_settings())
        registry.persist(session, built)

        db.execute(
            text(
                "UPDATE cube_model_artifact SET created_at=now() - CAST(:age AS interval) WHERE id=:id"
            ),
            {"age": age, "id": built.id},
        )
        session.add(
            SemanticModel(
                id=model_id,
                tenant_id="default",
                revision=1,
                draft={"id": model_id, "name": "直连"},
                published_artifact_id=built.id,
                space_id=space,
            )
        )
        session.commit()
        return built.compilation_key

    key_a = publish("wh_same_a", space_a, "2 hours")
    key_b = publish("wh_same_b", space_b, "1 hour")
    assert key_a != key_b
    assert call(key_a).status_code == 200
    assert call(key_b).status_code == 200

    assert client.delete(url, headers=auth()).status_code == 204
    assert call(key_b).status_code == 403
    assert call(key_a).status_code == 200


def test_row_filter_does_not_touch_local_models(row_filter) -> None:

    call, _client, _auth, source, db, _base, _reg, space = row_filter
    key = _publish(db, source, None, space)
    assert call(key).status_code == 200


def test_existing_registrations_are_converted_to_the_accounts_scope(grant) -> None:

    import importlib.util
    from pathlib import Path

    from sqlalchemy.orm import Session

    _client, _auth, _source, db, _base, reg, check = grant
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location(
        "migration_0148", path / "0148_scope_all_existing.py"
    )
    assert spec is not None and spec.loader is not None
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    with pytest.raises(ForbiddenError):
        check({("dw", "other")})
    with Session(bind=db, join_transaction_mode="create_savepoint") as session:
        migration.convert(session.execute)
        migration.convert(session.execute)
        session.commit()
    check({("dw", "other")})
    row = db.execute(
        text("SELECT all_tables, tables, excluded, preview_all FROM space_connection WHERE id=:id"),
        {"id": reg},
    ).one()
    assert row.all_tables and row.preview_all and row.excluded == []
    assert row.tables == [{"schema_name": "dw", "name": "fact", "preview": False}]

    with Session(bind=db, join_transaction_mode="create_savepoint") as session:
        migration.convert(session.execute, forward=False)
        session.commit()
    with pytest.raises(ForbiddenError):
        check({("dw", "other")})
    check()
