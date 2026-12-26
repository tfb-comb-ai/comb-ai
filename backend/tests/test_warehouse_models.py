from __future__ import annotations

from types import SimpleNamespace

import pytest
from sqlalchemy import select, text

from contracts.dataset import DatasetColumn
from contracts.errors import InvalidQueryError
from contracts.semantic_model import (
    CubeBinding,
    SemanticModelCheckRequest,
    SemanticModelDraft,
    SemanticModelSave,
)
from modules.cube_gateway.registry import Artifact

pytestmark = pytest.mark.integration


LIVE = [
    DatasetColumn(column="id", type="integer"),
    DatasetColumn(column="amount", type="decimal", precision=38, scale=6),
]
VIEWS = [{"name": "analysis", "cubes": [{"join_path": "fact", "includes": ["total", "id"]}]}]


def _binding(registration_id: str = "reg-1") -> dict:
    return {
        "registration_id": registration_id,
        "schema_name": "dw",
        "table": "fact",
        "primary_key": ["id"],
        "columns": [c.model_dump() for c in LIVE],
    }


def _cube(**over: object) -> dict:
    return {
        "name": "fact",
        "dimensions": [{"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}],
        "measures": [{"name": "total", "sql": '{CUBE}."amount"', "type": "sum"}],
        **over,
    }


@pytest.fixture
def warehouse_model(connection_api, monkeypatch):
    from modules.data_platform import warehouse

    client, auth, source, _table, db = connection_api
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
    monkeypatch.setattr(warehouse, "table_columns", lambda *_a, **_k: (list(LIVE), []))

    def draft(**cube_over: object) -> SemanticModelDraft:
        return SemanticModelDraft(
            id="wh_m",
            name="直连",
            space_id=space,
            native={"cubes": [_cube(**cube_over)], "views": VIEWS},
            bindings={"fact": _binding(reg)},
            row_policy={"unrestricted": True},
        )

    return draft, source, LIVE


def _session(connection_api):
    from sqlalchemy.orm import Session

    _client, _auth, _source, _table, db = connection_api
    session = Session(bind=db, join_transaction_mode="create_savepoint")
    session.info["tenant_id"] = "default"
    return session


def test_bind_generates_live_warehouse_cube(connection_api, warehouse_model) -> None:
    from core.settings import get_settings
    from modules.cube_gateway import registry
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    draft, source, _ = warehouse_model
    artifact = service.bind_model(_session(connection_api), draft(), get_settings())
    cube = artifact.model["cubes"][0]
    assert cube["sql"] == "SELECT `id`, `amount` FROM `dw`.`fact`"
    assert cube["data_source"] == warehouse.datasource_name(source, "hive")
    assert cube["dimensions"][0]["sql"] == "{CUBE}.`id`"
    assert cube["measures"][0]["sql"] == "{CUBE}.`amount`"
    assert all(d["name"] != "__shuzi_snapshot_id" for d in cube["dimensions"])
    assert artifact.definition["snapshots"] == {"fact": warehouse.live_snapshot(source)}
    context = registry.cube_context(artifact)
    assert "snapshotRequired" not in context and "snapshots" not in context


SQL = "SELECT id, amount FROM dw.fact WHERE dt >= '2026-01-01' -- 近一年"


def _sql_draft(draft):

    built = draft()
    binding = built.bindings["fact"].model_copy(
        update={"table": None, "schema_name": "", "sql": SQL}
    )
    return built.model_copy(update={"bindings": {"fact": binding}})


def test_bind_uses_the_sql_table_as_cube_sql(connection_api, warehouse_model, monkeypatch) -> None:

    from core.settings import get_settings
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    draft, source, live = warehouse_model
    asked: list[str] = []

    def sql_columns(_session, connection_id, sql):
        asked.append(sql)
        assert connection_id == source
        return list(live), []

    monkeypatch.setattr(warehouse, "sql_columns", sql_columns)
    monkeypatch.setattr(warehouse, "table_columns", lambda *_a, **_k: pytest.fail("不该读表结构"))
    artifact = service.bind_model(_session(connection_api), _sql_draft(draft), get_settings())
    cube = artifact.model["cubes"][0]

    assert cube["sql"] == SQL + "\n"
    assert asked == [SQL]
    assert cube["data_source"] == warehouse.datasource_name(source, "hive")
    assert cube["measures"][0]["sql"] == "{CUBE}.`amount`"
    assert artifact.definition["bindings"]["fact"]["sql"] == SQL

    monkeypatch.setattr(
        warehouse, "sql_columns", lambda *_a: ([DatasetColumn(column="id", type="integer")], [])
    )
    with pytest.raises(InvalidQueryError, match="amount"):
        service.bind_model(_session(connection_api), _sql_draft(draft), get_settings())


def test_double_quote_left_in_member_sql_is_rejected(connection_api, warehouse_model) -> None:

    from core.settings import get_settings
    from modules.semantic_models import service

    draft, _, _ = warehouse_model
    bad = draft(measures=[{"name": "total", "sql": 'SUM("amount")', "type": "number"}])
    with pytest.raises(InvalidQueryError, match="双引号"):
        service.bind_model(_session(connection_api), bad, get_settings())


def test_missing_column_in_warehouse_is_reported(
    connection_api, warehouse_model, monkeypatch
) -> None:
    from core.settings import get_settings
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    draft, _, _ = warehouse_model
    monkeypatch.setattr(
        warehouse,
        "table_columns",
        lambda *_a, **_k: ([DatasetColumn(column="id", type="integer")], []),
    )
    with pytest.raises(InvalidQueryError, match="amount"):
        service.bind_model(_session(connection_api), draft(), get_settings())


def test_bind_masks_warehouse_driver_errors(connection_api, warehouse_model, monkeypatch) -> None:

    from contracts.errors import InvalidRequestError, UpstreamError
    from core.settings import get_settings
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    def refused(*_a: object, **_k: object) -> None:
        raise InvalidRequestError("connect to secret-host.example:21050 refused")

    draft, _, _ = warehouse_model
    monkeypatch.setattr(warehouse, "table_columns", refused)
    with pytest.raises(UpstreamError) as caught:
        service.bind_model(_session(connection_api), draft(), get_settings())
    assert "secret-host" not in caught.value.message


def test_disabled_direct_query_blocks_bind(connection_api, warehouse_model) -> None:

    from core.settings import get_settings
    from modules.semantic_models import service

    draft, source, _ = warehouse_model
    _client, _auth, _source, _table, db = connection_api
    db.execute(text("UPDATE data_connection SET direct_query=false WHERE id=:id"), {"id": source})
    with pytest.raises(InvalidQueryError, match="直连"):
        service.bind_model(_session(connection_api), draft(), get_settings())


def test_publish_warehouse_model_takes_no_version_references(
    connection_api, warehouse_model, monkeypatch
) -> None:

    from core.settings import get_settings
    from db.version_references import VersionReference
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    draft, source, _ = warehouse_model
    session = _session(connection_api)
    contexts: list[dict] = []

    class FakeCube:
        def __init__(self, *_a: object, **_k: object) -> None:
            pass

        def __enter__(self) -> FakeCube:
            return self

        def __exit__(self, *_a: object) -> None:
            return None

        def meta(self, context: dict, detail: bool = False) -> dict:
            contexts.append(context)
            return {"cubes": [{"name": "analysis"}]}

    monkeypatch.setattr(service, "CubeClient", FakeCube)
    service.save_model(session, SemanticModelSave(draft=draft()))
    publication = service.publish_model(session, "wh_m", 1, get_settings())

    assert publication.snapshots["fact"].model_dump(exclude_none=True) == warehouse.live_snapshot(
        source
    )
    assert "snapshotRequired" not in contexts[0]
    refs = session.scalars(select(VersionReference).where(VersionReference.owner_id == "wh_m"))
    assert refs.all() == []
    artifact, _ = service.resolve_publication(session, "wh_m")
    assert artifact.id == publication.artifact_id


def test_check_uses_binding_columns_without_touching_warehouse(monkeypatch) -> None:

    from modules.data_platform import warehouse
    from modules.semantic_models import service

    def no_warehouse(*_a: object, **_k: object) -> None:
        raise AssertionError("草稿检查连了数仓")

    class NoSession:
        info: dict = {}

        def __getattr__(self, name: str) -> None:
            raise AssertionError(f"草稿检查读了库：session.{name}")

    monkeypatch.setattr(warehouse, "table_columns", no_warehouse)
    datasets, issues = service._resolve_datasets(NoSession(), {"fact": CubeBinding(**_binding())})
    assert issues == []
    dataset = datasets["fact"]
    assert dataset is not None
    assert dataset.primary_key == ["id"]
    assert [c.column for c in dataset.columns] == ["id", "amount"]

    assert [c.nullable for c in dataset.columns] == [False, True]

    check = service.check_model(
        NoSession(),
        SemanticModelCheckRequest(
            native={"cubes": [_cube()], "views": VIEWS}, bindings={"fact": _binding()}
        ),
    )
    assert [i for i in check.issues if i.severity == "error"] == []


def test_check_reports_bad_warehouse_column_list_as_issue() -> None:

    from modules.semantic_models import service

    binding = _binding()
    binding["columns"] = binding["columns"] + [binding["columns"][1]]
    datasets, issues = service._resolve_datasets(
        SimpleNamespace(), {"fact": CubeBinding(**binding)}
    )
    assert datasets["fact"] is None
    assert [i.code for i in issues] == ["binding_unavailable"]


def test_mixed_snapshot_context_still_fails_closed() -> None:

    from modules.cube_gateway import registry
    from modules.data_platform import warehouse

    artifact = registry.Artifact(
        "a" * 64,
        "r",
        "ta_1",
        "v1",
        {
            "snapshots": {
                "local": {"dataset_id": "ta_1", "version": "v1", "snapshot_id": "f" * 64},
                "wh": warehouse.live_snapshot("conn"),
            }
        },
        {"cubes": []},
        "b" * 64,
    )
    with pytest.raises(Exception, match="快照集合不完整"):
        registry.cube_context(artifact)


def _live_artifact():  # type: ignore[no-untyped-def]
    from modules.cube_gateway import registry
    from modules.data_platform import warehouse

    return registry.Artifact(
        "a" * 64,
        "r",
        "warehouse/c",
        "live",
        {"snapshots": {"wh": warehouse.live_snapshot("c")}},
        {"cubes": []},
        "b" * 64,
    )


def test_reference_helpers_skip_live_entries() -> None:
    from modules.cube_gateway import execution

    assert execution._snapshots(_live_artifact()) == []


def test_authorize_sources_does_not_look_up_live_entries_as_tables() -> None:

    from modules.cube_gateway import execution

    def no_table(*_a: object) -> None:
        raise AssertionError("把实时占位当表资产查了")

    identity = {
        "tenant": "default",
        "actor": "u1",
        "actor_type": "user",
        "groups": ["g1"],
        "spaces": [],
    }
    session = SimpleNamespace(info={"cube_identity": identity}, get=no_table)
    execution._authorize_sources(session, _live_artifact())


def test_export_pin_skips_live_entries(monkeypatch) -> None:
    from core.settings import get_settings
    from modules.cube_gateway import execution
    from modules.cube_gateway import service as gateway

    acquired: list[list] = []
    monkeypatch.setattr(execution, "resolve", lambda *_a: (_live_artifact(), {}, "r", "s", "UTC"))
    monkeypatch.setattr(
        gateway.version_references,
        "acquire",
        lambda _s, snapshots, **_k: acquired.append(list(snapshots)),
    )
    gateway.CubeQueryService(settings=get_settings()).pin_native_export(None, None, "job")
    assert acquired == [[]]


def test_frozen_report_skips_live_entries(monkeypatch) -> None:
    from contracts.report_library import ReportDocument, SemanticViewBinding
    from contracts.semantic_model import PublishedSemanticModel, PublishedSemanticView
    from db.models import SemanticModelRelease
    from modules.governance import report_library

    view = PublishedSemanticView(name="analysis", measures=[], dimensions=[])
    monkeypatch.setattr(report_library, "published_members", lambda *_a: [view])
    monkeypatch.setattr(report_library, "require_resource", lambda *_a: None)
    release = SimpleNamespace(id="rel", semantic_revision="r", cube_metadata={}, timezone="UTC")
    artifact = SimpleNamespace(
        id="art",
        model={"views": [{"name": "analysis"}]},
        definition={"name": "直连", **_live_artifact().definition},
    )
    session = SimpleNamespace(
        scalar=lambda *_a: SimpleNamespace(id="m", space_id=None, published_release_id="rel"),
        get=lambda kind, _key: release if kind is SemanticModelRelease else artifact,
    )
    binding = SemanticViewBinding(
        model=PublishedSemanticModel(
            id="m",
            name="直连",
            semantic_revision="r",
            views=["analysis"],
            release_id="rel",
            artifact_id="art",
            members=[view],
        ),
        view_name="analysis",
    )
    document = ReportDocument(kind="perspective", binding=binding)
    _saved, snapshots = report_library._cube_document(
        session, SimpleNamespace(tenant_id="default"), document, binding
    )
    assert snapshots == []


def test_refresh_skips_warehouse_model_and_keeps_going(monkeypatch) -> None:

    monkeypatch.setattr("modules.semantic_models.service._binding_spaces", lambda *_a: set())
    monkeypatch.setattr("modules.semantic_models.service._hold_publication", lambda *_a: None)
    from modules.cube_gateway import registry
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    native = {"cubes": [_cube()], "views": VIEWS}
    artifacts = {
        "w" * 64: registry.Artifact(
            "w" * 64,
            "r",
            "warehouse/c",
            "live",
            {
                "name": "直连",
                "native": native,
                "bindings": {"fact": _binding()},
                "snapshots": {"fact": warehouse.live_snapshot("c")},
            },
            {"cubes": []},
            "k" * 64,
        ),
        "l" * 64: registry.Artifact(
            "l" * 64,
            "r",
            "source",
            "v1",
            {
                "name": "本地",
                "native": native,
                "bindings": {"fact": {"dataset_id": "source"}},
                "snapshots": {"fact": {"dataset_id": "source", "version": "v2"}},
            },
            {"cubes": []},
            "k" * 64,
        ),
    }
    rows = [
        SimpleNamespace(
            id=model_id,
            tenant_id="default",
            draft={"name": model_id},
            published_release_id=f"{model_id}_release",
            current_snapshot_set_id=None,
        )
        for model_id in ("wh", "local")
    ]
    releases = iter([SimpleNamespace(artifact_id="w" * 64), SimpleNamespace(artifact_id="l" * 64)])
    session = SimpleNamespace(
        info={"tenant_id": "default"},
        scalars=lambda *_a: rows,
        scalar=lambda *_a: next(releases),
    )
    bound: list[str] = []

    def bind(_session: object, draft: SemanticModelDraft, *_a: object, **_k: object) -> object:
        bound.append(draft.id)
        return artifacts["l" * 64]

    monkeypatch.setattr(service.registry, "fetch", lambda _s, artifact_id: artifacts[artifact_id])
    monkeypatch.setattr(service.registry, "persist", lambda *_a: None)
    monkeypatch.setattr(service, "bind_model", bind)

    assert service.refresh_current_snapshots(session, None) == 1
    assert bound == ["local"]
    assert rows[0].current_snapshot_set_id is None


def test_row_policy_member_suggestions_skip_warehouse_cubes(monkeypatch) -> None:

    from modules.governance import row_policy

    def no_version(*_a: object) -> None:
        raise AssertionError("拿直连绑定去找本地版本了")

    monkeypatch.setattr(
        row_policy, "load_table", lambda *_a: SimpleNamespace(index={"u1": frozenset({"C1"})})
    )
    monkeypatch.setattr(row_policy.versioning, "resolve_version", no_version)
    draft = SemanticModelDraft(
        id="m",
        name="m",
        space_id="s1",
        native={"cubes": [_cube()], "views": VIEWS},
        bindings={"fact": _binding()},
    )
    assert row_policy.suggest_members(SimpleNamespace(), draft, SimpleNamespace()) == []


def test_rollup_measures_become_double(connection_api, warehouse_model) -> None:

    from core.settings import get_settings
    from modules.semantic_models import service

    draft, _, _ = warehouse_model
    rollup = draft(
        measures=[
            {"name": "total", "sql": '{CUBE}."amount"', "type": "sum"},
            {"name": "exact", "sql": '{CUBE}."amount"', "type": "sum"},
        ],
        pre_aggregations=[
            {
                "name": "m",
                "type": "rollup",
                "external": True,
                "measures": ["total"],
                "dimensions": ["id"],
            }
        ],
    )
    cube = service.bind_model(_session(connection_api), rollup, get_settings()).model["cubes"][0]
    sql = {m["name"]: m["sql"] for m in cube["measures"]}
    assert sql["total"] == "CAST(({CUBE}.`amount`) AS DOUBLE)"

    assert sql["exact"] == "{CUBE}.`amount`"


TS = DatasetColumn(column="ts", type="timestamp")


def _rollup(*measures: dict) -> dict:
    names = [m["name"] for m in measures]
    return {
        "measures": list(measures),
        "pre_aggregations": [
            {
                "name": "r",
                "type": "rollup",
                "external": True,
                "measures": names,
                "dimensions": ["id"],
            }
        ],
    }


def test_rollup_min_max_cast_only_numeric_columns(
    connection_api, warehouse_model, monkeypatch
) -> None:

    from core.settings import get_settings
    from modules.data_platform import warehouse
    from modules.semantic_models import service

    draft, _, _ = warehouse_model
    model = draft(
        **_rollup(
            {"name": "peak", "sql": '{CUBE}."amount"', "type": "max"},
            {"name": "first_seen", "sql": '{CUBE}."ts"', "type": "min"},
            {"name": "peak_upper", "sql": "{CUBE}.AMOUNT", "type": "max"},
        )
    )
    columns = [*LIVE, TS]
    monkeypatch.setattr(warehouse, "table_columns", lambda *_a, **_k: (list(columns), []))
    model.bindings["fact"] = model.bindings["fact"].model_copy(update={"columns": columns})
    cube = service.bind_model(_session(connection_api), model, get_settings()).model["cubes"][0]
    sql = {m["name"]: m["sql"] for m in cube["measures"]}
    assert sql["peak"] == "CAST(({CUBE}.`amount`) AS DOUBLE)"
    assert sql["first_seen"] == "{CUBE}.`ts`"
    assert sql["peak_upper"] == "CAST(({CUBE}.AMOUNT) AS DOUBLE)"


def test_rollup_min_max_expression_is_rejected(connection_api, warehouse_model) -> None:
    from core.settings import get_settings
    from modules.semantic_models import service

    draft, _, _ = warehouse_model
    model = draft(**_rollup({"name": "low", "sql": '{CUBE}."id" + {CUBE}."amount"', "type": "min"}))
    with pytest.raises(InvalidQueryError, match="min/max 表达式.*位置：low"):
        service.bind_model(_session(connection_api), model, get_settings())


def _overlay_base(registration_id: str | None) -> Artifact:
    binding = {"table": "fact"} if registration_id is None else _binding(registration_id)
    definition = {
        "semantic_model": "m",
        "bindings": {"fact": binding},
        "snapshots": {"fact": {"dataset_id": "warehouse/c", "version": "live"}},
    }
    model = {"cubes": [_cube(sql="SELECT 1")], "views": VIEWS}
    return Artifact("base", "rev", "ds", "v1", definition, model, "k" * 64, "s" * 64)


def test_report_overlay_is_refused_on_warehouse_models() -> None:

    from contracts.query import QueryOverlay
    from modules.cube_gateway import overlay

    members = QueryOverlay.model_validate(
        {"measures": [{"name": "x_a", "aggregation": "sum", "base": "id"}]}
    )
    with pytest.raises(InvalidQueryError, match="直连数仓"):
        overlay.overlay_artifact(_overlay_base("reg-1"), "analysis", members)

    overlay.overlay_artifact(_overlay_base("reg-1"), "analysis", QueryOverlay())


def test_report_overlay_still_works_on_local_models() -> None:
    from contracts.query import QueryOverlay
    from modules.cube_gateway import overlay

    members = QueryOverlay.model_validate(
        {"measures": [{"name": "x_a", "aggregation": "sum", "base": "id"}]}
    )
    derived = overlay.overlay_artifact(_overlay_base(None), "analysis", members)
    assert any(m["name"] == "x_a" for m in derived.model["cubes"][0]["measures"])

    old = _overlay_base(None)
    old.definition.pop("bindings")
    overlay.overlay_artifact(old, "analysis", members)
