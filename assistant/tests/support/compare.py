from __future__ import annotations

COMPARE_ARGS = {
    "model_id": "valuation",
    "view": "v",
    "measure": "v.amount",
    "dimensions": ["v.region"],
    "time_dimension": "v.date",
    "current": {"start": "2026-10-01", "end": "2026-10-31"},
    "previous": {"start": "2026-09-01", "end": "2026-09-30"},
}

COMPILED = {
    "model_id": "valuation",
    "view": "v",
    "query": {
        "measures": ["v.x_cur", "v.x_prev"],
        "dimensions": ["v.region"],
        "timeDimensions": [{"dimension": "v.date", "dateRange": ["2026-09-01", "2026-10-31"]}],
        "limit": 100,
    },
    "overlay": {
        "measures": [
            {"name": "x_cur", "label": "本期", "aggregation": "sum", "source": "amount"},
            {"name": "x_prev", "label": "对比期", "aggregation": "sum", "source": "amount"},
        ]
    },
    "post": {
        "calculations": [
            {
                "name": "x_c0",
                "label": "差值",
                "sql": '"v.x_cur" - "v.x_prev"',
                "whole_column": False,
            },
            {"name": "x_c3", "label": "差值绝对值", "sql": 'abs("x_c0")', "whole_column": False},
        ],
        "order": [["x_c3", "desc"]],
    },
}

COMPARE_RESULT = {
    "data": [
        {"v.region": "华东", "v.x_cur": "13.5", "v.x_prev": "10.5", "x_c0": "3.0", "x_c3": "3.0"},
        {"v.region": "华北", "v.x_cur": "5.5", "v.x_prev": "6.5", "x_c0": "-1.0", "x_c3": "1.0"},
    ],
    "annotation": {
        "measures": {"v.x_cur": {"type": "number"}, "v.x_prev": {"type": "number"}},
        "dimensions": {"v.region": {"type": "string"}},
    },
    "release_id": "r1",
    "snapshot_set_id": "s1",
    "request": COMPILED,
    "notes": [],
}
