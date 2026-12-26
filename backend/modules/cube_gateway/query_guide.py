from __future__ import annotations

import re

from contracts.query import NATIVE_MAX_LIMIT, UNGROUPED_MAX_ROWS

COMPARE_METHOD = (
    "How to attribute: first run without dimensions to confirm how much the total changed; then "
    "split by each candidate dimension to see where the difference concentrates; drill down at "
    "most one more level (filter to the largest member from the previous step and split by "
    "another dimension). Data shows where a change is concentrated, not why: do not claim "
    "causes; ask the user for business context."
)

SECTIONS: dict[str, str] = {
    "members": (
        "## Members\n"
        "Write every member as view.member, with the view given in `view` (e.g. view "
        '"sales_overview", measure "sales_overview.amount"). Member names come only from '
        "cube_get_metadata or metric_search; never guess them. measures are aggregated numbers; "
        "dimensions group the rows. A query needs at least one measure, dimension or time "
        "dimension, and the same member may not appear twice in one list."
    ),
    "time": (
        "## Time\n"
        "Time goes in query.timeDimensions, not in dimensions: "
        '{"dimension": "v.order_date", "granularity": "month", '
        '"dateRange": ["2026-01-01", "2026-03-31"]}.\n'
        "- granularity: day, week, month, quarter or year (hour / minute when the data has "
        "times). With granularity you get one row per period; the result column is "
        "v.order_date.month. Without granularity the entry only filters by dateRange and adds "
        "no column.\n"
        "- dateRange: absolute dates, both ends inclusive; one date means that day. Do not write "
        'relative phrases like "last month": work out the dates (use cube_profile when you do '
        "not know how recent the data is).\n"
        "- Do not also put the time dimension in dimensions; to filter by time without grouping, "
        "omit granularity.\n"
        "- compareDateRange: 2-8 [start, end] ranges instead of dateRange, no granularity; "
        "one column per period. For explaining a change use cube_compare instead."
    ),
    "filters": (
        "## Filters\n"
        "query.filters is a list; all entries must hold (AND). One condition: "
        '{"member": "v.region", "operator": "equals", "values": ["East"]}.\n'
        "- Operators: equals / notEquals (several values = any of them; in / notIn are the same), "
        "contains / notContains, startsWith / endsWith, gt / gte / lt / lte (one value), "
        "set / notSet (no values: is / is not empty), inDateRange / notInDateRange "
        "([start, end]), beforeDate / afterDate (one date).\n"
        "- values are strings; numbers may be written as numbers. Look up real values with "
        "cube_values instead of guessing their spelling.\n"
        "- A filter on a measure applies after aggregation (e.g. amount gt 1000 keeps groups "
        "whose total exceeds 1000).\n"
        '- OR / nesting: {"or": [cond, cond]} or {"and": [...]}, with no member / operator '
        "on the same object; groups can nest: "
        '{"or": [{"member": "v.region", "operator": "equals", "values": ["East"]}, '
        '{"and": [{"member": "v.region", "operator": "equals", "values": ["West"]}, '
        '{"member": "v.amount", "operator": "gt", "values": ["100"]}]}]}.'
    ),
    "order": (
        "## Order, limit and paging\n"
        '- order: [["v.amount", "desc"], ["v.region", "asc"]] or {"v.amount": "desc"}; each '
        "member at most once. To sort by time use the time dimension's name (without the "
        "granularity suffix).\n"
        f"- limit: rows to return, default 1000, at most {NATIVE_MAX_LIMIT}. For top N, order "
        "by the measure and set limit N.\n"
        "- Paging: when the result has next_cursor, call again with the same arguments plus "
        "cursor = next_cursor (or set query.offset). total=true adds the total row count.\n"
        f"- ungrouped=true returns raw rows instead of aggregates (needs export permission, at "
        f"most {UNGROUPED_MAX_ROWS} rows).\n"
        '- timezone: an IANA name such as "Asia/Shanghai"; omitted = the model\'s timezone.'
    ),
    "compare": ("## Explaining a change (cube_compare)\n" + COMPARE_METHOD),
    "errors": (
        "## Common mistakes\n"
        "- Member without the view prefix, or a member from another view: use view.member from "
        "the same view.\n"
        "- A time dimension with granularity put in dimensions: it belongs in timeDimensions.\n"
        "- Relative dates in dateRange: write absolute dates.\n"
        "- Two queries subtracted by hand to compare periods: use cube_compare.\n"
        "- Recomputing or rounding amounts: they are decimal strings, copy them as is.\n"
        "- Not sure a query is right: check it with cube_validate_query (compiles, returns "
        "errors with the closest member names, runs nothing)."
    ),
}


_KEYWORDS: dict[str, re.Pattern[str]] = {
    "members": re.compile(r"not found|not visible|closest|不存在|最接近|输出成员|不能重复", re.I),
    "time": re.compile(
        r"\b(timedimensions?|granularity|daterange|comparedaterange)\b|时间|日期", re.I
    ),
    "filters": re.compile(r"\b(filters?|operator|values)\b|and/or|筛选", re.I),
    "order": re.compile(r"\b(order|limit|offset|cursor|ungrouped|timezone)\b|排序|时区", re.I),
}
POINTER = " For query syntax, call cube_get_metadata with guide=true."


def full() -> str:
    return "\n\n".join(SECTIONS.values())


def for_error(message: str) -> str:

    keys = [key for key, pattern in _KEYWORDS.items() if pattern.search(message)][:2]
    if not keys:
        return POINTER
    return "\n\n" + "\n\n".join(SECTIONS[key] for key in keys)
