from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from contracts.dataset import DatasetSpec
from contracts.errors import AppError
from contracts.semantic_model import CubeBinding, SemanticModelDraft
from modules.cube_gateway.registry import Artifact
from modules.data_platform.cube_snapshot import runtime_snapshot_sql
from modules.semantic_models import service
from modules.semantic_models.service import validate_native


def dataset() -> DatasetSpec:
    return DatasetSpec(
        id="source",
        name="源",
        primary_key=["id"],
        columns=[
            {"column": "id", "type": "integer", "nullable": False},
            {"column": "amount", "type": "decimal", "precision": 38, "scale": 6},
        ],
    )


def draft() -> SemanticModelDraft:
    return SemanticModelDraft(
        id="orders",
        name="订单",
        bindings={"Orders": {"dataset_id": "source"}},
        native={
            "cubes": [
                {
                    "name": "Orders",
                    "dimensions": [
                        {"name": "id", "sql": '"id"', "type": "number", "primary_key": True},
                        {"name": "amount", "sql": '"amount"', "type": "number"},
                    ],
                    "measures": [
                        {"name": "total", "sql": '"amount"', "type": "sum"},
                        {
                            "name": "average",
                            "sql": '"amount"',
                            "type": "avg",
                            "meta": {"unit": "元"},
                        },
                    ],
                }
            ],
            "views": [
                {
                    "name": "analysis",
                    "cubes": [{"join_path": "Orders", "includes": ["total", "amount"]}],
                }
            ],
        },
    )


def test_dimension_source_numeric_dimension_and_multiple_measures() -> None:
    model = draft()
    original = deepcopy(model.native)
    validate_native(model, {"Orders": dataset()})
    assert model.native == original
    assert model.native["cubes"][0]["measures"][1]["meta"] == {"unit": "元"}


@pytest.mark.parametrize(
    "change",
    ["source", "template", "pk", "join", "duplicate", "view_path", "binding"],
)
def test_invalid_native_graph_is_rejected(change: str) -> None:
    model = draft()
    cube = model.native["cubes"][0]
    if change == "source":
        cube["sql"] = "select * from sensitive"
    elif change == "template":
        cube["measures"][0]["sql"] = "{{ env_var('SECRET') }}"
    elif change == "pk":
        cube["dimensions"][0]["sql"] = '"amount"'
    elif change == "join":
        cube["joins"] = [{"name": "Missing", "sql": "1=1", "relationship": "many_to_one"}]
    elif change == "duplicate":
        cube["measures"][0]["name"] = "amount"
    elif change == "view_path":
        model.native["views"][0]["cubes"][0]["join_path"] = "Orders.Missing"
    else:
        model.bindings = {}
    with pytest.raises(AppError):
        validate_native(model, {"Orders": dataset()})


def test_cube_advanced_features_remain_native_and_static() -> None:
    model = draft()
    cube = model.native["cubes"][0]
    cube["segments"] = [{"name": "positive", "sql": '"amount" > 0'}]
    cube["measures"].extend(
        [
            {"name": "row_count", "type": "count"},
            {
                "name": "rolling_total",
                "sql": '"amount"',
                "type": "sum",
                "rolling_window": {"trailing": "3 month"},
            },
            {"name": "ratio", "sql": "{total} / NULLIF({average}, 0)", "type": "number"},
        ]
    )
    cube["pre_aggregations"] = [
        {
            "name": "by_amount",
            "type": "rollup",
            "measures": ["row_count"],
            "dimensions": ["amount"],
            "external": True,
            "refresh_key": {"every": "1 hour"},
        }
    ]

    original = deepcopy(model.native)
    validate_native(model, {"Orders": dataset()})
    assert model.native == original


def test_pre_aggregation_refresh_sql_is_rejected() -> None:
    model = draft()
    model.native["cubes"][0]["pre_aggregations"] = [
        {"name": "unsafe", "type": "rollup", "refresh_key": {"sql": "SELECT secret"}}
    ]
    with pytest.raises(AppError, match="refresh_key"):
        validate_native(model, {"Orders": dataset()})


