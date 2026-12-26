from __future__ import annotations

from contracts.query import NativeQueryRequest
from modules.cube_gateway import view_access
from modules.cube_gateway.execution import _as_executed

MODEL = {
    "views": [
        {
            "name": "v",
            "access_policy": [
                {
                    "group": "dag_m",
                    "member_level": {"includes": "*", "excludes": ["k"]},
                    "member_masking": {"includes": ["k"]},
                },
                {"group": "dag_full", "member_level": {"includes": "*"}},
            ],
        }
    ]
}


def test_masked_members_follow_the_cube_rule() -> None:
    assert view_access.masked_members(MODEL, ["user", "dag_m"]) == {"v.k"}

    assert view_access.masked_members(MODEL, ["dag_m", "dag_full"]) == set()
    assert view_access.masked_members(MODEL, ["user"]) == set()


def test_no_order_is_added_for_masked_dimensions() -> None:
    q = {"measures": ["v.n"], "dimensions": ["v.k", "v.x"]}
    request = NativeQueryRequest(model_id="m", view="v", query=q)
    query = dict(q)
    _as_executed(query, request, None, "UTC", {"v.k"})
    assert query["order"] == [["v.x", "asc"]]
    unmasked = dict(q)
    _as_executed(unmasked, request, None, "UTC")
    assert unmasked["order"] == [["v.k", "asc"], ["v.x", "asc"]]


def test_callers_own_order_on_masked_field_is_kept() -> None:

    q = {"measures": ["v.n"], "dimensions": ["v.k", "v.x"], "order": [["v.k", "desc"]]}
    request = NativeQueryRequest(model_id="m", view="v", query=q)
    query = dict(q)
    _as_executed(query, request, None, "UTC", {"v.k"})
    assert query["order"] == [["v.k", "desc"], ["v.x", "asc"]]
