from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from datetime import timezone as dt_timezone
from typing import Any
from zoneinfo import ZoneInfo

from modules.cube_gateway import versions


def normalize_plain_times(
    rows: list[dict[str, Any]],
    *,
    dimensions: Sequence[str],
    timezone: str,
    version: str | None,
) -> None:

    if not dimensions or timezone == "UTC":
        return
    if versions.behavior(version, "tesseract_view_raw_time_double_tz"):
        count = 2
    elif versions.behavior(version, "tesseract_view_raw_time_single_tz"):
        count = 1
    else:
        return
    zone = ZoneInfo(timezone)
    for row in rows:
        for member in dimensions:
            value = row.get(member)
            if not isinstance(value, str):
                continue
            moment = datetime.fromisoformat(value)
            for _ in range(count):
                moment = (
                    moment.replace(tzinfo=zone).astimezone(dt_timezone.utc).replace(tzinfo=None)
                )
            row[member] = moment.isoformat(timespec="milliseconds")
