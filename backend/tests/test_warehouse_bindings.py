from __future__ import annotations

import pytest
from pydantic import ValidationError

from contracts.semantic_model import CubeBinding, SemanticModelDraft

COLUMNS = [
    {"column": "id", "type": "integer"},
    {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
]


def wh(**over: object) -> dict:
    return {
        "registration_id": "reg-1",
        "schema_name": "dw",
        "table": "fact",
        "primary_key": ["id"],
        "columns": COLUMNS,
        **over,
    }


def test_warehouse_binding_requires_pk_and_columns() -> None:
    assert CubeBinding(**wh()).table == "fact"
    with pytest.raises(ValidationError, match="主键"):
        CubeBinding(**wh(primary_key=[]))
    with pytest.raises(ValidationError, match="主键列不在"):
        CubeBinding(**wh(primary_key=["missing"]))
    with pytest.raises(ValidationError, match="不能混用"):
        CubeBinding(**wh(dataset_id="ta_1"))


def test_model_has_one_source() -> None:
    base = {"id": "m1", "name": "m", "space_id": "s1"}
    SemanticModelDraft(**base, bindings={"a": wh(), "b": wh(table="dim")})
    with pytest.raises(ValidationError, match="只能有一个数据源"):
        SemanticModelDraft(**base, bindings={"a": wh(), "b": {"dataset_id": "ta_1"}})
    with pytest.raises(ValidationError, match="只能有一个数据源"):
        SemanticModelDraft(**base, bindings={"a": wh(), "b": wh(registration_id="reg-2")})
    with pytest.raises(ValidationError, match="必须属于某个空间"):
        SemanticModelDraft(id="m2", name="m", bindings={"a": wh()})


@pytest.mark.integration
def test_columns_endpoint_authorization(connection_api, monkeypatch) -> None:
    from sqlalchemy import text

    from contracts.dataset import DatasetColumn
    from modules.data_platform import warehouse

    client, auth, source, table, db = connection_api

    db.execute(
        text("UPDATE data_connection SET kind='hive', dsn=:dsn, direct_query=true WHERE id=:id"),
        {"id": source, "dsn": "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"},
    )
    space = client.post("/api/v1/spaces", json={"name": "owner"}, headers=auth()).json()["id"]
    scope = {"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]}
    reg = client.put(
        f"/api/v1/spaces/{space}/connections/{source}/registration",
        json=scope,
        headers=auth(admin=True),
    ).json()["id"]
    column = DatasetColumn(column="id", type="integer")
    monkeypatch.setattr(
        warehouse,
        "table_columns",
        lambda *_a, **_k: ([column], ["tags"]),
    )
    url = f"/api/v1/spaces/{space}/connections/{reg}/tables/fact/columns"
    r = client.get(url, params={"schema": "dw"}, headers=auth())
    assert r.status_code == 200, r.text
    assert r.json() == {"columns": [column.model_dump(mode="json")], "skipped": ["tags"]}
    assert (
        client.get(
            f"/api/v1/spaces/{space}/connections/{reg}/tables/other/columns",
            params={"schema": "dw"},
            headers=auth(),
        ).status_code
        == 403
    )


def test_authorize_bindings_warehouse_branches() -> None:
    from apps.api.routers.semantic_models import authorize_bindings

    authorize_bindings(None, None, {"fact": CubeBinding(**wh())})  # type: ignore[arg-type]


@pytest.mark.integration
def test_registration_changes_block_warehouse_columns(connection_api, monkeypatch) -> None:
    from sqlalchemy import text

    from contracts.dataset import DatasetColumn
    from modules.data_platform import warehouse

    client, auth, source, table, db = connection_api
    dsn = "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"
    db.execute(
        text("UPDATE data_connection SET kind='hive', dsn=:dsn, direct_query=true WHERE id=:id"),
        {"id": source, "dsn": dsn},
    )
    space = client.post("/api/v1/spaces", json={"name": "owner"}, headers=auth()).json()["id"]
    reg = client.put(
        f"/api/v1/spaces/{space}/connections/{source}/registration",
        json={"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]},
        headers=auth(admin=True),
    ).json()["id"]
    monkeypatch.setattr(
        warehouse,
        "table_columns",
        lambda *_a, **_k: ([DatasetColumn(column="id", type="integer")], []),
    )
    url = f"/api/v1/spaces/{space}/connections/{reg}/tables/fact/columns"

    def get() -> int:
        return client.get(url, params={"schema": "dw"}, headers=auth()).status_code

    assert get() == 200

    db.execute(text("UPDATE data_connection SET direct_query=false WHERE id=:id"), {"id": source})
    assert get() == 403
    db.execute(text("UPDATE data_connection SET direct_query=true WHERE id=:id"), {"id": source})
    assert get() == 200

    db.execute(
        text("UPDATE data_connection SET dsn=:dsn WHERE id=:id"),
        {"id": source, "dsn": dsn.replace("hive.example", "other.example")},
    )
    assert get() == 409


def test_definition_dump_only_carries_warehouse_fields_for_warehouse_bindings() -> None:
    from contracts.semantic_model import WAREHOUSE_BINDING_FIELDS

    legacy = CubeBinding(dataset_id="x").definition_dump(exclude={"version"})
    assert legacy == {
        "dataset_id": "x",
        "collection_id": None,
        "definition_revision": None,
        "table_id": None,
    }
    assert not WAREHOUSE_BINDING_FIELDS & legacy.keys()
    prepared = CubeBinding(collection_id="c", definition_revision=1, table_id="t")
    assert not WAREHOUSE_BINDING_FIELDS & prepared.definition_dump().keys()

    dumped = CubeBinding(**wh()).definition_dump(exclude={"version"})

    assert dumped.keys() >= WAREHOUSE_BINDING_FIELDS - {"sql"} and "sql" not in dumped
    assert dumped["primary_key"] == ["id"]
    assert [c["column"] for c in dumped["columns"]] == ["id", "amount"]


def test_legacy_binding_keeps_semantic_hash_and_refresh_follows_new_data(
    tmp_path, monkeypatch
) -> None:

    monkeypatch.setattr("modules.semantic_models.service._binding_spaces", lambda *_a: set())
    monkeypatch.setattr("modules.semantic_models.service._hold_publication", lambda *_a: None)
    monkeypatch.setattr("modules.semantic_models.service._structure_change", lambda *_a: None)
    import dataclasses
    from decimal import Decimal
    from types import SimpleNamespace

    import pyarrow as pa
    import pyarrow.parquet as pq

    from core.settings import Settings
    from modules.cube_gateway import registry
    from modules.data_platform.storage import VersionLayout
    from modules.semantic_models import service
    from tests.test_semantic_models import dataset, draft

    spec, model = dataset(), draft()
    settings = Settings(_env_file=None, data_root=tmp_path, jwt_signing_keys="k" * 40)
    state = {"version": "v1", "snapshot": "a" * 64}
    for version, amount in (("v1", "10.000000"), ("v2", "20.000000")):
        layout = VersionLayout(tmp_path, spec.id, version)
        layout.ensure_directory()
        pq.write_table(
            pa.table({"id": [1], "amount": pa.array([Decimal(amount)], pa.decimal128(38, 6))}),
            layout.table_path(spec.table),
        )
    row = SimpleNamespace(
        id=model.id,
        tenant_id="default",
        draft={"name": "订单"},
        published_release_id="release",
        space_id=None,
        current_snapshot_set_id=None,
    )
    session = SimpleNamespace(
        info={"tenant_id": "default"},
        get=lambda *_: SimpleNamespace(
            tables={
                spec.table: {
                    "schema": "analytics_source",
                    "table": "fact",
                    "columns": ["id", "amount"],
                    "snapshot_id": state["snapshot"],
                }
            }
        ),
        scalar=lambda *_: SimpleNamespace(artifact_id="published"),
        scalars=lambda *_: [row],
    )
    monkeypatch.setattr(service, "_resolve_binding", lambda _, binding, *__: (spec, binding))
    monkeypatch.setattr(
        service, "resolve_version", lambda *_: SimpleNamespace(version_id=state["version"])
    )
    current = service.bind_model(session, model, settings)

    legacy_binding = {
        "dataset_id": "source",
        "collection_id": None,
        "definition_revision": None,
        "table_id": None,
    }
    legacy_revision = registry.digest(
        {
            "native": model.native,
            "bindings": {"Orders": legacy_binding},
            "engine_version": registry.COMPILE_FORMAT,
            "format": "canvas-v1",
            "timezone": "UTC",
        }
    )
    assert current.semantic_revision == legacy_revision

    assert current.definition["bindings"]["Orders"] == {**legacy_binding, "version": None}

    legacy_key = registry.digest(
        {
            "model": current.model,
            "revision": legacy_revision,
            "engine_version": registry.COMPILE_FORMAT,
        }
    )
    published = dataclasses.replace(
        current,
        semantic_revision=legacy_revision,
        model_key=legacy_key,
        definition={
            **current.definition,
            "bindings": {"Orders": {**legacy_binding, "version": None}},
        },
    )
    row.current_snapshot_set_id = published.snapshot_set_id
    monkeypatch.setattr(service.registry, "fetch", lambda *_: published)
    persisted = {}
    monkeypatch.setattr(
        service.registry, "persist", lambda _, artifact: persisted.update({artifact.id: artifact})
    )
    state.update(version="v2", snapshot="b" * 64)

    assert service.refresh_current_snapshots(session, settings) == 1
    refreshed = next(iter(persisted.values()))
    assert refreshed.compilation_key == legacy_key
    assert refreshed.definition["snapshots"]["Orders"]["version"] == "v2"


@pytest.mark.integration
@pytest.mark.parametrize(
    ("error", "status"),
    [
        ("InvalidRequestError", 502),
        ("OutboundHostDeniedError", 502),
        ("RuntimeError", 502),
        ("ForbiddenError", 403),
    ],
)
def test_columns_endpoint_masks_driver_errors(connection_api, monkeypatch, error, status) -> None:

    from sqlalchemy import text

    from contracts import errors
    from modules.data_platform import warehouse

    client, auth, source, table, db = connection_api
    db.execute(
        text("UPDATE data_connection SET kind='hive', dsn=:dsn, direct_query=true WHERE id=:id"),
        {"id": source, "dsn": "impala://u:p@hive.example:10000/default?auth_mechanism=PLAIN"},
    )
    space = client.post("/api/v1/spaces", json={"name": "owner"}, headers=auth()).json()["id"]
    reg = client.put(
        f"/api/v1/spaces/{space}/connections/{source}/registration",
        json={"tables": [{"schema_name": "dw", "name": "fact", "preview": False}]},
        headers=auth(admin=True),
    ).json()["id"]
    leak = "connect to secret-host.example:21050 refused"
    raised = {
        "InvalidRequestError": errors.InvalidRequestError(f"读表结构失败：{leak}"),
        "OutboundHostDeniedError": errors.OutboundHostDeniedError(
            "主机 secret-host.example 不在允许清单内"
        ),
        "RuntimeError": RuntimeError(leak),
        "ForbiddenError": errors.ForbiddenError("凭证 secret-credential 不可用"),
    }[error]

    def boom(*_a: object, **_k: object) -> None:
        raise raised

    from types import SimpleNamespace

    from modules.governance import space_connections

    logs: list[dict] = []
    monkeypatch.setattr(
        space_connections,
        "logger",
        SimpleNamespace(warning=lambda event, **kw: logs.append({"event": event, **kw})),
    )
    monkeypatch.setattr(warehouse, "table_columns", boom)
    r = client.get(
        f"/api/v1/spaces/{space}/connections/{reg}/tables/fact/columns",
        params={"schema": "dw"},
        headers=auth(),
    )
    assert r.status_code == status, r.text
    assert "secret-" not in r.text
    assert "21050" not in r.text
    if status == 502:
        assert r.json()["error"]["message"] == "读取数仓表结构失败，请联系连接维护者并提供请求编号"

        [log] = logs
        assert log["error_type"] == error and log["table"] == "fact"
        assert "secret-host" in log["error"]


def test_space_connections_的上游错误都经_upstream_记日志() -> None:

    import inspect

    from modules.governance import space_connections

    source = inspect.getsource(space_connections)
    assert source.count("UpstreamError(") == 1
