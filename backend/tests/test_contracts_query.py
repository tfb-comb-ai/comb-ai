from __future__ import annotations

import json
from decimal import Decimal

import pytest
from pydantic import BaseModel, ValidationError

from contracts.common import DecimalStr
from contracts.query import NativeQueryRequest


class _Money(BaseModel):
    amount: DecimalStr


def test_decimal_serialized_as_string_without_precision_loss() -> None:

    m = _Money(amount=Decimal("123456789.123456789"))
    payload = json.loads(m.model_dump_json())

    assert isinstance(payload["amount"], str)
    assert payload["amount"] == "123456789.123456789"

    assert isinstance(m.amount, Decimal)


def test_decimal_survives_roundtrip() -> None:
    original = Decimal("0.1") + Decimal("0.2")
    restored = _Money.model_validate_json(_Money(amount=original).model_dump_json()).amount
    assert restored == Decimal("0.3")


def test_replacement_contract_is_native_cube_json_and_keeps_exact_filter_values() -> None:
    request = NativeQueryRequest.model_validate(
        {
            "model_id": "valuation",
            "release_id": "release-1",
            "snapshot_set_id": "a" * 64,
            "view": "valuation_report",
            "query": {
                "measures": ["valuation_report.revenue"],
                "dimensions": ["valuation_report.region"],
                "timeDimensions": [
                    {
                        "dimension": "valuation_report.report_date",
                        "granularity": "month",
                        "dateRange": ["2026-01-01", "2026-12-31"],
                    }
                ],
                "filters": [
                    {
                        "member": "valuation_report.revenue",
                        "operator": "equals",
                        "values": ["9007199254740993.123456"],
                    }
                ],
                "order": [["valuation_report.region", "asc"]],
                "limit": 1000,
            },
        }
    )

    payload = request.model_dump(mode="json", by_alias=True)
    assert payload["query"]["timeDimensions"][0]["dateRange"] == [
        "2026-01-01",
        "2026-12-31",
    ]
    assert payload["query"]["filters"][0]["values"] == ["9007199254740993.123456"]


@pytest.mark.parametrize(
    "payload",
    [
        {"metrics": ["revenue"]},
        {
            "model_id": "valuation",
            "view": "report",
            "query": {"measures": ["report.revenue"], "securityContext": {"tenant": "x"}},
        },
        {
            "model_id": "valuation",
            "view": "report",
            "query": {"measures": ["report.revenue"], "renewQuery": True},
        },
    ],
)
def test_replacement_contract_rejects_old_or_trusted_context_fields(payload: dict) -> None:
    with pytest.raises(ValidationError):
        NativeQueryRequest.model_validate(payload)


@pytest.mark.parametrize(
    "condition",
    [
        {"member": "report.region", "operator": "equals", "values": []},
        {"member": "report.region", "operator": "set", "values": ["x"]},
        {"and": []},
        {"and": [{"member": "report.region", "operator": "equals", "values": ["x"]}], "or": []},
    ],
)
def test_replacement_contract_rejects_ambiguous_filters(condition: dict) -> None:
    with pytest.raises(ValidationError):
        NativeQueryRequest.model_validate(
            {
                "model_id": "valuation",
                "view": "report",
                "query": {"measures": ["report.revenue"], "filters": [condition]},
            }
        )


def test_date_filter_operators_cube_supports():

    from contracts.query import CubeFilter

    for operator in ("notInDateRange", "beforeOrOnDate", "afterOrOnDate"):
        CubeFilter.model_validate(
            {"member": "v.d", "operator": operator, "values": ["2026-01-01T00:00:00.000"]}
        )


def _query(**query: object) -> dict:
    return NativeQueryRequest.model_validate(
        {
            "model_id": "valuation",
            "view": "report",
            "query": {"measures": ["report.revenue"], **query},
        }
    ).query.model_dump(mode="json", by_alias=True, exclude_none=True)


@pytest.mark.parametrize("operator", ["in", "notIn", "notStartsWith", "notEndsWith", "onTheDate"])
def test_cube_operators_we_did_not_accept_before(operator: str) -> None:
    filters = _query(filters=[{"member": "report.region", "operator": operator, "values": ["x"]}])
    assert filters["filters"] == [
        {"member": "report.region", "operator": operator, "values": ["x"]}
    ]


