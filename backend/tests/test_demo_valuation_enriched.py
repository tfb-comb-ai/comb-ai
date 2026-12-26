from datetime import date
from decimal import Decimal

import duckdb
import pytest

from modules.demo import data, definitions
from modules.semantic_models.checks import check_native

TODAY = date(2026, 10, 1)


@pytest.mark.parametrize("fact", ["valuation", "trade", "nav"])
def test_组合和经理关联不放大事实金额且地区分区完整(fact: str) -> None:
    datasets = {item.spec.id: item for item in definitions.DATASETS}
    assert {"demo_portfolio", "demo_investment_manager"} <= datasets.keys()
    connection = duckdb.connect()
    try:
        for name in ("asset", "portfolio", "investment_manager", fact):
            item = datasets[f"demo_{name}"]
            columns = []
            for column in item.spec.columns:
                kind = {
                    "string": "VARCHAR",
                    "integer": "BIGINT",
                    "boolean": "BOOLEAN",
                    "date": "DATE",
                }.get(column.type, f"DECIMAL({column.precision}, {column.scale})")
                columns.append(f'"{column.column}" {kind}')
            connection.execute(f'CREATE TABLE "{name}" ({", ".join(columns)})')
            rows = item.rows(TODAY)
            placeholders = ", ".join("?" for _ in item.spec.columns)
            connection.executemany(
                f'INSERT INTO "{name}" VALUES ({placeholders})',
                [[row[column.column] for column in item.spec.columns] for row in rows],
            )
        column = {"valuation": "market_value", "trade": "amount", "nav": "aum"}[fact]
        join = (
            "JOIN asset a ON f.asset_id = a.asset_id JOIN portfolio p ON a.portfolio = p.portfolio"
            if fact == "valuation"
            else "JOIN portfolio p ON f.portfolio = p.portfolio"
        )
        count, amount = connection.execute(
            f'SELECT COUNT(*), SUM("{column}") FROM "{fact}"'
        ).fetchone()
        grouped = connection.execute(
            f'SELECT p.region_id, COUNT(*), SUM(f."{column}") FROM "{fact}" f '
            f"{join} JOIN investment_manager m ON p.manager_id = m.manager_id "
            "GROUP BY p.region_id ORDER BY p.region_id"
        ).fetchall()
        assert [row[0] for row in grouped] == ["R_EAST", "R_NORTH", "R_SOUTH"]
        assert sum(row[1] for row in grouped) == count
        assert sum((row[2] for row in grouped), Decimal(0)) == amount
        assert all(row[2] > 0 for row in grouped)
    finally:
        connection.close()


def test_发行人与交易对手维表覆盖全部事实引用且主键唯一() -> None:
    datasets = {item.spec.id: item for item in definitions.DATASETS}
    assert {"demo_issuer", "demo_counterparty"} <= datasets.keys()
    issuers = datasets["demo_issuer"].rows(TODAY)
    counterparties = datasets["demo_counterparty"].rows(TODAY)
    assert len({row["issuer"] for row in issuers}) == len(issuers)
    assert len({row["counterparty"] for row in counterparties}) == len(counterparties)
    assert {row["issuer"] for row in data.assets()} <= {row["issuer"] for row in issuers}
    assert {row["counterparty"] for row in data.trades(TODAY)} <= {
        row["counterparty"] for row in counterparties
    }


@pytest.mark.parametrize("model", definitions.MODELS, ids=lambda model: model.id)
def test_每个模型公开地区与经理且权限维度可从事实沿多对一访问(model) -> None:
    specs = {item.spec.id: item.spec for item in definitions.DATASETS}
    assert not check_native(
        model.native,
        set(model.bindings),
        {name: specs[binding.dataset_id] for name, binding in model.bindings.items()},
    )
    cubes = {cube["name"]: cube for cube in model.native["cubes"]}
    assert "portfolio" in cubes and "investment_manager" in cubes
    assert model.bindings["portfolio"].dataset_id == "demo_portfolio"
    assert "region_id" in {member["name"] for member in cubes["portfolio"]["dimensions"]}
    paths = {
        reference["join_path"]: {
            member if isinstance(member, str) else member.get("alias", member["name"])
            for member in reference["includes"]
        }
        for reference in model.native["views"][0]["cubes"]
    }
    assert any("region_id" in members and "region_name" in members for members in paths.values())
    assert any(path.endswith(".portfolio.investment_manager") for path in paths)
    assert any("manager_name" in members and "team" in members for members in paths.values())
    for path in paths:
        names = path.split(".")
        for source, target in zip(names, names[1:], strict=False):
            joins = {join["name"]: join for join in cubes[source].get("joins", [])}
            assert joins[target]["relationship"] == "many_to_one"


@pytest.mark.parametrize("model", definitions.MODELS, ids=lambda model: model.id)
def test_关联目标不能被同名维度遮蔽导致多跳路径编译失败(model) -> None:
    for cube in model.native["cubes"]:
        members = {dimension["name"] for dimension in cube.get("dimensions", [])}
        targets = {join["name"] for join in cube.get("joins", [])}
        assert not members & targets, (model.id, cube["name"], members & targets)


@pytest.mark.parametrize(
    ("model", "cube_name", "internal", "public"),
    [
        (definitions.VALUATION_MODEL, "asset", "portfolio_code", "portfolio"),
        (definitions.VALUATION_MODEL, "asset", "issuer_name", "issuer"),
        (definitions.TRADING_MODEL, "trade", "portfolio_code", "portfolio"),
        (definitions.TRADING_MODEL, "trade", "counterparty_name", "counterparty"),
        (definitions.NAV_MODEL, "nav", "portfolio_code", "portfolio"),
    ],
)
def test_旧报表字段经视图别名继续引用原物理列(model, cube_name, internal, public) -> None:
    cube = next(cube for cube in model.native["cubes"] if cube["name"] == cube_name)
    dimensions = {dimension["name"]: dimension for dimension in cube["dimensions"]}
    assert internal in dimensions
    assert dimensions[internal]["sql"] == f'{{CUBE}}."{public}"'
    assert any(
        include == {"name": internal, "alias": public}
        for part in model.native["views"][0]["cubes"]
        if part["join_path"].split(".")[-1] == cube_name
        for include in part["includes"]
    )
