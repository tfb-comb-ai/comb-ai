from datetime import date
from decimal import Decimal, localcontext

from modules.demo import data


def test_大额持仓成本与市值保留精度(monkeypatch):
    class FixedRandom:
        def __init__(self, seed):
            self.calls = 0

        def randint(self, low, high):
            self.calls += 1
            return 123456789012345679 if self.calls == 1 else 5

        def gauss(self, mean, vol):
            return 0

    monkeypatch.setattr(data.random, "Random", FixedRandom)
    monkeypatch.setattr(
        data,
        "assets",
        lambda: [{"asset_id": "EXACT", "asset_class": "基金", "currency": "CNY"}],
    )
    with localcontext() as context:
        context.prec = 50
        rows = data.valuations(date(2026, 10, 1))
        expected = Decimal("12345678901234567900000.000000")
        assert len(rows) == 12
        assert all(
            row["cost"] == row["book_value"] == row["market_value"] == expected for row in rows
        )
        assert all(row["unrealized_pnl"] == Decimal(0) for row in rows)
