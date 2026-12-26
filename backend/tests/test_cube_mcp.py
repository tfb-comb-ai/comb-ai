import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from contracts.query import NativeQueryResult
from modules.cube_gateway import mcp


def test_mcp_lists_the_cube_gateway_tools() -> None:
    response = mcp.dispatch(SimpleNamespace(id=1, method="tools/list", params={}), None, Mock())
    assert [tool["name"] for tool in response["tools"]] == [
        "cube_list_models",
        "cube_get_metadata",
        "cube_query",
        "cube_sql",
        "cube_sql_query",
        "cube_values",
        "cube_profile",
        "cube_validate_query",
        "cube_compare",
    ]


def test_mcp_query_delegates_to_native_gateway_and_preserves_decimal_string() -> None:
    service = Mock()
    service.run_native.return_value = NativeQueryResult(
        data=[{"report.total": "9007199254740993.123456"}],
        annotation={},
        release_id="release-1",
        snapshot_set_id="a" * 64,
    )
    request = SimpleNamespace(
        id=2,
        method="tools/call",
        params={
            "name": "cube_query",
            "arguments": {
                "model_id": "valuation",
                "view": "report",
                "query": {"measures": ["report.total"]},
            },
        },
    )

    result = mcp.dispatch(request, object(), service)

    service.run_native.assert_called_once()
    assert result["structuredContent"]["data"][0]["report.total"] == "9007199254740993.123456"


def test_mcp_list_models_returns_a_json_list_of_models() -> None:

    from contracts.semantic_model import PublishedSemanticModel

    service = Mock()
    service.published_native_models.return_value = [
        PublishedSemanticModel(
            id="valuation",
            name="估值",
            semantic_revision="r",
            views=[],
            release_id="rel",
            artifact_id="art",
            members=[],
        )
    ]
    request = SimpleNamespace(id=3, method="tools/call", params={"name": "cube_list_models"})
    result = mcp.dispatch(request, object(), service)
    assert result["structuredContent"]["items"][0]["id"] == "valuation"
    assert '"id":"valuation"' in result["content"][0]["text"]


def _call(name: str, arguments: dict) -> SimpleNamespace:
    return SimpleNamespace(id=9, method="tools/call", params={"name": name, "arguments": arguments})


QUERY_ARGS = {"model_id": "valuation", "view": "report", "query": {"measures": ["report.total"]}}


def test_mcp_query_engine_failure_is_a_tool_error_result_not_a_protocol_error() -> None:

    from contracts.errors import UpstreamError

    service = Mock()
    service.run_native.side_effect = UpstreamError("查询引擎返回 HTTP 500")
    result = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    assert result["isError"] is True

    assert result["content"][0] == {"type": "text", "text": "查询引擎返回 HTTP 500"}
    assert json.loads(result["content"][1]["text"]) == {
        "error": {
            "code": "UPSTREAM_UNAVAILABLE",
            "message": "查询引擎返回 HTTP 500",
            "retryable": True,
        }
    }
    assert "structuredContent" not in result


def test_a_query_timeout_tells_the_model_what_happened_and_what_to_do() -> None:

    from modules.cube_gateway.client import CubeTimeoutError

    service = Mock()
    service.run_native.side_effect = CubeTimeoutError("查询超时", params={"timeout_seconds": 60})
    result = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    assert result["isError"] is True
    text = result["content"][0]["text"]
    assert text.startswith("查询超时（视图 report）") and "60 秒内没有算完" in text
    assert "多半还会超时" in text and "时间范围" in text and "如实告诉用户" in text
    error = json.loads(result["content"][1]["text"])["error"]
    assert error["code"] == "UPSTREAM_UNAVAILABLE" and error["message"] == text

    details = error["details"]
    assert "state" not in details and "retry_after_seconds" not in details
    assert details["reason"] == "timeout" and details["timeout_seconds"] == 60
    assert details["estimate"]["level"] == "unknown"


def test_a_timeout_while_cube_still_runs_the_query_says_to_call_again_and_wait() -> None:

    from modules.cube_gateway.client import CubeTimeoutError

    service = Mock()
    service.run_native.side_effect = CubeTimeoutError(
        "查询超时", params={"timeout_seconds": 50, "running": True, "waited_seconds": 49.8}
    )
    result = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    text = result["content"][0]["text"]
    assert "还在后台排队或执行" in text and "接着等同一条查询，不是重新算" in text
    assert "如实告诉用户" in text and "多半还会超时" not in text
    error = json.loads(result["content"][1]["text"])["error"]
    assert error["retryable"] is True
    details = error["details"]
    assert details["state"] == "running" and details["waited_seconds"] == 49.8
    assert details["retry_after_seconds"] == mcp.RETRY_AFTER_SECONDS
    assert details["estimate"]["level"] == "unknown"


def test_a_timeout_decided_by_cube_or_the_database_is_not_worth_repeating() -> None:

    from modules.cube_gateway.client import CubeEngineTimeoutError

    service = Mock()
    service.run_native.side_effect = CubeEngineTimeoutError("查询超时", params={"engine": True})
    result = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    text = result["content"][0]["text"]
    assert "已经把这条查询停掉了" in text and "从头再算" in text and "接着等" not in text
    error = json.loads(result["content"][1]["text"])["error"]
    assert error["retryable"] is False
    assert error["details"]["reason"] == "engine_timeout" and "state" not in error["details"]


def test_mcp_caller_mistakes_stay_protocol_errors_so_the_model_can_fix_them() -> None:

    import pytest

    from contracts.errors import InvalidQueryError

    service = Mock()
    service.run_native.side_effect = InvalidQueryError("度量不存在")
    with pytest.raises(InvalidQueryError):
        mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)


def test_a_scoped_conversation_only_sees_models_of_its_space() -> None:

    import pytest

    from contracts.errors import InvalidRequestError
    from contracts.semantic_model import PublishedSemanticModel

    def published(model_id: str, space: str | None) -> PublishedSemanticModel:
        return PublishedSemanticModel(
            id=model_id,
            name=model_id,
            semantic_revision="r",
            views=[],
            release_id="rel",
            artifact_id="art",
            members=[],
            space_id=space,
        )

    service = Mock()
    service.published_native_models.return_value = [
        published("mine", "s1"),
        published("theirs", "s2"),
        published("shared", None),
    ]
    listed = mcp.dispatch(_call("cube_list_models", {}), object(), service, space_id="s1")
    assert [m["id"] for m in listed["structuredContent"]["items"]] == ["mine", "shared"]
    unscoped = mcp.dispatch(_call("cube_list_models", {}), object(), service)
    assert len(unscoped["structuredContent"]["items"]) == 3

    service.run_native.return_value = NativeQueryResult(
        data=[], annotation={}, release_id="r", snapshot_set_id="a" * 64
    )
    owners = {"mine": "s1", "theirs": "s2", "shared": None}
    session = SimpleNamespace(get=lambda _model, key: SimpleNamespace(space_id=owners[key]))
    with pytest.raises(InvalidRequestError, match="not in this conversation's space"):
        mcp.dispatch(
            _call("cube_query", QUERY_ARGS | {"model_id": "theirs"}),
            session,
            service,
            space_id="s1",
        )
    with pytest.raises(InvalidRequestError, match="not in this conversation's space"):
        mcp.dispatch(
            _call("cube_get_metadata", {"model_id": "theirs"}), session, service, space_id="s1"
        )
    for model_id in ("mine", "shared"):
        mcp.dispatch(
            _call("cube_query", QUERY_ARGS | {"model_id": model_id}),
            session,
            service,
            space_id="s1",
        )
    assert service.run_native.call_count == 2


COMPARE_ARGS = {
    "model_id": "sales",
    "view": "orders",
    "measure": "orders.amount",
    "dimensions": ["orders.region"],
    "time_dimension": "orders.order_date",
    "current": {"start": "2026-10-01", "end": "2026-10-31"},
    "previous": {"start": "2026-09-01", "end": "2026-09-30"},
}


def _sales_metadata(agg_type: str = "sum", time_type: str = "time"):
    from contracts.semantic_model import (
        PublishedSemanticMember,
        PublishedSemanticView,
        SemanticModelMetadata,
    )

    def member(name: str, kind: str, agg: str | None = None) -> PublishedSemanticMember:
        return PublishedSemanticMember(name=name, label=name, type=kind, agg_type=agg)

    return SemanticModelMetadata(
        id="sales",
        name="销售",
        semantic_revision="r",
        views=["orders"],
        release_id="rel",
        artifact_id="art",
        snapshot_set_id="a" * 64,
        members=[
            PublishedSemanticView(
                name="orders",
                measures=[member("amount", "number", agg_type)],
                dimensions=[member("region", "string"), member("order_date", time_type)],
            )
        ],
    )


