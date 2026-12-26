from __future__ import annotations

from typing import Any

import pytest

from contracts.errors import InvalidRequestError
from contracts.flow import FlowNode, FlowSpec
from modules.flow import checks
from modules.flow import graph as graph_module
from modules.flow.repository import SAMPLE_MAX_BYTES, trim_sample


def _node(kind: str, **config: Any) -> FlowNode:
    return FlowNode(id=f"{kind}_1", kind=kind, label=kind, config=config)


def test_a_freshly_added_node_says_what_it_is_missing() -> None:

    assert "没填地址" in checks.problems_of(_node("http"))
    assert "没选数据源" in checks.problems_of(_node("database"))
    assert "没选数据集，也未配置首次创建的表结构" in checks.problems_of(_node("land"))


def test_every_kind_has_a_checker_or_deliberately_none() -> None:

    from contracts.flow import NODE_CONFIG_MODELS

    unchecked = set(NODE_CONFIG_MODELS) - set(checks._CHECKERS) - {"start", "end"}
    assert not unchecked, f"这些类型没有运行前检查：{unchecked}"


def test_transform_steps_reuse_the_real_compiler() -> None:

    node = _node("transform", mode="steps", steps=[{"kind": "aggregate"}])
    assert checks.problems_of(node) == ["第 1 步「聚合」一个指标都没有"]


def test_upsert_without_a_primary_key_is_caught() -> None:

    node = _node("write", connection_id="c1", table="t", mode="upsert")
    assert any("清空整表" in p for p in checks.problems_of(node))


def test_all_problems_are_reported_at_once() -> None:

    graph = graph_module.build(
        graph_module.normalize(
            FlowSpec(
                nodes=[_node("http"), _node("land")],
                edges=[{"source": "http_1", "target": "land_1"}],
            )
        )
    )
    with pytest.raises(InvalidRequestError) as caught:
        checks.require_ready(graph)
    message = caught.value.message
    assert "没填地址" in message and "没选数据集" in message
    assert "2 处" in message


def test_single_node_debug_only_checks_that_node() -> None:

    graph = graph_module.build(
        graph_module.normalize(
            FlowSpec(
                nodes=[_node("template", template="x"), _node("land")],
                edges=[{"source": "template_1", "target": "land_1"}],
            )
        )
    )
    checks.require_ready(graph, only="template_1")
    with pytest.raises(InvalidRequestError):
        checks.require_ready(graph, only="land_1")


def test_sample_is_capped_by_bytes_not_by_row_count() -> None:

    fat = [{"payload": "x" * 5_000_000} for _ in range(3)]
    trimmed = trim_sample(fat)
    size = len(str(trimmed).encode())
    assert size < SAMPLE_MAX_BYTES, f"裁完还有 {size} 字节"
    assert "…（共 5000000 字符）" in trimmed[0]["payload"], "截断要看得见，不能悄悄截短"


def test_short_values_are_left_alone() -> None:

    assert trim_sample([{"a": "1", "n": 2, "d": None}]) == [{"a": "1", "n": 2, "d": None}]


def test_nested_columns_become_json_text_instead_of_blocking_the_node() -> None:

    from modules.flow.nodes import _arrow_table

    rows = [
        {"id": "1", "payload": [{"v": {"x": 1}}]},
        {"id": "2", "payload": [{"v": "文本"}]},
    ]
    table, flattened = _arrow_table(rows, source="取数")
    assert flattened == ["payload"], "只改装不下的那一列"
    assert table.num_rows == 2
    assert table.column("id").to_pylist() == ["1", "2"], "旁边的列不动"
    assert table.column("payload").to_pylist()[1] == '[{"v": "文本"}]'


def test_scalar_conflicts_are_refused_not_quietly_unified() -> None:

    from modules.flow.nodes import _arrow_table

    with pytest.raises(InvalidRequestError) as caught:
        _arrow_table([{"amount": 100}, {"amount": "一百"}], source="取数")
    message = caught.value.message
    assert "「amount」" in message and "整数" in message and "文本" in message


def test_a_column_that_is_only_sometimes_null_is_fine() -> None:

    from modules.flow.nodes import _arrow_table

    table, flattened = _arrow_table([{"a": "1"}, {"a": None}], source="x")
    assert table.num_rows == 2
    assert flattened == []