def test_sum_rollup_passes_validation_but_unknown_measure_is_rejected() -> None:

    model = draft()
    model.native["cubes"][0]["pre_aggregations"] = [
        {"name": "m", "type": "rollup", "measures": ["total"], "external": True}
    ]
    validate_native(model, {"Orders": dataset()})
    model.native["cubes"][0]["pre_aggregations"][0]["measures"] = ["nope"]
    with pytest.raises(AppError, match="不存在的度量"):
        validate_native(model, {"Orders": dataset()})


def test_role_playing_same_source_and_snowflake_paths() -> None:
    model = draft()
    for name in ["Buyer", "Region"]:
        cube = deepcopy(model.native["cubes"][0])
        cube["name"] = name
        model.native["cubes"].append(cube)
        model.bindings[name] = model.bindings["Orders"].model_copy()
    for source, target in [("Orders", "Buyer"), ("Buyer", "Region")]:
        cube = next(c for c in model.native["cubes"] if c["name"] == source)
        cube["joins"] = [
            {
                "name": target,
                "relationship": "many_to_one",
                "sql": f'{{CUBE}}."id" = {{{target}}}."id"',
            }
        ]
    model.native["views"][0]["cubes"].append(
        {"join_path": "Orders.Buyer.Region", "includes": [{"name": "id", "alias": "region"}]}
    )
    validate_native(model, {name: dataset() for name in model.bindings})


@pytest.mark.parametrize("legacy", [True, False], ids=["老写法发布", "新写法发布"])
@pytest.mark.parametrize("published_timezone", ["Asia/Shanghai", None])
def test_data_refresh_advances_only_compatible_published_model(
    monkeypatch, published_timezone, legacy
) -> None:

    monkeypatch.setattr("modules.semantic_models.service._binding_spaces", lambda *_a: set())
    monkeypatch.setattr("modules.semantic_models.service._hold_publication", lambda *_a: None)
    row = SimpleNamespace(
        id="orders",
        tenant_id="tenant-a",
        draft={"name": "订单"},
        published_release_id="release-1",
        space_id=None,
        current_snapshot_set_id="old-set",
    )
    release = SimpleNamespace(artifact_id="old-artifact")
    definition = {
        "native": draft().native,
        "bindings": {"Orders": {"dataset_id": "source", "version": None}},
    }
    if published_timezone:
        definition["timezone"] = published_timezone

    definition["snapshot_binding"] = "context"
    compiled = draft().native
    location = {"schema": "s", "table": "t", "columns": ["id"], "snapshot_id": "a" * 64}
    compiled["cubes"][0]["sql"] = runtime_snapshot_sql(location, "Orders", legacy=legacy)
    published = Artifact(
        "old-artifact",
        "revision",
        "source",
        "v1",
        definition,
        compiled,
        "model-key",
        "old-set",
    )
    current = Artifact(
        "new-artifact",
        "revision",
        "source",
        "v2",
        {},
        draft().native,
        "model-key",
        "new-set",
    )

    session = SimpleNamespace(
        info={"tenant_id": "tenant-a"},
        scalars=Mock(return_value=[row]),
        scalar=Mock(return_value=release),
    )
    persist = Mock()
    monkeypatch.setattr(service.registry, "fetch", lambda *_: published)
    monkeypatch.setattr(service.registry, "persist", persist)

    def bind_current(_session, reconstructed, _settings, *, legacy_timezone, legacy_cubes):
        assert reconstructed.timezone == (published_timezone or "UTC")
        assert ("timezone" in reconstructed.model_fields_set) == bool(published_timezone)
        assert legacy_timezone == (published_timezone is None)

        assert set(legacy_cubes) == ({"Orders"} if legacy else set())
        return current

    monkeypatch.setattr(service, "bind_model", bind_current)

    assert service.refresh_current_snapshots(session, Mock()) == 1
    assert row.current_snapshot_set_id == "new-set"
    persist.assert_called_once_with(session, current)

    incompatible = Artifact(
        "changed-artifact", "revision-2", "source", "v3", {}, draft().native, "changed", "set-3"
    )
    row.current_snapshot_set_id = "new-set"
    persist.reset_mock()
    logger = Mock()
    monkeypatch.setattr(service, "logger", logger)
    monkeypatch.setattr(service, "bind_model", lambda *_, **__: incompatible)
    assert service.refresh_current_snapshots(session, Mock()) == 0
    assert row.current_snapshot_set_id == "new-set"
    persist.assert_not_called()

    logger.warning.assert_called_once()
    event, fields = logger.warning.call_args.args[0], logger.warning.call_args.kwargs
    assert event == "semantic_model_refresh_skipped" and fields["model"] == row.id
    assert "编译键变了" in fields["reason"]