def _compare_service(agg_type: str = "sum", time_type: str = "time") -> Mock:
    service = Mock()
    service.native_metadata.return_value = _sales_metadata(agg_type, time_type)
    service.overlay_sources.return_value = None
    service.run_native.return_value = NativeQueryResult(
        data=[{"orders.region": "华东", "orders.x_cur": "13", "orders.x_c0": "3"}],
        annotation={},
        release_id="release-1",
        snapshot_set_id="a" * 64,
    )
    return service


def test_cube_compare_runs_the_compiled_request_and_returns_it() -> None:
    from contracts.query import NativeQueryRequest

    service = _compare_service()
    result = mcp.dispatch(_call("cube_compare", COMPARE_ARGS), object(), service)

    (_, sent), _ = service.run_native.call_args
    assert isinstance(sent, NativeQueryRequest)
    assert [m.name for m in sent.overlay.measures] == ["x_cur", "x_prev"]
    assert [c.name for c in sent.post.calculations] == ["x_c0", "x_c1", "x_c2", "x_c3"]
    body = result["structuredContent"]

    assert body["data"][0]["orders.region"] == "华东"
    assert NativeQueryRequest.model_validate(body["request"]) == sent
    assert body["request"]["query"]["timeDimensions"][0]["dateRange"] == [
        "2026-09-01",
        "2026-10-31",
    ]
    assert body["notes"] == []
    service.native_metadata.assert_called_once()
    assert service.native_metadata.call_args.kwargs["view"] == "orders"


def test_cube_compare_of_a_non_additive_measure_reports_why_there_is_no_share() -> None:
    result = mcp.dispatch(
        _call("cube_compare", COMPARE_ARGS), object(), _compare_service(agg_type="avg")
    )
    assert "not additive" in result["structuredContent"]["notes"][0]


def test_cube_compare_refuses_what_it_cannot_compare() -> None:
    import pytest

    from contracts.errors import InvalidRequestError

    for agg_type, message in (
        ("number", "calculated from other measures"),
        ("runningTotal", "cannot be compared across periods yet"),
    ):
        service = _compare_service(agg_type=agg_type)
        with pytest.raises(InvalidRequestError, match=message):
            mcp.dispatch(_call("cube_compare", COMPARE_ARGS), object(), service)
        service.run_native.assert_not_called()

    service = _compare_service()
    with pytest.raises(InvalidRequestError, match="not found or not visible"):
        mcp.dispatch(
            _call("cube_compare", COMPARE_ARGS | {"measure": "orders.secret"}), object(), service
        )

    other_view = COMPARE_ARGS | {
        "view": "other",
        "measure": "other.amount",
        "dimensions": ["other.region"],
        "time_dimension": "other.order_date",
    }

    from contracts.errors import NotFoundError

    with pytest.raises(NotFoundError, match="View not found or not visible"):
        mcp.dispatch(_call("cube_compare", other_view), object(), _compare_service())

    service = _compare_service(time_type="string")
    with pytest.raises(InvalidRequestError, match="is not a time dimension"):
        mcp.dispatch(_call("cube_compare", COMPARE_ARGS), object(), service)
    service.run_native.assert_not_called()


MULTI_FACT = {
    "cubes": [
        {
            "name": "dim_month",
            "sql": "SELECT 1",
            "dimensions": [
                {"name": "month_key", "sql": "{CUBE}.m", "type": "string", "primary_key": True},
                {"name": "order_date", "sql": "{CUBE}.d", "type": "time"},
            ],
            "measures": [{"name": "months", "type": "count"}],
        },
        {
            "name": "fct",
            "sql": "SELECT 1",
            "dimensions": [{"name": "id", "sql": "id", "type": "number", "primary_key": True}],
            "measures": [
                {"name": "amount", "sql": "{CUBE}.a", "type": "sum"},
                {"name": "rate", "sql": "{amount} / 2", "type": "number"},
            ],
        },
    ],
    "views": [
        {
            "name": "orders",
            "cubes": [
                {"join_path": "dim_month", "includes": ["month_key", "order_date", "months"]},
                {"join_path": "dim_month.fct", "includes": ["amount", "rate"]},
            ],
        }
    ],
}


def _multi_fact_service(with_root_measure: bool) -> Mock:
    import copy

    from contracts.semantic_model import PublishedSemanticMember as M
    from modules.cube_gateway import overlay

    model = copy.deepcopy(MULTI_FACT)
    if not with_root_measure:
        model["cubes"][0]["measures"] = []
        model["views"][0]["cubes"][0]["includes"].remove("months")
    service = _compare_service()
    metadata = service.native_metadata.return_value
    metadata.members[0].measures = [
        M(name="amount", label="amount", type="number", agg_type="sum"),
        M(name="rate", label="rate", type="number", agg_type="number"),
        *([M(name="months", label="months", type="number", agg_type="count")] * with_root_measure),
    ]
    service.overlay_sources.return_value = overlay.overlay_sources(model, "orders")
    service.model = model
    return service


def test_cube_compare_only_recommends_measures_that_really_compile() -> None:

    import re

    import pytest

    from contracts.errors import InvalidRequestError
    from modules.cube_gateway import overlay

    service = _multi_fact_service(with_root_measure=True)
    with pytest.raises(InvalidRequestError) as raised:
        mcp.dispatch(
            _call("cube_compare", COMPARE_ARGS | {"measure": "orders.rate"}), object(), service
        )
    recommended = re.findall(r"orders\.\w+", raised.value.message.split("Comparable measures")[1])
    assert recommended == ["orders.months"]
    for name in recommended:
        mcp.dispatch(_call("cube_compare", COMPARE_ARGS | {"measure": name}), object(), service)
        (_, sent), _ = service.run_native.call_args
        overlay.apply_overlay(service.model, "orders", sent.overlay)
    with pytest.raises(
        InvalidRequestError, match="not on its root table .dim_month.*orders.months"
    ):
        mcp.dispatch(_call("cube_compare", COMPARE_ARGS), object(), service)


def test_cube_compare_says_why_when_nothing_in_the_view_can_be_compared() -> None:
    import pytest

    from contracts.errors import InvalidRequestError

    service = _multi_fact_service(with_root_measure=False)
    for measure in ("orders.rate", "orders.amount"):
        with pytest.raises(
            InvalidRequestError, match="No measure in this view can be compared.*dim_month"
        ):
            mcp.dispatch(
                _call("cube_compare", COMPARE_ARGS | {"measure": measure}), object(), service
            )
    service.run_native.assert_not_called()


def test_cube_compare_stays_inside_the_conversations_space() -> None:
    import pytest

    from contracts.errors import InvalidRequestError

    service = _compare_service()
    session = SimpleNamespace(get=lambda _model, _key: SimpleNamespace(space_id="s2"))
    with pytest.raises(InvalidRequestError, match="not in this conversation's space"):
        mcp.dispatch(_call("cube_compare", COMPARE_ARGS), session, service, space_id="s1")
    service.native_metadata.assert_not_called()
    service.run_native.assert_not_called()


def test_cube_compare_engine_failure_is_a_tool_error_result() -> None:
    from contracts.errors import UpstreamError

    service = _compare_service()
    service.run_native.side_effect = UpstreamError("查询引擎返回 HTTP 500")
    result = mcp.dispatch(_call("cube_compare", COMPARE_ARGS), object(), service)
    assert result["isError"] is True


def test_compare_tool_description_carries_the_method() -> None:

    response = mcp.dispatch(SimpleNamespace(id=1, method="tools/list", params={}), None, Mock())
    description = next(t for t in response["tools"] if t["name"] == "cube_compare")["description"]
    for phrase in (
        "both ends inclusive",
        "One measure per call",
        "x_cur",
        "x_prev",
        "x_c0",
        "x_c1",
        "x_c2",
        "Non-additive",
        "can exceed 100%",
        "first run without dimensions",
        "drill down at most one more level",
        "not why",
        "never recompute",
        "ratio=",
        "mix effect",
        "x_c15",
        "factors",
        "LMDI",
        "x_c5",
    ):
        assert phrase in description, phrase


