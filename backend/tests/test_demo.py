from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest
import yaml
from pydantic import ValidationError

from contracts.report_library import ReportDocument
from core.settings import Settings, get_settings
from modules.demo import data, definitions, reports
from modules.demo.scenarios import SCENARIOS

TODAY = date(2026, 10, 1)


@pytest.mark.parametrize(
    ("env", "ok"),
    [
        ({}, True),
        ({"DEMO_MODE": "true", "DEV_SKIP_AUTH": "true"}, True),
        ({"DEMO_MODE": "true"}, False),
        (
            {"DEMO_MODE": "true", "DEMO_ALLOW_WITH_AUTH": "true"},
            True,
        ),
    ],
    ids=["默认关", "开发免登录", "生产式配置被拒", "显式确认"],
)
def test_演示模式只在开发免登录或显式确认时才允许(monkeypatch, env, ok) -> None:
    for key in ("DEMO_MODE", "DEMO_ALLOW_WITH_AUTH", "DEV_SKIP_AUTH"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("JWT_SIGNING_KEYS", "k" * 40)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    if ok:
        Settings(_env_file=None)
    else:
        with pytest.raises(ValidationError, match="DEMO_MODE"):
            Settings(_env_file=None)


def test_数据确定性_同一天造出来一模一样() -> None:
    assert data.valuations(TODAY) == data.valuations(TODAY)
    assert data.trades(TODAY) == data.trades(TODAY)
    assert data.nav(TODAY) == data.nav(TODAY)
    assert data.assets() == data.assets()


def test_月末序列_取今天之前最近_12_个已结束的月末() -> None:
    ends = data.month_ends(TODAY)
    assert (ends[0], ends[-1], len(ends)) == (date(2025, 10, 31), date(2026, 9, 30), 12)
    assert data.month_ends(date(2026, 9, 30))[-1] == date(2026, 9, 30)


def test_金额全是_Decimal_主键唯一_交易金额精确等于价乘量() -> None:
    assets = data.assets()
    assert len({a["asset_id"] for a in assets}) == len(assets) == 60
    valuations = data.valuations(TODAY)
    assert len({v["valuation_id"] for v in valuations}) == len(valuations) == 60 * 12
    for row in valuations[:50]:
        for column in ("cost", "book_value", "market_value", "unrealized_pnl", "accrued_interest"):
            assert isinstance(row[column], Decimal)
        assert row["unrealized_pnl"] == row["market_value"] - row["cost"]
    trades = data.trades(TODAY)
    assert len({t["trade_id"] for t in trades}) == 1500
    assert all(t["amount"] == (t["price"] * t["quantity"]).quantize(data.CENT) for t in trades)
    assert {a["asset_id"] for a in assets} >= {t["asset_id"] for t in trades}


def test_数据集列与生成的行对得上_主键非空() -> None:
    for item in (item for scenario in SCENARIOS for item in scenario.datasets):
        rows = item.rows(TODAY)
        columns = {c.column for c in item.spec.columns}
        assert all(set(r) == columns for r in rows), item.spec.id
        for key in item.spec.primary_key:
            assert all(r[key] is not None for r in rows)
        for c in item.spec.columns:
            if not c.nullable:
                assert all(r[c.column] is not None for r in rows), (item.spec.id, c.column)


def _members(draft) -> dict[str, set[str]]:

    cubes = {c["name"]: c for c in draft.native["cubes"]}
    out: dict[str, set[str]] = {}
    for view in draft.native["views"]:
        names: set[str] = set()
        for ref in view["cubes"]:
            includes = {
                item if isinstance(item, str) else item["name"]: item
                if isinstance(item, str)
                else item.get("alias", item["name"])
                for item in ref["includes"]
            }
            names.update(includes.values())
            owner = cubes[ref["join_path"].split(".")[-1]]
            have = {m["name"] for m in [*owner.get("dimensions", []), *owner.get("measures", [])]}
            assert set(includes) <= have, (view["name"], set(includes) - have)
        out[view["name"]] = names
    return out


def test_视图引用的成员都存在_绑定覆盖每个_cube() -> None:
    for scenario in SCENARIOS:
        for draft in scenario.models:
            _members(draft)
            assert {c["name"] for c in draft.native["cubes"]} == set(draft.bindings)
            assert {b.dataset_id for b in draft.bindings.values()} <= {
                d.spec.id for d in scenario.datasets
            }


def test_每张图表的字段都属于它的视图_看板引用的图表都存在() -> None:
    members = {}
    for draft in definitions.MODELS:
        for view, names in _members(draft).items():
            members[(draft.id, view)] = names
    grains = ("raw", "day", "week", "month", "quarter", "year")
    files = reports.files(TODAY)
    charts = {f.path.removesuffix(".chart.yml") for f in files if f.path.endswith(".chart.yml")}
    assert len(charts) == 12
    for f in files:
        doc = yaml.safe_load(f.content)
        if doc["type"] == "chart":
            names = members[(doc["model"], doc["view"])]
            allowed = {f"{doc['view']}_{n}" for n in names} | {
                f"{doc['view']}_{n}_{g}" for n in names for g in grains
            }
            query = doc["config"]["metricQuery"]
            used = {
                *query["dimensions"],
                *query["metrics"],
                *(s["fieldId"] for s in query["sorts"]),
            }
            assert used <= allowed, (f.path, used - allowed)
            assert (
                query["exploreName"]
                == doc["config"]["tableName"]
                == f"{doc['model']}__{doc['view']}"
            )
        else:
            for tile in doc["tiles"]:
                path = tile["properties"].get("chartPath")
                if tile["type"] == "saved_chart":
                    assert path in charts, (f.path, path)
    assert {
        yaml.safe_load(f.content)["name"] for f in files if f.path.endswith("dashboard.yml")
    } == {
        "估值总览",
        "交易总览",
        "净值总览",
    }


def test_看板名字不与文件夹重名() -> None:

    folders = set(reports.FOLDERS.values())
    names = {yaml.safe_load(f.content)["name"] for f in reports.files(TODAY) if "/" not in f.path}
    assert not (folders & names)


def test_图表文档通过契约校验() -> None:

    from contracts.report_library import ChartConfig

    for f in (f for scenario in SCENARIOS for f in scenario.report_files(TODAY)):
        doc = yaml.safe_load(f.content)
        if doc["type"] == "chart":
            chart = ChartConfig.model_validate(doc["config"])
            assert chart.table_name == chart.metric_query.explore_name
    assert ReportDocument


@pytest.mark.integration
def test_演示数据集归到演示空间_早先没有归属的补上_第二遍不再动() -> None:

    from dataclasses import replace
    from uuid import uuid4

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from db.models import TableAsset
    from modules.demo import seeder
    from modules.governance.tokens import Principal

    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(
        bind=connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    prefix = "demo_test_" + uuid4().hex[:12]
    pack = replace(
        next(s for s in SCENARIOS if s.key == "valuation"),
        key=prefix,
        datasets=tuple(
            replace(
                item,
                spec=item.spec.model_copy(update={"id": prefix + str(i), "table": prefix + str(i)}),
            )
            for i, item in enumerate(definitions.DATASETS)
        ),
        models=(),
    )
    owner = Principal(actor_type="user", actor_id=prefix, role="viewer")
    ids = [d.spec.id for d in pack.datasets]
    try:
        space_id = seeder._space(factory, pack, owner)
        with factory() as session:
            seeder._bind(session, owner)
            for item in pack.datasets:
                row = session.get(TableAsset, item.spec.id)
                if row is None:
                    repository_save(session, item.spec)
                else:
                    row.space_id = None
            session.commit()
        assert seeder.ensure_assets(factory, space_id, pack, owner) == len(ids)
        with factory() as session:
            assert {session.get(TableAsset, i).space_id for i in ids} == {space_id}
        assert seeder.ensure_assets(factory, space_id, pack, owner) == 0
    finally:
        transaction.rollback()
        connection.close()
        engine.dispose()


def repository_save(session, spec) -> None:
    from modules.data_platform import repository

    repository.save_dataset(session, spec)


def test_早于演示扩充的表资产按场景补列_仓库管的不碰_旧数据缺列要重落(tmp_path) -> None:

    from dataclasses import replace
    from uuid import uuid4

    import pyarrow as pa
    import pyarrow.parquet as pq
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from db.models import TableAsset
    from modules.data_platform import repository
    from modules.demo import seeder
    from modules.governance.tokens import Principal

    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(
        bind=connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    prefix = "demo_test_" + uuid4().hex[:12]
    pack = replace(
        next(s for s in SCENARIOS if s.key == "valuation"),
        key=prefix,
        datasets=tuple(
            replace(
                item,
                spec=item.spec.model_copy(update={"id": prefix + str(i), "table": prefix + str(i)}),
            )
            for i, item in enumerate(definitions.DATASETS[:2])
        ),
        models=(),
    )
    owner = Principal(actor_type="user", actor_id=prefix, role="viewer")
    stale, managed = (item.spec for item in pack.datasets)
    try:
        space_id = seeder._space(factory, pack, owner)
        with factory() as session:
            seeder._bind(session, owner)
            for spec in (stale, managed):
                old = spec.model_copy(update={"space_id": space_id, "columns": spec.columns[:-1]})
                repository.save_dataset(session, old)
            session.get(TableAsset, managed.id).code_managed = True
            session.commit()
        assert seeder.ensure_assets(factory, space_id, pack, owner) == 1
        with factory() as session:
            seeder._bind(session, owner)
            assert repository.get_dataset(session, stale.id).columns == stale.columns
            assert repository.get_dataset(session, managed.id).columns == managed.columns[:-1]
        assert seeder.ensure_assets(factory, space_id, pack, owner) == 0
    finally:
        transaction.rollback()
        connection.close()
        engine.dispose()

    path = tmp_path / "old.parquet"
    pq.write_table(pa.table({c.column: [None] for c in stale.columns[:-1]}), path)
    assert not seeder._has_columns(path, stale)


def test_仓库之前播种的图表看板在首次部署前进回收站_仓库写的和别人建的不动() -> None:

    from dataclasses import replace
    from uuid import uuid4

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from db.report_models import LibraryEntry
    from modules.demo import seeder
    from modules.governance.tokens import Principal

    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(
        bind=connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    prefix = "demo_test_" + uuid4().hex[:12]
    owner = Principal(actor_type="user", actor_id=prefix, role="viewer")
    pack = next(s for s in SCENARIOS if s.key == "sales")
    try:
        space_id = seeder._space(factory, replace(pack, key=prefix), owner)
        rows = {
            "legacy": ("dashboard", owner.actor_id, False),
            "deployed": ("dashboard", owner.actor_id, True),
            "someone": ("chart", "someone-else", False),
            "folder": ("folder", owner.actor_id, False),
        }
        with factory() as session:
            for name, (kind, author, managed) in rows.items():
                session.add(
                    LibraryEntry(
                        id=f"{prefix}-{name}",
                        space_id=space_id,
                        kind=kind,
                        name=name,
                        code_managed=managed,
                        created_by=author,
                        updated_by=author,
                    )
                )
            session.flush()
            seeder._retire_legacy_reports(session, space_id, owner)
            gone = {n for n in rows if session.get(LibraryEntry, f"{prefix}-{n}").deleted_at}
        assert gone == {"legacy"}
    finally:
        transaction.rollback()
        connection.close()
        engine.dispose()
