from __future__ import annotations

from datetime import datetime, timedelta, timezone

from contracts.dataset import RetentionPolicy
from modules.data_platform.retention import VersionRecord, select_expired

NOW = datetime(2026, 9, 1, 12, 0, tzinfo=timezone.utc)
POLICY = RetentionPolicy(keep_all_days=7, keep_daily_days=90, keep_monthly_months=24)


def _version(days_ago: float, *, hour: int = 0, is_current: bool = False) -> VersionRecord:
    created = NOW - timedelta(days=days_ago)
    created = created.replace(hour=hour) if hour else created
    return VersionRecord(
        version_id=created.strftime("v%Y%m%dT%H%M%S"),
        created_at=created,
        is_current=is_current,
    )


def test_empty_input() -> None:
    assert select_expired([], POLICY, NOW) == []


def test_keeps_everything_within_keep_all_window() -> None:

    versions = [_version(d / 24) for d in range(0, 24 * 7, 6)]
    assert select_expired(versions, POLICY, NOW) == []


def test_keeps_only_last_version_per_day_after_all_window() -> None:

    versions = [
        _version(10, hour=3),
        _version(10, hour=9),
        _version(10, hour=21),
        _version(11, hour=8),
    ]
    expired = set(select_expired(versions, POLICY, NOW))
    kept = {v.version_id for v in versions} - expired

    assert _version(10, hour=21).version_id in kept
    assert _version(11, hour=8).version_id in kept
    assert _version(10, hour=3).version_id in expired
    assert _version(10, hour=9).version_id in expired


def test_keeps_only_last_version_per_month_after_daily_window() -> None:

    versions = [
        _version(100, hour=2),
        _version(100, hour=20),
        _version(101, hour=5),
        _version(130),
    ]
    expired = set(select_expired(versions, POLICY, NOW))
    kept = {v.version_id for v in versions} - expired

    assert len([v for v in kept if v.startswith("v2026")]) >= 1
    assert len(expired) >= 2


def test_expires_beyond_monthly_window() -> None:
    short = RetentionPolicy(keep_all_days=1, keep_daily_days=2, keep_monthly_months=1)
    versions = [_version(0.5), _version(400)]
    expired = select_expired(versions, short, NOW)
    assert expired == [_version(400).version_id]


def test_never_expires_current_version() -> None:

    short = RetentionPolicy(keep_all_days=0, keep_daily_days=0, keep_monthly_months=0)
    versions = [_version(0.1), _version(500, is_current=True)]
    assert _version(500, is_current=True).version_id not in select_expired(versions, short, NOW)


def test_never_expires_most_recent_version() -> None:

    short = RetentionPolicy(keep_all_days=0, keep_daily_days=0, keep_monthly_months=0)
    versions = [_version(300), _version(400), _version(500)]
    expired = select_expired(versions, short, NOW)
    assert _version(300).version_id not in expired, "最近的版本不应被删"
    assert len(expired) == 2


def test_single_version_is_always_kept() -> None:
    short = RetentionPolicy(keep_all_days=0, keep_daily_days=0, keep_monthly_months=0)
    assert select_expired([_version(9999)], short, NOW) == []


def test_hourly_sync_over_a_month_shrinks_dramatically() -> None:

    versions = [_version(hours / 24) for hours in range(24 * 60)]
    expired = set(select_expired(versions, POLICY, NOW))
    kept = len(versions) - len(expired)

    assert 200 <= kept <= 240, f"保留了 {kept} 个版本，超出预期区间"
    assert len(expired) > 1000