def test_measure_filter_takes_no_values() -> None:
    assert _query(filters=[{"member": "report.revenue", "operator": "measureFilter"}])[
        "filters"
    ] == [{"member": "report.revenue", "operator": "measureFilter"}]
    with pytest.raises(ValidationError):
        _query(filters=[{"member": "report.revenue", "operator": "measureFilter", "values": ["1"]}])


def test_number_and_boolean_values_become_strings_like_cube_does() -> None:

    got = _query(
        filters=[{"member": "report.revenue", "operator": "gt", "values": [100, 2.5, True]}]
    )
    assert got["filters"][0]["values"] == ["100", "2.5", "true"]
    with pytest.raises(ValidationError):
        _query(filters=[{"member": "report.region", "operator": "equals", "values": [None]}])


def test_dimension_is_accepted_as_cube_old_spelling_of_member() -> None:
    got = _query(filters=[{"dimension": "report.region", "operator": "equals", "values": ["CN"]}])
    assert got["filters"][0]["member"] == "report.region"
    with pytest.raises(ValidationError):
        _query(
            filters=[{"dimension": "report.region", "member": "report.region", "operator": "set"}]
        )


def test_order_object_spelling_and_cache_options() -> None:
    got = _query(order={"report.revenue": "desc"}, cacheMode="no-cache", cache="stale-if-slow")
    assert got["order"] == [["report.revenue", "desc"]]
    assert "cache" not in got and "cacheMode" not in got


def test_single_date_range_means_that_day() -> None:
    got = _query(timeDimensions=[{"dimension": "report.day", "dateRange": ["2026-11-01"]}])
    assert got["timeDimensions"][0]["dateRange"] == ["2026-11-01", "2026-11-01"]


def test_timezone_offset_total_and_old_queries_serialize_unchanged() -> None:
    got = _query(timezone="America/New_York", offset=20, total=True)
    assert (got["timezone"], got["offset"], got["total"]) == ("America/New_York", 20, True)
    with pytest.raises(ValidationError):
        _query(timezone="Mars/Olympus")

    assert set(_query()) == {
        "measures",
        "dimensions",
        "timeDimensions",
        "segments",
        "filters",
        "order",
        "limit",
    }


def test_response_format_is_accepted_and_never_reaches_cube() -> None:

    from modules.cube_gateway.query import validated_query

    for fmt in ("default", "compact", "columnar"):
        assert _query(responseFormat=fmt)["responseFormat"] == fmt
    with pytest.raises(ValidationError):
        _query(responseFormat="arrow")
    request = NativeQueryRequest.model_validate(
        {
            "model_id": "valuation",
            "view": "report",
            "query": {"measures": ["report.revenue"], "responseFormat": "compact"},
        }
    )
    meta = {"cubes": [{"name": "report", "measures": [{"name": "report.revenue"}]}]}
    assert "responseFormat" not in validated_query(request, meta)

    assert "responseFormat" not in NativeQueryRequest.model_validate(
        {"model_id": "valuation", "view": "report", "query": {"measures": ["report.revenue"]}}
    ).query.model_dump(by_alias=True)


def test_compare_shape_only_with_compare_date_range() -> None:
    spans = [["2026-10-01", "2026-10-31"], ["2025-10-01", "2025-10-31"]]
    got = _query(
        compareShape="cube",
        timeDimensions=[{"dimension": "report.day", "compareDateRange": spans}],
    )
    assert got["compareShape"] == "cube"
    with pytest.raises(ValidationError, match="compareShape"):
        _query(compareShape="cube")
    with pytest.raises(ValidationError):
        _query(
            compareShape="rows",
            timeDimensions=[{"dimension": "report.day", "compareDateRange": spans}],
        )


def test_measure_filter_on_a_dimension_is_rejected_with_a_reason() -> None:
    from contracts.errors import InvalidQueryError
    from modules.cube_gateway.query import validated_query

    metadata = {
        "cubes": [
            {
                "name": "report",
                "measures": [{"name": "report.revenue"}],
                "dimensions": [{"name": "report.region"}],
            }
        ]
    }

    def request(member: str) -> NativeQueryRequest:
        return NativeQueryRequest.model_validate(
            {
                "model_id": "valuation",
                "view": "report",
                "query": {
                    "measures": ["report.revenue"],
                    "filters": [{"member": member, "operator": "measureFilter"}],
                },
            }
        )

    assert validated_query(request("report.revenue"), metadata)["filters"] == [
        {"member": "report.revenue", "operator": "measureFilter"}
    ]
    with pytest.raises(InvalidQueryError, match="measureFilter 只能用在度量上"):
        validated_query(request("report.region"), metadata)