def test_compare_on_a_computed_measure_names_measures_that_can_be_compared() -> None:

    import pytest

    from contracts.errors import InvalidRequestError
    from contracts.semantic_model import PublishedSemanticMember

    service = _compare_service(agg_type="number")
    view = service.native_metadata.return_value.members[0]
    view.measures += [
        PublishedSemanticMember(name="revenue", label="收入", type="number", agg_type="sum"),
        PublishedSemanticMember(
            name="orders", label="订单", type="number", agg_type="countDistinct"
        ),
        PublishedSemanticMember(name="margin", label="毛利率", type="number", agg_type="number"),
    ]
    with pytest.raises(InvalidRequestError) as caught:
        mcp.dispatch(_call("cube_compare", COMPARE_ARGS), object(), service)
    message = str(caught.value)
    assert (
        "calculated from other measures" in message
        and "orders.revenue" in message
        and "orders.orders" in message
    )
    assert "orders.margin" not in message
    assert "ratio" in message


def _attribution_service() -> Mock:
    from contracts.semantic_model import PublishedSemanticMember

    service = _compare_service()
    view = service.native_metadata.return_value.members[0]
    view.measures += [
        PublishedSemanticMember(name="leased", label="出租面积", type="number", agg_type="sum"),
        PublishedSemanticMember(name="area", label="面积", type="number", agg_type="sum"),
        PublishedSemanticMember(name="rate", label="出租率", type="number", agg_type="number"),
    ]
    return service


def test_cube_compare_ratio_runs_without_a_measure() -> None:
    service = _attribution_service()
    args = {k: v for k, v in COMPARE_ARGS.items() if k != "measure"} | {
        "ratio": {"numerator": "orders.leased", "denominator": "orders.area"}
    }
    result = mcp.dispatch(_call("cube_compare", args), object(), service)

    (_, sent), _ = service.run_native.call_args
    assert [m.name for m in sent.overlay.measures] == ["x_n1", "x_n0", "x_d1", "x_d0"]
    assert sent.post.calculations[0].name == "x_c10"
    assert any("结构效应" in n for n in result["structuredContent"]["notes"])


def test_cube_compare_factors_report_rows_that_cannot_be_logged() -> None:
    service = _attribution_service()
    service.run_native.return_value = NativeQueryResult(
        data=[{"orders.region": "华东", "x_c0": "3", "x_c4": None}],
        annotation={},
        release_id="release-1",
        snapshot_set_id="a" * 64,
    )
    args = COMPARE_ARGS | {"factors": ["orders.area"]}
    result = mcp.dispatch(_call("cube_compare", args), object(), service)

    (_, sent), _ = service.run_native.call_args
    assert [m.name for m in sent.overlay.measures][2:] == ["x_f1_cur", "x_f1_prev"]

    assert sent.post.calculations[5].label == "面积贡献"
    assert any("因子贡献为空" in n for n in result["structuredContent"]["notes"])


def test_cube_compare_ratio_refuses_a_computed_or_unknown_member() -> None:
    import pytest

    from contracts.errors import InvalidRequestError

    base = {k: v for k, v in COMPARE_ARGS.items() if k != "measure"}
    for numerator, phrase in (("orders.rate", "计算指标"), ("orders.ghost", "not found")):
        args = base | {"ratio": {"numerator": numerator, "denominator": "orders.area"}}
        with pytest.raises(InvalidRequestError, match=phrase):
            mcp.dispatch(_call("cube_compare", args), object(), _attribution_service())


def _region_service(rows: list[dict] | None = None) -> Mock:

    from contracts.semantic_model import PublishedSemanticMember

    service = _compare_service()
    view = service.native_metadata.return_value.members[0]
    view.measures.append(
        PublishedSemanticMember(name="n", label="行数", type="number", agg_type="count")
    )

    def run(_session, request):
        dims = request.query.dimensions
        if dims == ["orders.region"]:
            data = (
                rows
                if rows is not None
                else [
                    {"orders.region": "华东区", "orders.n": "10"},
                    {"orders.region": "华南区", "orders.n": "7"},
                ]
            )
        elif dims == ["orders.order_date"]:
            asc = request.query.order[0][1] == "asc"
            data = [
                {
                    "orders.order_date": "2025-01-01T00:00:00.000"
                    if asc
                    else "2026-10-31T00:00:00.000"
                }
            ]
        elif request.query.measures == ["orders.n"]:
            data = [{"orders.n": "17"}]
        else:
            data = []
        return NativeQueryResult(data=data, annotation={}, release_id="r", snapshot_set_id="a" * 64)

    service.run_native.side_effect = run
    return service


def test_cube_values_lists_distinct_values_through_a_normal_query() -> None:
    service = _region_service()
    args = {"model_id": "sales", "view": "orders", "dimension": "orders.region", "search": "华"}
    body = mcp.dispatch(_call("cube_values", args), object(), service)["structuredContent"]
    assert body["values"] == [{"value": "华东区", "count": "10"}, {"value": "华南区", "count": "7"}]
    assert body["truncated"] is False and body["count_measure"] == "orders.n"

    (_, sent), _ = service.run_native.call_args
    assert sent.query.measures == ["orders.n"] and sent.query.limit == 20
    assert [(f.member, f.operator, f.values) for f in sent.query.filters] == [
        ("orders.region", "contains", ["华"])
    ]


def test_cube_values_refuses_unknown_dimensions_with_candidates() -> None:
    import pytest

    from contracts.errors import InvalidRequestError

    service = _region_service()
    args = {"model_id": "sales", "view": "orders", "dimension": "orders.regoin"}
    with pytest.raises(InvalidRequestError, match="orders.region"):
        mcp.dispatch(_call("cube_values", args), object(), service)
    service.run_native.assert_not_called()


def test_cube_profile_gives_time_coverage_and_total() -> None:
    service = _region_service()
    body = mcp.dispatch(
        _call("cube_profile", {"model_id": "sales", "view": "orders"}), object(), service
    )["structuredContent"]
    assert body["time_dimensions"] == [
        {
            "name": "orders.order_date",
            "label": "order_date",
            "min": "2025-01-01T00:00:00.000",
            "max": "2026-10-31T00:00:00.000",
        }
    ]
    assert body["total"] == {"measure": "orders.n", "value": "17"}

    edges = [c.args[1] for c in service.run_native.call_args_list if c.args[1].query.dimensions]
    assert all(e.query.filters[0].operator == "set" for e in edges)


def test_cube_profile_returns_what_it_got_when_a_big_table_times_out() -> None:

    from modules.cube_gateway.client import CubeTimeoutError

    service = _region_service()
    calls = []

    def run(_session, request):
        calls.append(request)
        raise CubeTimeoutError("查询超时")

    service.run_native.side_effect = run
    body = mcp.dispatch(
        _call("cube_profile", {"model_id": "sales", "view": "orders"}), object(), service
    )["structuredContent"]
    [clock] = body["time_dimensions"]
    assert clock["min"] is None and clock["max"] is None
    assert body["total"]["value"] is None
    assert any("timed out" in n for n in body["notes"])
    assert len(calls) == 1


def test_bare_member_names_are_read_within_the_given_view() -> None:

    service = _region_service()
    body = mcp.dispatch(
        _call(
            "cube_profile",
            {"model_id": "sales", "view": "orders", "time_dimension": "order_date"},
        ),
        object(),
        service,
    )["structuredContent"]
    assert body["time_dimensions"][0]["name"] == "orders.order_date"
    assert body["time_dimensions"][0]["min"] == "2025-01-01T00:00:00.000"
    values = mcp.dispatch(
        _call("cube_values", {"model_id": "sales", "view": "orders", "dimension": "region"}),
        object(),
        service,
    )["structuredContent"]
    assert values["dimension"] == "orders.region"
    assert values["values"][0] == {"value": "华东区", "count": "10"}


def test_an_empty_result_hints_the_nearest_existing_filter_values() -> None:

    service = _region_service()
    args = QUERY_ARGS | {
        "model_id": "sales",
        "view": "orders",
        "query": {
            "measures": ["orders.amount"],
            "filters": [{"member": "orders.region", "operator": "equals", "values": ["华东"]}],
        },
    }
    body = mcp.dispatch(_call("cube_query", args), object(), service)["structuredContent"]
    assert body["data"] == []
    [hint] = body["hint"]["filters"]
    assert hint["member"] == "orders.region" and hint["values"] == ["华东"]
    assert hint["candidates"][0] == "华东区"


