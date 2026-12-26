from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from contracts.dataset import RetentionPolicy


@dataclass(frozen=True)
class VersionRecord:
    version_id: str
    created_at: datetime
    is_current: bool


def select_expired(
    versions: list[VersionRecord],
    policy: RetentionPolicy,
    now: datetime,
) -> list[str]:

    if not versions:
        return []

    ordered = sorted(versions, key=lambda v: v.created_at, reverse=True)
    protected = {v.version_id for v in ordered if v.is_current}
    protected.add(ordered[0].version_id)

    all_cutoff = now - timedelta(days=policy.keep_all_days)
    daily_cutoff = now - timedelta(days=policy.keep_daily_days)
    monthly_cutoff = _months_ago(now, policy.keep_monthly_months)

    keep: set[str] = set(protected)
    daily_seen: set[str] = set()
    monthly_seen: set[str] = set()

    for version in ordered:
        created = version.created_at
        if created >= all_cutoff:
            keep.add(version.version_id)
        elif created >= daily_cutoff:
            day = created.strftime("%Y-%m-%d")
            if day not in daily_seen:
                daily_seen.add(day)
                keep.add(version.version_id)
        elif created >= monthly_cutoff:
            month = created.strftime("%Y-%m")
            if month not in monthly_seen:
                monthly_seen.add(month)
                keep.add(version.version_id)

    return [v.version_id for v in ordered if v.version_id not in keep]


def _months_ago(moment: datetime, months: int) -> datetime:

    total = moment.year * 12 + (moment.month - 1) - months
    year, month = divmod(total, 12)
    day = min(moment.day, _days_in_month(year, month + 1))
    return moment.replace(year=year, month=month + 1, day=day)


def _days_in_month(year: int, month: int) -> int:
    if month == 2:
        leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
        return 29 if leap else 28
    return 30 if month in {4, 6, 9, 11} else 31
