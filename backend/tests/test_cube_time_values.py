from __future__ import annotations

import pytest

from modules.cube_gateway import versions
from modules.cube_gateway.time_values import normalize_plain_times, shifted_by_cube


@pytest.mark.parametrize(
    ("version", "returned"),
    [("1.7.8", "2026-01-01T16:00:00.000"), ("1.7.50", "2026-01-01T08:00:00.000")],
)
def test_只还原选中的普通时间_粒度与数值空值保持原样(version, returned):
    rows = [
        {
            "report.day": returned,
            "report.month.month": "2026-01-01T00:00:00.000",
            "report.null": None,
            "report.number": 42,
        }
    ]
    normalize_plain_times(
        rows,
        dimensions=["report.day", "report.null", "report.number", "report.missing"],
        timezone="Asia/Shanghai",
        version=version,
    )
    assert rows == [
        {
            "report.day": "2026-01-01T00:00:00.000",
            "report.month.month": "2026-01-01T00:00:00.000",
            "report.null": None,
            "report.number": 42,
        }
    ]


def test_UTC无需转换_也不解析非日期字面值():
    rows = [{"report.day": "not-a-timestamp"}]
    normalize_plain_times(rows, dimensions=["report.day"], timezone="UTC", version="1.7.50")
    assert rows == [{"report.day": "not-a-timestamp"}]


def test_已关闭所有时间补偿的版本保持原值(monkeypatch):
    fixed = versions.get("1.7.8").model_copy(update={"version": "2.0.0", "behavior": {}})
    monkeypatch.setattr(versions, "load", lambda: (fixed,))
    rows = [{"report.day": "2026-01-01T00:00:00.000"}]
    normalize_plain_times(
        rows, dimensions=["report.day"], timezone="Asia/Shanghai", version="2.0.0"
    )
    assert rows == [{"report.day": "2026-01-01T00:00:00.000"}]


def test_响应缺dbType按通用写法撤并告警_缺external当不是(caplog):

    with caplog.at_level("WARNING", logger="modules.cube_gateway.time_values"):
        assert shifted_by_cube({"data": []}) is True
    assert "dbType" in caplog.text
    caplog.clear()
    assert shifted_by_cube({"dbType": "clickhouse"}) is False
    assert shifted_by_cube({"dbType": "clickhouse", "external": True}) is True
    assert shifted_by_cube({"dbType": "postgres"}) is True
    assert caplog.text == ""