def test_a_non_empty_result_or_a_correct_value_gets_no_hint() -> None:
    service = _region_service()
    args = QUERY_ARGS | {
        "model_id": "sales",
        "view": "orders",
        "query": {
            "measures": ["orders.amount"],
            "filters": [{"member": "orders.region", "operator": "equals", "values": ["华东区"]}],
        },
    }
    body = mcp.dispatch(_call("cube_query", args), object(), service)["structuredContent"]
    assert "hint" not in body
    service = _compare_service()
    mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    assert service.run_native.call_count == 1


def test_a_hint_failure_never_breaks_the_query() -> None:
    from contracts.errors import UpstreamError

    service = _region_service()
    service.native_metadata.side_effect = UpstreamError("挂了")
    args = QUERY_ARGS | {
        "model_id": "sales",
        "view": "orders",
        "query": {
            "measures": ["orders.amount"],
            "filters": [{"member": "orders.region", "operator": "equals", "values": ["华东"]}],
        },
    }
    body = mcp.dispatch(_call("cube_query", args), object(), service)["structuredContent"]
    assert body["data"] == [] and "hint" not in body


def test_validate_query_names_nearest_members_and_compiles_without_running() -> None:
    from contracts.errors import InvalidQueryError
    from contracts.query import CompiledQuery

    service = _region_service()
    bad = {
        "model_id": "sales",
        "view": "orders",
        "query": {"measures": ["orders.amout"], "dimensions": ["orders.region"]},
    }
    body = mcp.dispatch(_call("cube_validate_query", bad), object(), service)["structuredContent"]
    assert body["ok"] is False
    assert body["errors"][0]["member"] == "orders.amout"
    assert body["errors"][0]["candidates"] == ["orders.amount"]
    service.compile_native.assert_not_called()

    good = bad | {"query": {"measures": ["orders.amount"]}}
    service.compile_native.return_value = CompiledQuery(sql="select 1", params=[])
    body = mcp.dispatch(_call("cube_validate_query", good), object(), service)["structuredContent"]

    assert body["ok"] is True and set(body) == {"ok", "estimate"}
    assert body["estimate"]["level"] == "unknown"
    assert body["estimate"]["hints"] == ["no_time_range_or_filter", "no_limit"]
    service.compile_native.assert_called_once()
    service.run_native.assert_not_called()

    service.compile_native.side_effect = InvalidQueryError("排序成员必须包含在查询结果中")
    body = mcp.dispatch(_call("cube_validate_query", good), object(), service)["structuredContent"]
    assert body["errors"] == [{"message": "排序成员必须包含在查询结果中"}]
    assert body["ok"] is False and body["guide"].startswith("## Order")


def test_query_guide_on_demand_and_next_to_validation_errors() -> None:

    from modules.cube_gateway import query_guide

    service = _region_service()
    plain = mcp.dispatch(_call("cube_get_metadata", {"model_id": "sales"}), object(), service)
    assert "guide" not in plain["structuredContent"]
    guided = mcp.dispatch(
        _call("cube_get_metadata", {"model_id": "sales", "guide": True}), object(), service
    )["structuredContent"]
    assert guided["guide"] == query_guide.full() and guided["members"]
    for needed in ("granularity", '{"or": [', "order", "next_cursor"):
        assert needed in guided["guide"], needed
    bad = {"model_id": "sales", "view": "orders", "query": {"measures": ["orders.amout"]}}
    body = mcp.dispatch(_call("cube_validate_query", bad), object(), service)["structuredContent"]
    assert body["guide"].startswith("## Members")
    assert query_guide.for_error("query.timeDimensions.0.granularity: bad").startswith(
        "\n\n## Time"
    )
    assert query_guide.for_error("something else") == query_guide.POINTER


def test_list_models_is_a_summary_and_searchable() -> None:
    service = Mock()
    meta = _sales_metadata()
    service.published_native_models.return_value = [meta]
    listed = mcp.dispatch(_call("cube_list_models", {}), object(), service)
    [item] = listed["structuredContent"]["items"]
    assert item["views"] == [
        {"name": "orders", "title": "", "description": "", "measures": 1, "dimensions": 2}
    ]
    assert "members" not in item
    found = mcp.dispatch(_call("cube_list_models", {"search": "REGION"}), object(), service)
    assert found["structuredContent"]["items"][0]["matched"] == ["orders.region"]
    none = mcp.dispatch(_call("cube_list_models", {"search": "库存"}), object(), service)
    assert none["structuredContent"]["items"] == []


def test_metadata_drops_sql_by_default_and_filters_by_search() -> None:
    service = Mock()
    meta = _sales_metadata()
    meta.members[0].measures[0].sql = '{CUBE}."amount"'
    service.native_metadata.return_value = meta
    body = mcp.dispatch(_call("cube_get_metadata", {"model_id": "sales"}), object(), service)
    member = body["structuredContent"]["members"][0]["measures"][0]
    assert "sql" not in member and "localizations" not in member
    full = mcp.dispatch(
        _call("cube_get_metadata", {"model_id": "sales", "include_sql": True}), object(), service
    )
    assert full["structuredContent"]["members"][0]["measures"][0]["sql"] == '{CUBE}."amount"'
    narrowed = mcp.dispatch(
        _call("cube_get_metadata", {"model_id": "sales", "search": "region"}), object(), service
    )["structuredContent"]["members"][0]
    assert narrowed["measures"] == [] and [d["name"] for d in narrowed["dimensions"]] == ["region"]


def _ranges_query(**time) -> dict:
    return {
        "model_id": "sales",
        "view": "orders",
        "query": {
            "measures": ["orders.amount"],
            "dimensions": ["orders.region"],
            "timeDimensions": [{"dimension": "orders.order_date", **time}],
            "order": {"orders.amount": "desc"},
        },
    }


TWO_SPANS = [["2026-10-01", "2026-10-31"], ["2025-10-01", "2025-10-31"]]


def test_compare_date_range_compiles_to_one_overlay_column_per_span_and_is_rerunnable() -> None:
    from contracts.query import NativeQueryRequest

    service = _compare_service()
    result = mcp.dispatch(
        _call("cube_query", _ranges_query(compareDateRange=TWO_SPANS)), object(), service
    )
    (_, sent), _ = service.run_native.call_args
    assert sent.query.measures == ["orders.x_p1_amount", "orders.x_p2_amount"]
    assert [m.source for m in sent.overlay.measures] == ["amount", "amount"]
    first = sent.overlay.measures[0].filters
    assert [(f.operator, f.values) for f in first] == [
        ("gte", ["2026-10-01"]),
        ("lt", ["2026-11-01"]),
    ]

    assert sent.query.time_dimensions[0].date_range == ["2025-10-01", "2026-10-31"]
    assert sent.query.time_dimensions[0].compare_date_range is None
    assert sent.query.order == [("orders.x_p1_amount", "desc")]
    body = result["structuredContent"]
    assert NativeQueryRequest.model_validate(body["request"]) == sent
    assert "compareDateRange" not in str(body["request"])
    assert body["periods"][1] == {
        "dateRange": ["2025-10-01", "2025-10-31"],
        "columns": {"orders.amount": "orders.x_p2_amount"},
    }


def test_compare_date_range_common_mistakes_get_a_reason() -> None:
    import pytest
    from pydantic import ValidationError

    from contracts.errors import InvalidRequestError

    service = _compare_service()

    with pytest.raises(InvalidRequestError, match="granularity"):
        mcp.dispatch(
            _call("cube_query", _ranges_query(compareDateRange=TWO_SPANS, granularity="day")),
            object(),
            service,
        )

    with pytest.raises(InvalidRequestError, match="计算指标"):
        mcp.dispatch(
            _call("cube_query", _ranges_query(compareDateRange=TWO_SPANS)),
            object(),
            _compare_service(agg_type="number"),
        )

    for time in (
        {"compareDateRange": ["last week", "this week"]},
        {"compareDateRange": [["last week"], ["this week"]]},
        {"compareDateRange": TWO_SPANS, "dateRange": ["2026-01-01", "2026-01-31"]},
        {"compareDateRange": [TWO_SPANS[0]]},
    ):
        with pytest.raises(ValidationError):
            mcp.dispatch(_call("cube_query", _ranges_query(**time)), object(), service)
    service.run_native.assert_not_called()

    checked = mcp.dispatch(
        _call("cube_validate_query", _ranges_query(compareDateRange=TWO_SPANS, granularity="day")),
        object(),
        service,
    )["structuredContent"]
    assert checked["ok"] is False and "granularity" in checked["errors"][0]["message"]