def test_a_summary_never_cuts_an_id_in_half() -> None:

    from modules.flow.nodes import NOTE_MAX_CHARS, brief

    task_id = "ee6fd26e-91df-49f4-aaf8-35403032b04b"
    assert len(task_id) == 36
    assert brief(task_id) == task_id, "一个 uuid 必须完整显示"

    long = "x" * (NOTE_MAX_CHARS + 20)
    cut = brief(long)
    assert cut.endswith("…"), "截了就要说截了"
    assert len(cut) == NOTE_MAX_CHARS + 1


def test_a_summary_stays_on_one_line() -> None:

    from modules.flow.nodes import brief

    assert "\n" not in brief("第一行\n第二行")


def test_a_legacy_poll_config_is_converted_not_rejected() -> None:

    from contracts.flow import PollConfig

    legacy = PollConfig.model_validate({"url": "x", "interval_seconds": 3, "max_attempts": 20})
    assert legacy.timeout_seconds == 60, "3 秒 × 20 次 = 60 秒的预算"
    assert not hasattr(legacy, "max_attempts")

    both = PollConfig.model_validate({"max_attempts": 20, "timeout_seconds": 300})
    assert both.timeout_seconds == 300


def test_the_poll_budget_counts_real_time_not_attempts(tmp_path) -> None:

    import time
    from unittest.mock import Mock

    from contracts.errors import InvalidRequestError
    from contracts.flow import FlowNode
    from modules.flow import nodes

    calls = {"n": 0}

    def slow_never_ready(*_args: object, **_kwargs: object) -> object:
        calls["n"] += 1
        time.sleep(0.3)
        return nodes.Fetched.of({"data": None}, tmp_path / f"poll-{calls['n']}.json")

    node = FlowNode(
        id="p",
        kind="poll",
        label="取回结果",
        config={"url": "https://x/y", "interval_seconds": 1, "timeout_seconds": 5},
    )
    ctx = Mock()
    ctx.pool.render = lambda s: s
    ctx.pool.render_map = lambda m: m
    ctx.should_stop = lambda: ""
    ctx.resume = None

    original = nodes._fetch
    nodes._fetch = slow_never_ready  # type: ignore[assignment]
    try:
        started = time.perf_counter()
        with pytest.raises(InvalidRequestError) as caught:
            nodes.run_poll(node, ctx)
        elapsed = time.perf_counter() - started
    finally:
        nodes._fetch = original  # type: ignore[assignment]

    assert elapsed <= 6.5, f"说好最多 5 秒，实际跑了 {elapsed:.1f} 秒"

    assert calls["n"] < 5, "请求本身的耗时要算进预算里"
    assert "5 秒" in caught.value.message, "报错要说总时长，不是让人自己乘"


def test_the_poll_error_says_what_to_do() -> None:

    from contracts.flow import PollConfig

    config = PollConfig(url="x", interval_seconds=10, timeout_seconds=600)
    assert config.timeout_seconds == 600

    from modules.flow.nodes import _spell_seconds

    assert _spell_seconds(600) == "10 分钟", "600 秒读作 10 分钟更快"
    assert _spell_seconds(45) == "45 秒"
    assert _spell_seconds(372) == "6 分 12 秒"


def test_reading_a_graph_hands_back_the_current_field_shape() -> None:

    from contracts.flow import FlowNode, FlowSpec
    from modules.flow.graph import migrate_configs

    legacy = FlowSpec(
        nodes=[
            FlowNode(
                id="p",
                kind="poll",
                label="取回结果",
                config={"url": "x", "interval_seconds": 60, "max_attempts": 6},
            )
        ],
        edges=[],
    )
    config = migrate_configs(legacy).nodes[0].config
    assert config["timeout_seconds"] == 360, "60 秒 × 6 次 = 6 分钟"
    assert "max_attempts" not in config, "旧键不该再露给前端"


def test_a_half_configured_node_survives_being_read() -> None:

    from contracts.flow import FlowNode, FlowSpec
    from modules.flow.graph import migrate_configs

    broken = FlowSpec(
        nodes=[FlowNode(id="x", kind="poll", label="半成品", config={"没这个字段": 1})],
        edges=[],
    )
    assert migrate_configs(broken).nodes[0].config == {"没这个字段": 1}, "原样放回去"


