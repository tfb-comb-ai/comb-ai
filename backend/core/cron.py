from __future__ import annotations

from apscheduler.triggers.base import BaseTrigger
from apscheduler.triggers.combining import OrTrigger
from apscheduler.triggers.cron import CronTrigger

_NAMES = ("sun", "mon", "tue", "wed", "thu", "fri", "sat")


class CronError(ValueError): ...


def _day(text: str) -> int:
    word = text.strip().lower()
    if word.isdigit():
        number = int(word)
        if not 0 <= number <= 7:
            raise CronError(f"星期只能是 0–7（0 和 7 都是周日）：{text}")
        return number
    if word[:3] in _NAMES and len(word) == 3:
        return _NAMES.index(word[:3])
    raise CronError(f"认不出的星期：{text}")


def _weekdays(field: str) -> str:

    if field == "*":
        return "*"
    days: set[int] = set()
    for item in field.split(","):
        base, _, step_text = item.partition("/")
        step = int(step_text) if step_text else 1
        if step_text and (not step_text.isdigit() or step < 1):
            raise CronError(f"步长不对：{item}")
        if base == "*":
            low, high = 0, 6
        elif "-" in base:
            left, right = base.split("-", 1)
            low, high = _day(left), _day(right)
            if low > high:
                raise CronError(f"星期范围要从小到大：{item}")
        else:
            low = _day(base)
            high = 7 if step_text else low
        days.update(day % 7 for day in range(low, high + 1, step))
    if not days:
        raise CronError(f"星期段是空的：{field}")

    order = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    return ",".join(name for name in order if _NAMES.index(name) in days)


def trigger(cron: str, timezone: str) -> BaseTrigger:

    fields = cron.split()
    if len(fields) != 5:
        raise CronError(f"cron 要写五段（分 时 日 月 星期）：{cron}")
    minute, hour, day, month, weekday = fields
    weekdays = _weekdays(weekday)
    try:
        if day != "*" and weekdays != "*":
            return OrTrigger(
                [
                    CronTrigger(minute=minute, hour=hour, day=day, month=month, timezone=timezone),
                    CronTrigger(
                        minute=minute,
                        hour=hour,
                        month=month,
                        day_of_week=weekdays,
                        timezone=timezone,
                    ),
                ]
            )
        return CronTrigger(
            minute=minute,
            hour=hour,
            day=day,
            month=month,
            day_of_week=weekdays,
            timezone=timezone,
        )
    except CronError:
        raise
    except ValueError as exc:
        raise CronError(f"cron 写法不对：{cron}（{exc}）") from exc