def test_one_broken_model_does_not_stop_refreshing_the_others(monkeypatch) -> None:

    monkeypatch.setattr("modules.semantic_models.service._binding_spaces", lambda *_a: set())
    monkeypatch.setattr("modules.semantic_models.service._hold_publication", lambda *_a: None)
    from contracts.errors import ErrorCode, not_found

    rows = [
        SimpleNamespace(
            id=name,
            tenant_id="t",
            draft={"name": name},
            published_release_id="r-" + name,
            space_id=None,
            current_snapshot_set_id="old-set",
        )
        for name in ("broken", "healthy")
    ]
    definition = {
        "native": draft().native,
        "bindings": {"Orders": {"dataset_id": "source", "version": None}},
        "timezone": "UTC",
    }
    published = Artifact("old", "rev", "source", "v1", definition, {}, "key", "old-set")
    current = Artifact("new", "rev", "source", "v2", {}, {}, "key", "new-set")
    session = SimpleNamespace(
        info={},
        scalars=Mock(return_value=rows),
        scalar=Mock(return_value=SimpleNamespace(artifact_id="old")),
    )
    monkeypatch.setattr(service.registry, "fetch", lambda *_: published)
    monkeypatch.setattr(service.registry, "persist", Mock())

    def bind(_session, reconstructed, _settings, **_):
        if reconstructed.id == "broken":
            raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据集不存在")
        return current

    monkeypatch.setattr(service, "bind_model", bind)
    assert service.refresh_current_snapshots(session, Mock()) == 1
    assert [row.current_snapshot_set_id for row in rows] == ["old-set", "new-set"]

    monkeypatch.setattr(service, "bind_model", Mock(side_effect=TypeError("bug")))
    with pytest.raises(TypeError):
        service.refresh_current_snapshots(session, Mock())


