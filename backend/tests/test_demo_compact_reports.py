from datetime import date

import pytest
import yaml

from contracts.report_library import ChartConfig
from modules.demo import (
    budget,
    develop,
    esg,
    finance,
    fund,
    investor,
    leasing,
    reports,
    sales,
    service,
)

TODAY = date(2026, 10, 8)


def documents(module):
    return [yaml.safe_load(item.content) for item in module.files(TODAY)]


@pytest.mark.parametrize(
    "module", [reports, sales, finance, leasing, budget, fund, develop, esg, service, investor]
)
def test_看板在九行桌面网格内完整布局且图块不重叠(module) -> None:
    for doc in documents(module):
        if doc["type"] != "dashboard":
            continue
        assert doc["settings"]["description"]
        tiles = doc["tiles"]
        assert tiles and all(tile["type"] == "saved_chart" for tile in tiles)
        assert max(tile["y"] + tile["h"] for tile in tiles) <= 9
        for index, tile in enumerate(tiles):
            assert 0 <= tile["x"] < tile["x"] + tile["w"] <= 36
            assert tile["y"] >= 0 and tile["h"] >= 2
            for other in tiles[index + 1 :]:
                assert (
                    tile["x"] + tile["w"] <= other["x"]
                    or other["x"] + other["w"] <= tile["x"]
                    or tile["y"] + tile["h"] <= other["y"]
                    or other["y"] + other["h"] <= tile["y"]
                ), (doc["name"], tile["uuid"], other["uuid"])


@pytest.mark.parametrize(
    "module", [reports, sales, finance, leasing, budget, fund, develop, esg, service, investor]
)
def test_所有图表有明确数值格式且日期按粒度显示(module) -> None:
    for doc in documents(module):
        if doc["type"] != "chart":
            continue
        ChartConfig.model_validate(doc["config"])
        query = doc["config"]["metricQuery"]
        overrides = query["metricOverrides"]
        assert set(overrides) == set(query["metrics"])
        for override in overrides.values():
            format_ = override["formatOptions"]
            assert format_["type"] in {"number", "percent", "id"}
            assert isinstance(format_.get("round"), int)
            assert format_["round"] <= 4
            assert format_.get("compact") not in {"auto", "autoZh"}
        for field in query["dimensions"]:
            if field.endswith(("_month", "_day")):
                format_ = query["dimensionOverrides"][field]["formatOptions"]
                assert format_["type"] == "date"
                assert format_["timeInterval"] == ("MONTH" if field.endswith("_month") else "DAY")
        if doc["config"]["chartConfig"]["type"] == "big_number":
            assert not doc["config"]["chartConfig"]["config"]["showBigNumberLabel"]


def test_金额率数量和净值分别保留业务单位与精度() -> None:
    docs = {
        doc["name"]: doc
        for module in (reports, sales, finance)
        for doc in documents(module)
        if doc["type"] == "chart"
    }

    def format_(name, member):
        doc = docs[name]
        return doc["config"]["metricQuery"]["metricOverrides"][reports.fid(doc["view"], member)][
            "formatOptions"
        ]

    assert format_("总市值", "market_value_total") == {
        "type": "number",
        "round": 2,
        "compact": "baiwan",
        "suffix": "元",
    }
    assert format_("净销售收入", "net_revenue")["compact"] == "wan"
    assert format_("销售毛利率", "gross_margin") == {"type": "percent", "round": 2}
    assert format_("成交订单", "order_count") == {
        "type": "number",
        "round": 0,
        "suffix": "单",
    }
    assert format_("组合净值走势", "nav_avg") == {"type": "number", "round": 4}


def test_持仓分析公开管理人和区域多跳维度() -> None:
    doc = next(doc for doc in documents(reports) if doc["name"] == "组合持仓盈亏")
    assert doc["config"]["metricQuery"]["dimensions"] == [
        reports.fid(reports.VAL, member) for member in ("region_name", "manager_name", "portfolio")
    ]


def test_公共图表构造器保留非内置模型的原查询和自定义格式() -> None:
    q = reports.query("custom_view", "custom_model", ["category"], ["total"])
    q["metricOverrides"] = {
        reports.fid("custom_view", "total"): {
            "formatOptions": {"type": "currency", "currency": "USD", "round": 2}
        }
    }
    doc = yaml.safe_load(
        reports.chart(
            "自定义图表",
            "自定义文件夹",
            "custom_model",
            "custom_view",
            q,
            {"type": "table", "config": {}},
        ).content
    )
    assert doc["config"]["metricQuery"] == q
    assert "dimensionOverrides" not in q


def test_紧凑笛卡尔图保留绘图空间及原始序列编码() -> None:
    config = reports.cartesian(reports.VAL, "asset_class", ["market_value_total", "cost_total"])
    echarts = config["config"]["eChartsConfig"]
    assert echarts["grid"] == {
        "containLabel": True,
        "top": "28px",
        "bottom": "20px",
        "left": "0px",
        "right": "20px",
    }
    assert echarts["axisLabelFontSize"] == echarts["axisTitleFontSize"] == 13
    assert echarts["series"] == [
        {
            "type": "bar",
            "encode": {
                "xRef": {"field": reports.fid(reports.VAL, "asset_class")},
                "yRef": {"field": reports.fid(reports.VAL, member)},
            },
        }
        for member in ("market_value_total", "cost_total")
    ]