def test_a_post_node_is_not_retried() -> None:

    from contracts.flow import FlowNode
    from modules.flow.checks import safe_to_repeat as _safe_to_repeat

    post = FlowNode(id="s", kind="http", label="提交取数任务", config={"method": "POST"})
    get = FlowNode(id="g", kind="http", label="拉一批", config={"method": "GET"})
    assert not _safe_to_repeat(post)
    assert _safe_to_repeat(get)

    assert _safe_to_repeat(FlowNode(id="p", kind="poll", label="取回结果", config={}))

    assert not _safe_to_repeat(FlowNode(id="l", kind="land", label="落地", config={}))
    assert not _safe_to_repeat(FlowNode(id="w", kind="write", label="写回", config={}))


def test_retry_on_a_post_node_actually_runs_once() -> None:

    from unittest.mock import Mock

    from contracts.errors import ErrorCode, UpstreamError
    from contracts.flow import FlowNode, NodeRetry
    from modules.flow import engine as engine_module
    from modules.flow import nodes as nodes_module

    calls = {"n": 0}

    def always_502(_node: object, _ctx: object) -> object:
        calls["n"] += 1
        raise UpstreamError("上游 502", code=ErrorCode.UPSTREAM_ERROR)

    node = FlowNode(
        id="s",
        kind="http",
        label="提交取数任务",
        config={"method": "POST"},
        retry=NodeRetry(attempts=3, interval_seconds=0.1),
    )

    original = nodes_module.RUNNERS.get("http")
    nodes_module.RUNNERS["http"] = always_502  # type: ignore[assignment]
    try:
        with pytest.raises(UpstreamError):
            engine_module.GraphEngine._attempt(node, Mock())
    finally:
        if original is not None:
            nodes_module.RUNNERS["http"] = original

    assert calls["n"] == 1, f"POST 节点只该跑一次，实际跑了 {calls['n']} 次"


def test_the_request_timeout_is_per_node_and_can_be_unlimited() -> None:

    from contracts.flow import FlowNode

    assert FlowNode(id="a", kind="http", label="x").request_timeout_seconds == 60
    assert (
        FlowNode(id="a", kind="http", label="x", request_timeout_seconds=0).request_timeout_seconds
        == 0
    )


def test_a_retry_that_will_not_apply_is_reported_before_running() -> None:

    from contracts.flow import FlowNode, NodeRetry
    from modules.flow import checks

    post = FlowNode(
        id="s",
        kind="http",
        label="提交取数任务",
        config={"method": "POST", "url": "https://x/y"},
        retry=NodeRetry(attempts=2, interval_seconds=3),
    )
    problems = checks.problems_of(post)
    assert any("不能重试" in p for p in problems), problems

    get = FlowNode(
        id="g",
        kind="http",
        label="拉一批",
        config={"method": "GET", "url": "https://x/y"},
        retry=NodeRetry(attempts=2, interval_seconds=3),
    )
    assert not any("不能重试" in p for p in checks.problems_of(get))


def test_the_poll_stops_promptly_when_asked(tmp_path) -> None:

    import time
    from unittest.mock import Mock

    from contracts.errors import RunCancelledError
    from contracts.flow import FlowNode
    from modules.flow import nodes

    asked = {"at": None}

    def never_ready(*_args: object, **_kwargs: object) -> object:
        asked["at"] = asked["at"] or time.monotonic()
        return nodes.Fetched.of({"data": None}, tmp_path / "poll.json")

    node = FlowNode(
        id="p",
        kind="poll",
        label="取回结果",
        config={"url": "https://x/y", "interval_seconds": 30, "timeout_seconds": 600},
    )
    ctx = Mock()
    ctx.pool.render = lambda s: s
    ctx.pool.render_map = lambda m: m
    ctx.resume = None

    ctx.should_stop = lambda: "已停止" if asked["at"] and time.monotonic() - asked["at"] > 1 else ""

    original = nodes._fetch
    nodes._fetch = never_ready  # type: ignore[assignment]
    try:
        started = time.perf_counter()
        with pytest.raises(RunCancelledError):
            nodes.run_poll(node, ctx)
        elapsed = time.perf_counter() - started
    finally:
        nodes._fetch = original  # type: ignore[assignment]
    assert elapsed < 5, f"按了停止还等了 {elapsed:.1f} 秒"