def test_compare_date_range_never_reaches_the_executor_uncompiled() -> None:
    import pytest

    from contracts.errors import InvalidQueryError
    from contracts.query import NativeQueryRequest
    from modules.cube_gateway.query import validated_query

    request = NativeQueryRequest.model_validate(_ranges_query(compareDateRange=TWO_SPANS))
    meta = {"cubes": [{"name": "orders", "measures": [], "dimensions": []}]}
    with pytest.raises(InvalidQueryError, match="compareDateRange"):
        validated_query(request, meta)


def test_join_hints_are_refused_with_the_reason() -> None:
    import pytest
    from pydantic import ValidationError

    args = {**QUERY_ARGS, "query": {**QUERY_ARGS["query"], "joinHints": [["a", "b"]]}}
    with pytest.raises(ValidationError, match="视图已经定好了"):
        mcp.dispatch(_call("cube_query", args), object(), Mock())


def test_ungrouped_without_export_permission_is_a_tool_error() -> None:
    from contracts.errors import ForbiddenError

    service = Mock()
    service.run_native.side_effect = ForbiddenError("明细查询（ungrouped）要这个模型的「导出」权限")
    args = {**QUERY_ARGS, "query": {**QUERY_ARGS["query"], "ungrouped": True}}
    result = mcp.dispatch(_call("cube_query", args), object(), service)
    assert result["isError"] is True and "导出" in result["content"][0]["text"]

    import pytest

    with pytest.raises(ForbiddenError):
        mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)


def test_ungrouped_at_the_row_cap_says_so() -> None:
    from contracts.query import UNGROUPED_MAX_ROWS

    service = Mock()
    service.run_native.return_value = NativeQueryResult(
        data=[{"report.total": "1"}] * 5,
        annotation={},
        release_id="r",
        snapshot_set_id="a" * 64,
    )
    query = {**QUERY_ARGS["query"], "ungrouped": True, "offset": UNGROUPED_MAX_ROWS - 5, "limit": 5}
    body = mcp.dispatch(_call("cube_query", {**QUERY_ARGS, "query": query}), object(), service)[
        "structuredContent"
    ]
    assert "capped at" in body["notes"][0]


def test_cube_sql_compiles_without_running() -> None:
    from contracts.query import CompiledQuery

    service = Mock()
    service.compile_native.return_value = CompiledQuery(sql="SELECT 1", params=["x"])
    body = mcp.dispatch(_call("cube_sql", QUERY_ARGS), object(), service)["structuredContent"]
    assert body == {"sql": "SELECT 1", "params": ["x"]}
    service.run_native.assert_not_called()


def test_cube_sql_query_pages_rows_and_keeps_numbers_as_strings() -> None:
    from decimal import Decimal

    service = Mock()
    service.run_sql.return_value = [
        {"region": f"r{i}", "amount": Decimal("1.10")} for i in range(5)
    ]
    args = {"model_id": "sales", "sql": "SELECT region, MEASURE(amount) FROM orders GROUP BY 1"}
    first = mcp.dispatch(_call("cube_sql_query", {**args, "limit": 2}), object(), service)
    body = first["structuredContent"]
    assert body["rows"] == [{"region": "r0", "amount": "1.10"}, {"region": "r1", "amount": "1.10"}]
    assert body["columns"] == ["region", "amount"]
    assert body["truncated"] is True and body["next_offset"] == 2
    last = mcp.dispatch(
        _call("cube_sql_query", {**args, "limit": 2, "offset": 4}), object(), service
    )["structuredContent"]
    assert last["row_count"] == 1 and last["truncated"] is False and "next_offset" not in last
    assert service.run_sql.call_args.args[1:] == ("sales", args["sql"])


def test_cube_sql_query_refusal_is_a_tool_error_and_stays_in_space() -> None:
    import pytest

    from contracts.errors import ForbiddenError, InvalidRequestError

    service = Mock()
    service.run_sql.side_effect = ForbiddenError("SQL 查询暂时只对默认租户的个人账号开放")
    args = {"model_id": "sales", "sql": "SELECT 1"}
    result = mcp.dispatch(_call("cube_sql_query", args), object(), service)
    assert result["isError"] is True
    session = Mock()
    session.get.return_value = SimpleNamespace(space_id="space-b")
    with pytest.raises(InvalidRequestError, match="not in this conversation's space"):
        mcp.dispatch(_call("cube_sql_query", args), session, service, space_id="space-a")


def test_metadata_outline_has_names_labels_and_kinds_only() -> None:
    service = Mock()
    meta = _sales_metadata()
    meta.members[0].measures[0].description = "很长的说明"
    service.native_metadata.return_value = meta
    body = mcp.dispatch(
        _call("cube_get_metadata", {"model_id": "sales", "outline": True}), object(), service
    )["structuredContent"]
    assert body["views"][0]["members"] == [
        {"name": "orders.amount", "label": "amount", "kind": "measure"},
        {"name": "orders.region", "label": "region", "kind": "dimension"},
        {"name": "orders.order_date", "label": "order_date", "kind": "dimension"},
    ]
    assert "很长的说明" not in str(body)


def _synonym_metadata():
    meta = _sales_metadata()
    meta.members[0].measures[0].synonyms = ["营收", "Revenue"]
    meta.members[0].synonyms = ["订单明细"]
    return meta


def test_search_finds_members_and_views_by_synonym_in_every_entry() -> None:

    service = Mock()
    service.published_native_models.return_value = [_synonym_metadata()]
    found = mcp.dispatch(_call("cube_list_models", {"search": "revenue"}), object(), service)
    assert found["structuredContent"]["items"][0]["matched"] == ["orders.amount"]
    by_view = mcp.dispatch(_call("cube_list_models", {"search": "订单明细"}), object(), service)
    assert [i["id"] for i in by_view["structuredContent"]["items"]] == ["sales"]

    service.native_metadata.return_value = _synonym_metadata()
    narrowed = mcp.dispatch(
        _call("cube_get_metadata", {"model_id": "sales", "search": "营收"}), object(), service
    )["structuredContent"]["members"][0]
    assert [m["name"] for m in narrowed["measures"]] == ["amount"]
    assert narrowed["measures"][0]["synonyms"] == ["营收", "Revenue"]
    assert narrowed["dimensions"] == []
    outline = mcp.dispatch(
        _call("cube_get_metadata", {"model_id": "sales", "outline": True, "search": "REVENUE"}),
        object(),
        service,
    )["structuredContent"]
    assert outline["views"][0]["members"] == [
        {
            "name": "orders.amount",
            "label": "amount",
            "kind": "measure",
            "synonyms": ["营收", "Revenue"],
        }
    ]


def test_members_without_synonyms_carry_no_synonyms_key() -> None:

    service = Mock()
    service.native_metadata.return_value = _sales_metadata()
    body = mcp.dispatch(_call("cube_get_metadata", {"model_id": "sales"}), object(), service)
    assert "synonyms" not in str(body["structuredContent"])


ROWS = [
    {"orders.region": "华东", "orders.amount": "13.500000"},
    {"orders.region": "华北", "orders.amount": None},
]


def _rows_service(rows: list[dict] | None = None, cursor: str | None = None) -> Mock:
    service = _compare_service()
    service.run_native.return_value = NativeQueryResult(
        data=ROWS if rows is None else rows,
        annotation={},
        release_id="release-1",
        snapshot_set_id="a" * 64,
        next_cursor=cursor,
    )
    return service


def _plain(**query) -> dict:
    return {
        "model_id": "sales",
        "view": "orders",
        "query": {"measures": ["orders.amount"], "dimensions": ["orders.region"], **query},
    }


