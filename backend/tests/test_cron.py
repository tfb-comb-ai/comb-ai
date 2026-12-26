from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest

from core.cron import CronError, trigger

UTC = timezone.utc
START = datetime(2026, 11, 22, 0, 0, tzinfo=UTC)


def fires(cron: str, count: int = 7, zone: str = "UTC") -> list[str]:
    t = trigger(cron, zone)
    out, at = [], START
    for _ in range(count):
        at = t.get_next_fire_time(None, at + timedelta(seconds=1))
        out.append(at.strftime("%a %d"))
    return out


@pytest.mark.parametrize(
    ("cron", "days"),
    [
        ("0 6 * * 1", {"Mon"}),
        ("0 6 * * 0", {"Sun"}),
        ("0 6 * * 7", {"Sun"}),
        ("0 6 * * 1-5", {"Mon", "Tue", "Wed", "Thu", "Fri"}),
        ("0 6 * * 0,6", {"Sat", "Sun"}),
        ("0 6 * * */2", {"Sun", "Tue", "Thu", "Sat"}),
        ("0 6 * * 1-7/2", {"Mon", "Wed", "Fri", "Sun"}),
        ("0 6 * * mon,FRI", {"Mon", "Fri"}),
        ("0 6 * * mon-wed", {"Mon", "Tue", "Wed"}),
        ("0 6 * * 5-7", {"Fri", "Sat", "Sun"}),
    ],
)
def test_星期按标准写法(cron: str, days: set[str]) -> None:
    assert {f.split()[0] for f in fires(cron, 14)} == days


def test_每天的不受影响() -> None:
    assert fires("30 2 * * *", 3) == ["Sun 22", "Mon 23", "Tue 24"]


def test_几号和星期几都写了是或() -> None:

    assert fires("0 0 1 * 3", 4) == ["Wed 25", "Tue 01", "Wed 02", "Wed 09"]


def test_时区() -> None:
    t = trigger("0 2 * * 1", "Asia/Shanghai")
    at = t.get_next_fire_time(None, START)
    assert at.astimezone(UTC) == datetime(2026, 11, 22, 18, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    "cron", ["0 6 * * 8", "0 6 * * 5-1", "0 6 * * xyz", "0 6 * *", "a b c d e"]
)
def test_写法不对报错(cron: str) -> None:
    with pytest.raises(CronError):
        trigger(cron, "UTC")