@pytest.mark.integration
@pytest.mark.parametrize(
    "legacy",
    [(), ("Orders",), ("Orders", "Plain")],
    ids=["新写法发布", "只有带预聚合的是老写法", "快照绑定改写法之前发布"],
)
def test_refresh_advances_published_model_that_breaks_a_new_strict_rule(tmp_path, legacy) -> None:

    from decimal import Decimal
    from uuid import uuid4

    import pyarrow as pa
    import pyarrow.parquet as pq
    from sqlalchemy import create_engine, delete, select, text, update
    from sqlalchemy.orm import Session

    from contracts.semantic_model import SemanticModelSave
    from core.settings import Settings, get_settings
    from db.models import (
        CubeModelArtifact,
        CubeSnapshotPublication,
        CubeSnapshotSet,
        SemanticModel,
        SemanticModelRelease,
        TableAsset,
    )
    from modules.cube_gateway import registry
    from modules.data_platform import repository, versioning
    from modules.data_platform.analytical_snapshot import namespace
    from modules.data_platform.cube_snapshot import drop_snapshot, publish_query_snapshot
    from modules.data_platform.storage import VersionLayout
    from modules.semantic_models.checks import check_native

    source = "strict_refresh_" + uuid4().hex[:10]
    model_id = source + "_model"
    versions = ["v20260923T120000000", "v20260923T120001000"]
    engine = create_engine(get_settings().database_url)
    settings = Settings(DATA_ROOT=tmp_path, CUBEJS_API_SECRET="x" * 32)
    spec = dataset().model_copy(update={"id": source, "table": "fact"})
    model = draft()
    model.id = model_id
    model.bindings = {name: CubeBinding(dataset_id=source) for name in ("Orders", "Plain")}
    model.native["cubes"].append({**deepcopy(model.native["cubes"][0]), "name": "Plain"})
    model.native["cubes"][0]["pre_aggregations"] = [
        {"name": "by_id", "type": "rollup", "external": True, "measures": ["total"]}
    ]

    model.native["cubes"][0]["measures"][1]["type"] = "median"
    assert "member_type" in {
        issue.code
        for issue in check_native(
            model.native, set(model.bindings), dict.fromkeys(model.bindings, spec)
        )
        if issue.severity == "error"
    }

    def publish(version: str, amount: str) -> None:
        layout = VersionLayout(tmp_path, source, version)
        layout.ensure_directory()
        pq.write_table(
            pa.table({"id": [1], "amount": pa.array([Decimal(amount)], pa.decimal128(38, 6))}),
            layout.table_path("fact"),
        )
        with Session(engine) as session:
            versioning.begin_version(session, source_id=source, layout=layout)
            versioning.publish_version(
                session, source_id=source, version_id=version, row_counts={"fact": 1}
            )
            session.commit()
        tables = publish_query_snapshot(engine, source, version, layout.directory, reader_role=None)
        with Session(engine) as session:
            session.add(
                CubeSnapshotPublication(source_id=source, version_id=version, tables=tables)
            )
            session.commit()

    snapshot_sets = []
    try:
        with Session(engine) as session:
            repository.save_dataset(session, spec)
            session.commit()
        publish(versions[0], "1.000000")
        with Session(engine) as session:
            published = service.bind_model(session, model, settings, legacy_cubes=legacy)
            snapshot_sets.append(published.snapshot_set_id)

            mounted = model.model_copy(update={"collections": ["col_elsewhere"]})
            assert (
                service.bind_model(session, mounted, settings, legacy_cubes=legacy).id
                == published.id
            )
            registry.persist(session, published)
            service.save_model(session, SemanticModelSave(draft=model))
            session.add(
                SemanticModelRelease(
                    id=source + "_release",
                    model_id=model_id,
                    artifact_id=published.id,
                    semantic_revision=published.semantic_revision,
                    model_key=published.compilation_key,
                    snapshot_set_id=published.snapshot_set_id,
                    cube_metadata={},
                    timezone=model.timezone,
                )
            )
            session.flush()
            session.execute(
                update(SemanticModel)
                .where(SemanticModel.id == model_id)
                .values(
                    published_release_id=source + "_release",
                    published_artifact_id=published.id,
                    current_snapshot_set_id=published.snapshot_set_id,
                )
            )
            session.commit()
        publish(versions[1], "2.000000")
        with Session(engine) as session:
            assert service.refresh_current_snapshots(session, settings) >= 1
            session.commit()
        with Session(engine) as session:
            current = session.get(SemanticModel, model_id).current_snapshot_set_id
            snapshot_sets.append(current)
            assert current != published.snapshot_set_id
            assert (
                session.get(CubeSnapshotSet, current).bindings["Orders"]["version"] == versions[1]
            )
            advanced = session.scalars(
                select(CubeModelArtifact).where(CubeModelArtifact.snapshot_set_id == current)
            ).one()
            assert advanced.model_key == published.compilation_key
            assert [
                cube["name"] for cube in advanced.model["cubes"] if "FILTER_PARAMS" in cube["sql"]
            ] == list(legacy)
    finally:
        with Session(engine) as session:
            session.execute(
                update(SemanticModel)
                .where(SemanticModel.id == model_id)
                .values(published_release_id=None, current_snapshot_set_id=None)
            )
            session.execute(
                delete(SemanticModelRelease).where(SemanticModelRelease.model_id == model_id)
            )
            session.execute(delete(SemanticModel).where(SemanticModel.id == model_id))
            session.execute(delete(CubeModelArtifact).where(CubeModelArtifact.source_id == source))
            session.execute(delete(CubeSnapshotSet).where(CubeSnapshotSet.id.in_(snapshot_sets)))
            session.execute(
                delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id == source)
            )
            session.execute(delete(TableAsset).where(TableAsset.id == source))
            session.commit()
        for version in versions:
            drop_snapshot(engine, source, version)
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(source)}" CASCADE'))
        engine.dispose()