def test_compact_and_columnar_are_cube_shaped_and_keep_decimal_strings() -> None:

    service = _rows_service(cursor="next-page")
    default = mcp.dispatch(_call("cube_query", _plain()), object(), service)
    compact = mcp.dispatch(_call("cube_query", _plain(responseFormat="compact")), object(), service)
    body = compact["structuredContent"]
    assert body["data"] == {
        "members": ["orders.region", "orders.amount"],
        "dataset": [["华东", "13.500000"], ["华北", None]],
    }

    assert body["next_cursor"] == "next-page" and body["release_id"] == "release-1"
    assert len(compact["content"][0]["text"]) < len(default["content"][0]["text"])
    columnar = mcp.dispatch(
        _call("cube_query", _plain(responseFormat="columnar")), object(), service
    )["structuredContent"]
    assert columnar["data"] == {
        "members": ["orders.region", "orders.amount"],
        "columns": [["华东", "华北"], ["13.500000", None]],
    }

    same = mcp.dispatch(_call("cube_query", _plain(responseFormat="default")), object(), service)
    assert same["structuredContent"]["data"] == ROWS


def test_empty_compact_result_has_no_members_like_cube() -> None:
    service = _rows_service(rows=[])
    body = mcp.dispatch(_call("cube_query", _plain(responseFormat="compact")), object(), service)[
        "structuredContent"
    ]
    assert body["data"] == {"members": [], "dataset": []}


def test_post_computed_columns_survive_compact() -> None:
    rows = [{"orders.region": "华东", "orders.x_cur": "13", "orders.x_c0": "3"}]
    body = mcp.dispatch(
        _call("cube_query", _plain(responseFormat="compact")), object(), _rows_service(rows)
    )["structuredContent"]
    assert body["data"]["members"] == ["orders.region", "orders.x_cur", "orders.x_c0"]


SPAN_ROWS = [
    {"orders.region": "华东", "orders.x_p1_amount": "10.000000", "orders.x_p2_amount": "7.000000"},
    {"orders.region": "华北", "orders.x_p1_amount": None, "orders.x_p2_amount": "5.000000"},
]


def test_compare_date_range_cube_shape_is_one_result_per_span() -> None:

    from contracts.query import NativeQueryRequest

    service = _rows_service(SPAN_ROWS)
    body = mcp.dispatch(
        _call("cube_query", _ranges_query(compareDateRange=TWO_SPANS)), object(), service
    )["structuredContent"]
    assert body["data"] == SPAN_ROWS and "periods" in body
    args = _ranges_query(compareDateRange=TWO_SPANS)
    args["query"]["compareShape"] = "cube"
    body = mcp.dispatch(_call("cube_query", args), object(), service)["structuredContent"]
    assert body["queryType"] == "compareDateRangeQuery"
    first, second = body["results"]
    assert first["query"]["timeDimensions"][0] == {
        "dimension": "orders.order_date",
        "dateRange": ["2026-10-01T00:00:00.000", "2026-10-31T23:59:59.999"],
    }
    assert "compareShape" not in first["query"]
    assert first["data"] == [
        {
            "orders.region": "华东",
            "orders.amount": "10.000000",
            "compareDateRange": "2026-10-01T00:00:00.000 - 2026-10-31T23:59:59.999",
        }
    ]
    assert [r["orders.amount"] for r in second["data"]] == ["7.000000", "5.000000"]
    assert body["pivotQuery"]["dimensions"] == ["compareDateRange", "orders.region"]
    rerun = NativeQueryRequest.model_validate(body["request"])
    (_, sent), _ = service.run_native.call_args
    assert rerun == sent and rerun.query.compare_shape is None

    args["query"]["responseFormat"] = "compact"
    body = mcp.dispatch(_call("cube_query", args), object(), service)["structuredContent"]
    assert body["results"][1]["data"]["members"] == [
        "orders.region",
        "orders.amount",
        "compareDateRange",
    ]


def test_the_assistant_always_gets_rows() -> None:

    from apps.api.routers.mcp import _rows_for_assistant

    params = {"name": "cube_query", "arguments": _plain(responseFormat="compact")}
    params["arguments"]["query"]["compareShape"] = "cube"
    _rows_for_assistant("cube_query", params)
    assert "responseFormat" not in params["arguments"]["query"]
    assert "compareShape" not in params["arguments"]["query"]
    other = {"arguments": {"query": {"responseFormat": "compact"}}}
    _rows_for_assistant("cube_values", other)
    assert other["arguments"]["query"] == {"responseFormat": "compact"}


def test_the_assistant_is_not_told_about_shape_switches() -> None:

    spec = next(t for t in mcp.TOOLS if t["name"] == "cube_query")
    assert mcp.SHAPE_HELP in spec["description"]
    mine = mcp.for_assistant(spec)
    assert "responseFormat" not in mine["description"]
    assert "compareShape" not in mine["description"]
    assert "joinHints" in mine["description"] and "compareDateRange" in mine["description"]
    text = json.dumps(mine["inputSchema"])
    assert "responseFormat" not in text and "compareShape" not in text
    assert "responseFormat" in json.dumps(spec["inputSchema"])
    values = next(t for t in mcp.TOOLS if t["name"] == "cube_values")
    assert mcp.for_assistant(values) is values


def test_tool_error_codes_follow_the_exception_type() -> None:

    from pydantic import BaseModel, ValidationError

    from contracts import errors as e

    class Shape(BaseModel):
        n: int

    try:
        Shape.model_validate({"n": "x"})
    except ValidationError as exc:
        invalid = exc
    cases = {
        "INVALID_PARAMS": [
            invalid,
            e.InvalidRequestError("x"),
            e.InvalidQueryError("x"),
            e.UpstreamRejectedError("x"),
        ],
        "NOT_FOUND": [e.NotFoundError("x"), e.not_found(e.ErrorCode.DATASET_NOT_FOUND, "x")],
        "FORBIDDEN": [
            e.ForbiddenError("x"),
            e.LicenseRequiredError("x"),
            e.UnauthenticatedError("x"),
        ],
        "UPSTREAM_UNAVAILABLE": [e.UpstreamError("x"), e.AppError("x")],
        "REJECTED": [e.ConflictError("x"), e.RateLimitedError("x"), e.GoneError("x")],
    }
    for code, excs in cases.items():
        for exc in excs:
            assert mcp.error_code(exc) == code, (type(exc).__name__, code)
            body = json.loads(mcp.failed(exc, "原因")["content"][1]["text"])["error"]
            assert body["retryable"] is (code == "UPSTREAM_UNAVAILABLE")
    detail = json.loads(mcp.failed(invalid, "原因")["content"][1]["text"])["error"]["details"]
    assert detail == {"errors": [{"path": "n", "message": invalid.errors()[0]["msg"]}]}

    assert '"x"' not in json.dumps(detail)


