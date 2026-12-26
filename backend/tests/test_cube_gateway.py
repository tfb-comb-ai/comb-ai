import pytest

from contracts.errors import InvalidQueryError
from contracts.query import NativeQueryRequest
from modules.cube_gateway.query import validated_query


def _request(**query):
    return NativeQueryRequest(
        model_id="valuation",
        view="report",
        query={"measures": ["report.revenue"], **query},
    )


def _metadata():
    return {
        "cubes": [
            {
                "name": "report",
                "measures": [
                    {"name": "report.revenue", "isVisible": True},
                    {"name": "report.secret", "isVisible": False},
                ],
                "dimensions": [
                    {"name": "report.region", "isVisible": True},
                    {"name": "report.report_date", "type": "time", "isVisible": True},
                    {"name": "report.__shuzi_snapshot_id", "isVisible": True},
                ],
                "segments": [{"name": "report.closed", "isVisible": True}],
            }
        ]
    }


def test_validated_query_keeps_native_shape_and_exact_values():
    result = validated_query(
        _request(
            dimensions=["report.region"],
            filters=[
                {
                    "member": "report.revenue",
                    "operator": "equals",
                    "values": ["9007199254740993.123456"],
                }
            ],
            order=[["report.region", "asc"]],
        ),
        _metadata(),
    )
    assert result["filters"][0]["values"] == ["9007199254740993.123456"]
    assert result["order"] == [["report.region", "asc"]]


@pytest.mark.parametrize(
    "query",
    [
        {"measures": ["report.secret"]},
        {"dimensions": ["other.region"]},
        {"dimensions": ["report.__shuzi_snapshot_id"]},
        {"filters": [{"member": "report.secret", "operator": "equals", "values": ["x"]}]},
        {"order": [["report.region", "asc"]]},
    ],
)
def test_validated_query_rejects_hidden_internal_or_unselected_members(query):
    with pytest.raises(InvalidQueryError):
        validated_query(_request(**query), _metadata())