def test_looking_for_candidate_values_gets_only_a_short_budget(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    from modules.cube_gateway import client as cube_client

    seen: list[tuple[float, float] | None] = []

    def hint(session, service, query):
        seen.append(cube_client._call_budget.get())
        return None

    monkeypatch.setattr(mcp, "_empty_hint", hint)
    service = Mock()
    service.run_native.return_value = NativeQueryResult(
        data=[], annotation={}, release_id="r", snapshot_set_id="s"
    )
    monkeypatch.setattr(mcp, "tool_result", lambda value: {"ok": True})
    mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    assert seen and seen[0] is not None and seen[0][1] == mcp.HINT_BUDGET_SECONDS
    assert cube_client._call_budget.get() is None


def test_the_timeout_message_reports_history_and_treats_timed_out_samples_as_lower_bounds() -> None:

    guess = {
        "basis": "same_query",
        "window_days": 7,
        "same_query": {
            "samples": 4,
            "timeouts": 2,
            "p50_seconds": 58.0,
            "p90_seconds": 50.0,
            "p90_at_least": True,
        },  # fmt: skip
    }
    text = mcp.timeout_message({"view": "bars"}, 50, running=True, guess=guess)
    assert "同样的查询有 4 次记录，其中 2 次超时" in text
    assert "一半在 58 秒以内" in text and "最慢的一成至少 50 秒" in text
    assert mcp.timeout_message({"view": "bars"}, 50, running=True).count("记录") == 0


def _fresh(value=None, *, error: Exception | None = None):

    seen: list[tuple[str, str | None]] = []

    def read(model_id, snapshot_set_id):
        seen.append((model_id, snapshot_set_id))
        if error is not None:
            raise error
        return value

    return SimpleNamespace(info={mcp.FRESHNESS: read}), seen


def test_a_normal_result_starts_with_an_ok_status() -> None:
    session, seen = _fresh({"data_as_of": "2026-11-29T02:00:00+00:00"})
    result = mcp.dispatch(_call("cube_query", _plain()), session, _rows_service())
    body = result["structuredContent"]
    assert list(body)[0] == "status", "放在最前面：只看文字开头的客户端也看得到"
    assert body["status"] == {
        "outcome": "ok",
        "rows": 2,
        "complete": True,
        "data_as_of": "2026-11-29T02:00:00+00:00",
    }
    assert seen == [("sales", "a" * 64)], "按这次查询实际读的快照组合问"
    assert result["content"][0]["text"].startswith('{"status":{"outcome":"ok"')


def test_an_empty_result_says_it_succeeded_with_zero_rows_and_keeps_the_hint() -> None:
    service = _region_service()
    args = QUERY_ARGS | {
        "model_id": "sales",
        "view": "orders",
        "query": {
            "measures": ["orders.amount"],
            "filters": [{"member": "orders.region", "operator": "equals", "values": ["华东"]}],
        },
    }
    result = mcp.dispatch(_call("cube_query", args), object(), service)
    body = result["structuredContent"]
    assert body["status"]["outcome"] == "empty" and body["status"]["rows"] == 0
    assert body["hint"]["filters"][0]["candidates"][0] == "华东区"
    text = result["content"][0]["text"]
    assert "succeeded with 0 rows (not an error)" in text and "hint" in body["status"]["message"]
    assert "isError" not in result


def test_more_pages_or_truncation_make_the_result_incomplete() -> None:
    body = mcp.dispatch(_call("cube_query", _plain()), object(), _rows_service(cursor="next"))[
        "structuredContent"
    ]
    assert body["status"]["complete"] is False and body["next_cursor"] == "next"
    service = Mock()
    service.run_sql.return_value = [{"region": f"r{i}"} for i in range(5)]
    args = {"model_id": "sales", "sql": "SELECT region FROM orders", "limit": 2}
    sql = mcp.dispatch(_call("cube_sql_query", args), object(), service)["structuredContent"]
    assert sql["status"] == {"outcome": "ok", "rows": 2, "complete": False}
    tail = {**args, "offset": 4}
    sql = mcp.dispatch(_call("cube_sql_query", tail), object(), service)["structuredContent"]
    assert sql["status"]["complete"] is True and sql["status"]["rows"] == 1


def test_ungrouped_at_the_row_cap_is_incomplete() -> None:
    from contracts.query import UNGROUPED_MAX_ROWS

    service = Mock()
    service.run_native.return_value = NativeQueryResult(
        data=[{"report.total": "1"}] * 5, annotation={}, release_id="r", snapshot_set_id="s"
    )
    query = {**QUERY_ARGS["query"], "ungrouped": True, "offset": UNGROUPED_MAX_ROWS - 5, "limit": 5}
    body = mcp.dispatch(_call("cube_query", {**QUERY_ARGS, "query": query}), object(), service)[
        "structuredContent"
    ]
    assert body["status"]["complete"] is False


def test_a_failed_refresh_is_written_into_status_and_the_text() -> None:
    refresh = {"state": "failed", "at": "2026-11-30T01:00:00+00:00", "reason": "最近一次刷新失败"}
    session, _ = _fresh({"data_as_of": "2026-11-20T02:00:00+00:00", "refresh": refresh})
    result = mcp.dispatch(_call("cube_query", _plain()), session, _rows_service())
    status = result["structuredContent"]["status"]
    assert status["refresh"] == refresh and status["outcome"] == "ok"
    assert "Data as of 2026-11-20T02:00:00+00:00; the latest refresh failed" in status["message"]
    assert "may be out of date" in result["content"][0]["text"]
    stale, _ = _fresh({"data_as_of": "2026-11-20T02:00:00+00:00", "stale": True})
    status = mcp.dispatch(_call("cube_query", _plain()), stale, _rows_service())[
        "structuredContent"
    ]["status"]
    assert "may be out of date" in status["message"]
    fine, _ = _fresh({"data_as_of": "2026-11-20T02:00:00+00:00"})
    status = mcp.dispatch(_call("cube_query", _plain()), fine, _rows_service())[
        "structuredContent"
    ]["status"]
    assert "message" not in status, "没出问题、有数据：不多说一句"


def test_a_freshness_failure_never_breaks_the_query() -> None:
    session, seen = _fresh(error=RuntimeError("库挂了"))
    result = mcp.dispatch(_call("cube_query", _plain()), session, _rows_service())
    assert "isError" not in result and seen
    assert result["structuredContent"]["status"] == {"outcome": "ok", "rows": 2, "complete": True}


def test_compare_and_values_carry_the_status_too() -> None:
    session, seen = _fresh({"live": True})
    args = COMPARE_ARGS
    service = _compare_service()
    service.run_native.return_value = NativeQueryResult(
        data=[], annotation={}, release_id="r", snapshot_set_id="s"
    )
    status = mcp.dispatch(_call("cube_compare", args), session, service)["structuredContent"][
        "status"
    ]
    assert status["outcome"] == "empty" and status["live"] is True
    assert seen == [("sales", "s")]
    values = mcp.dispatch(
        _call("cube_values", {"model_id": "sales", "view": "orders", "dimension": "region"}),
        session,
        _region_service(),
    )["structuredContent"]
    assert values["status"]["outcome"] == "ok" and "live" not in values["status"]
    assert seen == [("sales", "s")], "取值清单不读新鲜度"


def test_cube_profile_covers_every_view_and_several_models_in_one_call() -> None:

    from contracts.errors import NotFoundError

    service = _region_service()
    whole = mcp.dispatch(_call("cube_profile", {"model_id": "sales"}), object(), service)[
        "structuredContent"
    ]
    [one] = whole["profiles"]
    assert one["model_id"] == "sales" and one["view"] == "orders"
    assert one["time_dimensions"][0]["max"] == "2026-10-31T00:00:00.000"

    real = service.native_metadata.side_effect

    def metadata(session, model_id, **kw):
        if model_id == "secret":
            raise NotFoundError("Model not found or not visible to you: secret")
        return (
            service.native_metadata.return_value if real is None else real(session, model_id, **kw)
        )

    service.native_metadata.side_effect = metadata
    body = mcp.dispatch(
        _call(
            "cube_profile",
            {"targets": [{"model_id": "sales", "view": "orders"}, {"model_id": "secret"}]},
        ),
        object(),
        service,
    )["structuredContent"]
    got = {p["model_id"]: p for p in body["profiles"]}
    assert "not visible" in got["secret"]["error"]
    assert got["sales"]["total"]["value"] == "17"


def test_cube_profile_needs_model_id_or_targets() -> None:
    from pydantic import ValidationError

    from contracts.mcp import McpProfileArguments

    for bad in (
        {},
        {"model_id": "a", "targets": [{"model_id": "b"}]},
        {"model_id": "a", "time_dimension": "v.t"},
    ):
        with pytest.raises(ValidationError):
            McpProfileArguments.model_validate(bad)


def test_overlay_sources_goes_through_the_model_authorization(monkeypatch) -> None:

    from modules.cube_gateway import execution, registry

    seen: list[str] = []

    def publication(_session, model_id, *, release_id):
        seen.append(model_id)
        return None, SimpleNamespace(artifact_id="art")

    monkeypatch.setattr(execution, "_resolve_publication", publication)
    monkeypatch.setattr(registry, "fetch", lambda _s, _id: SimpleNamespace(model=MULTI_FACT))
    home, usable, off_root = execution.overlay_sources(object(), "m1", "orders")  # type: ignore[arg-type]
    assert seen == ["m1"] and home == "dim_month"
    assert usable == {"months"} and off_root == {"amount", "rate"}


def test_a_timeout_caused_by_cubestore_queue_size_error_is_not_retryable(monkeypatch) -> None:

    from modules.cube_gateway import engine_log
    from modules.cube_gateway.client import CubeResultTooLargeError, CubeTimeoutError

    service = Mock()
    service.run_native.side_effect = CubeTimeoutError(
        "查询超时", params={"timeout_seconds": 50, "running": True, "waited_seconds": 49.9}
    )

    monkeypatch.setattr(engine_log, "has_queue_size_error", lambda _s, *_a, **_kw: True)
    result = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    assert result["isError"] is True
    text = result["content"][0]["text"]
    assert "查询结果太大（视图 report）" in text and "64MiB" in text
    assert "原样再调不会拿到结果" in text and "导出" in text
    assert "接着等同一条查询" not in text and "还在后台排队或执行" not in text
    error = json.loads(result["content"][1]["text"])["error"]
    assert error["code"] == "INVALID_PARAMS"
    assert error["retryable"] is False
    assert error["details"] == {"reason": "result_too_large", "max_message_size": "64MiB"}

    service.run_native.side_effect = CubeResultTooLargeError(
        "too large", params={"reason": "result_too_large", "max_message_size": "128MiB"}
    )
    direct = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    direct_err = json.loads(direct["content"][1]["text"])["error"]
    assert direct_err["code"] == "INVALID_PARAMS" and direct_err["retryable"] is False
    assert direct_err["details"]["max_message_size"] == "128MiB"
    assert "128MiB" in direct["content"][0]["text"]

    service.run_native.side_effect = CubeTimeoutError(
        "查询超时", params={"timeout_seconds": 50, "running": True, "waited_seconds": 49.9}
    )
    monkeypatch.setattr(engine_log, "has_queue_size_error", lambda _s, *_a, **_kw: False)
    slow = mcp.dispatch(_call("cube_query", QUERY_ARGS), object(), service)
    slow_err = json.loads(slow["content"][1]["text"])["error"]
    assert slow_err["code"] == "UPSTREAM_UNAVAILABLE" and slow_err["retryable"] is True
    assert slow_err["details"]["state"] == "running"


@pytest.mark.integration
def test_mcp_timeout_checks_cube_log_for_queue_size_error_with_tenant_isolation() -> None:

    from datetime import datetime, timezone
    from uuid import uuid4

    from sqlalchemy import create_engine, delete
    from sqlalchemy.orm import Session

    from core.logging import request_id_var
    from core.settings import get_settings
    from db.models import CubeLog
    from modules.cube_gateway.client import CubeTimeoutError

    tenant_a = "t_" + uuid4().hex[:10]
    tenant_b = "t_" + uuid4().hex[:10]
    instance = "cube-" + uuid4().hex[:8]
    rid_big = str(uuid4())
    rid_slow = str(uuid4())

    engine = create_engine(get_settings().database_url)
    try:
        with Session(engine) as s, s.begin():
            s.add(
                CubeLog(
                    occurred_at=datetime.now(timezone.utc),
                    instance=instance,
                    level="error",
                    message="Queue storage error",
                    request_id=rid_big,
                    tenant_id=tenant_a,
                    detail={
                        "error": (
                            "QueryError: Request of ? bytes exceeds the maximum message size "
                            "of ? bytes. Reduce the size of the query, or raise "
                            "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE."
                        )
                    },
                )
            )

        service = Mock()
        service.run_native.side_effect = CubeTimeoutError(
            "查询超时", params={"timeout_seconds": 50, "running": True, "waited_seconds": 50.0}
        )

        with Session(engine) as sess_a, Session(engine) as sess_b:
            sess_a.info["cube_identity"] = {"tenant": tenant_a}
            sess_b.info["cube_identity"] = {"tenant": tenant_b}

            token = request_id_var.set(rid_big)
            try:
                hit = mcp.dispatch(_call("cube_query", QUERY_ARGS), sess_a, service)
                hit_err = json.loads(hit["content"][1]["text"])["error"]
                assert hit_err["code"] == "INVALID_PARAMS"
                assert hit_err["retryable"] is False
                assert hit_err["details"]["reason"] == "result_too_large"
                assert "state" not in hit_err["details"]

                cross = mcp.dispatch(_call("cube_query", QUERY_ARGS), sess_b, service)
                cross_err = json.loads(cross["content"][1]["text"])["error"]
                assert cross_err["code"] == "UPSTREAM_UNAVAILABLE"
                assert cross_err["retryable"] is True
                assert cross_err["details"]["state"] == "running"
            finally:
                request_id_var.reset(token)

            token = request_id_var.set(rid_slow)
            try:
                slow = mcp.dispatch(_call("cube_query", QUERY_ARGS), sess_a, service)
                slow_err = json.loads(slow["content"][1]["text"])["error"]
                assert slow_err["code"] == "UPSTREAM_UNAVAILABLE"
                assert slow_err["retryable"] is True
                assert slow_err["details"]["state"] == "running"
            finally:
                request_id_var.reset(token)
    finally:
        with Session(engine) as s, s.begin():
            s.execute(delete(CubeLog).where(CubeLog.instance == instance))
        engine.dispose()


@pytest.mark.integration
def test_mcp_timeout_same_actor_narrowed_query_is_not_result_too_large() -> None:

    from datetime import datetime, timezone
    from uuid import uuid4

    from sqlalchemy import create_engine, delete
    from sqlalchemy.orm import Session

    from core.logging import request_id_var
    from core.settings import get_settings
    from db.models import CubeLog, QueryLog
    from modules.cube_gateway.client import CubeTimeoutError

    tenant = "t_" + uuid4().hex[:10]
    instance = "cube-" + uuid4().hex[:8]
    rid_first = str(uuid4())
    now = datetime.now(timezone.utc)
    size_msg = (
        "QueryError: Request of ? bytes exceeds the maximum message size of ? bytes. "
        "Reduce the size of the query, or raise CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE."
    )
    base = {"measures": ["report.total"], "dimensions": ["report.region"]}

    engine = create_engine(get_settings().database_url)
    try:
        with Session(engine) as s, s.begin():
            s.add_all(
                [
                    CubeLog(
                        occurred_at=now,
                        instance=instance,
                        level="error",
                        message="Queue storage error",
                        request_id=rid_first,
                        tenant_id=tenant,
                        detail={"error": size_msg},
                    ),
                    QueryLog(
                        occurred_at=now,
                        request_id=rid_first,
                        actor_type="user",
                        actor_id="alice",
                        tenant_id=tenant,
                        model_id="valuation",
                        kind="query",
                        metrics=["report.total"],
                        dimensions=["report.region"],
                        status="error",
                        error="result_too_large",
                    ),
                ]
            )

        service = Mock()
        service.run_native.side_effect = CubeTimeoutError(
            "查询超时", params={"timeout_seconds": 50, "running": True, "waited_seconds": 50.0}
        )
        flt = [{"member": "report.region", "operator": "equals", "values": ["华东"]}]
        narrowed = [
            {**base, "filters": flt, "limit": 10},
            {**base, "filters": flt, "limit": 500},
            {**base, "limit": 10},
        ]

        with Session(engine) as sess:
            sess.info["cube_identity"] = {"tenant": tenant, "actor": "alice"}

            token = request_id_var.set(rid_first)
            try:
                first = mcp.dispatch(
                    _call("cube_query", {**QUERY_ARGS, "query": base}), sess, service
                )
                first_err = json.loads(first["content"][1]["text"])["error"]
                assert first_err["details"]["reason"] == "result_too_large"
                assert first_err["retryable"] is False
            finally:
                request_id_var.reset(token)

            for query in narrowed:
                token = request_id_var.set(str(uuid4()))
                try:
                    result = mcp.dispatch(
                        _call("cube_query", {**QUERY_ARGS, "query": query}), sess, service
                    )
                finally:
                    request_id_var.reset(token)
                err = json.loads(result["content"][1]["text"])["error"]
                assert err["code"] == "UPSTREAM_UNAVAILABLE", query
                assert err["retryable"] is True
                assert err["details"]["state"] == "running"

            rid_resend = str(uuid4())
            with Session(engine) as s, s.begin():
                s.add(
                    CubeLog(
                        occurred_at=now,
                        instance=instance,
                        level="info",
                        message="Waiting for query",
                        request_id=rid_resend,
                        tenant_id=tenant,
                        detail={"waiting_for": rid_first},
                    )
                )
            token = request_id_var.set(rid_resend)
            try:
                resend = mcp.dispatch(
                    _call("cube_query", {**QUERY_ARGS, "query": base}), sess, service
                )
            finally:
                request_id_var.reset(token)
            resend_err = json.loads(resend["content"][1]["text"])["error"]
            assert resend_err["code"] == "INVALID_PARAMS"
            assert resend_err["retryable"] is False
            assert resend_err["details"]["reason"] == "result_too_large"
            assert "state" not in resend_err["details"]
    finally:
        with Session(engine) as s, s.begin():
            s.execute(delete(CubeLog).where(CubeLog.instance == instance))
            s.execute(delete(QueryLog).where(QueryLog.tenant_id == tenant))
        engine.dispose()
