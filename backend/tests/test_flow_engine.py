from __future__ import annotations

import json
import tempfile
from pathlib import Path

import httpx
import pytest
from pydantic import ValidationError

from contracts.errors import AppError, ErrorCode, InvalidRequestError
from contracts.flow import (
    FlowNode,
    FlowSpec,
    HttpConfig,
    NodePosition,
    NodeRetry,
    StepResult,
)
from contracts.outbound_policy import OutboundPolicyRules
from modules.flow import graph as flow_graph
from modules.flow.engine import GraphEngine
from modules.flow.nodes import RUNNERS, NodeOutput
from modules.flow.variables import VariablePool


def _raw(nodes: list[tuple[str, str, str, dict]], edges: list[tuple[str, str]]) -> FlowSpec:

    return FlowSpec.model_validate(
        {
            "nodes": [{"id": i, "kind": k, "label": name, "config": c} for i, k, name, c in nodes],
            "edges": [{"source": s, "target": t} for s, t in edges],
        }
    )


def _spec(nodes: list[tuple[str, str, str, dict]], edges: list[tuple[str, str]]) -> FlowSpec:

    return flow_graph.normalize(_raw(nodes, edges))


def test_pool_renders_scalar_reference() -> None:
    pool = VariablePool()
    pool.publish("取 token", value="abc123")
    assert pool.render("Bearer {{取 token}}") == "Bearer abc123"


def test_pool_renders_inside_url() -> None:

    pool = VariablePool()
    pool.publish("提交任务", value="run-42")
    assert pool.render("/run/{{提交任务}}/result") == "/run/run-42/result"


def test_pool_refuses_unknown_reference() -> None:

    pool = VariablePool()
    pool.publish("A", value=1)
    with pytest.raises(AppError, match="不存在或还没执行"):
        pool.render("{{B}}")


def test_pool_keeps_rows_separate_from_value() -> None:
    pool = VariablePool()
    pool.publish("拉数", value=[{"a": 1}], rows=[{"a": 1}, {"a": 2}])
    assert len(pool.rows_of("拉数")) == 2


def test_pool_exposes_row_count() -> None:

    pool = VariablePool()
    pool.publish("清洗", rows=[{"a": 1}, {"a": 2}])
    pool.publish("空的", rows=[])
    assert pool.render("{{清洗.count}}") == "2"
    assert pool.render("{{空的.count}}") == "0"


def test_accepts_linear_chain() -> None:
    graph = flow_graph.build(
        _spec(
            [
                ("a", "http", "取 token", {"pluck": "$.x"}),
                ("b", "http", "拉数", {"url": "/{{取 token}}"}),
                ("c", "land", "落地", {"dataset_id": "s"}),
            ],
            [("a", "b"), ("b", "c")],
        )
    )
    assert [graph.nodes[r].kind for r in graph.roots] == ["start"]


def test_accepts_parallel_branches_that_merge() -> None:

    graph = flow_graph.build(
        _spec(
            [
                ("start", "http", "认证", {"pluck": "$.t"}),
                ("l", "http", "拉左边", {"url": "/{{认证}}"}),
                ("r", "http", "拉右边", {"url": "/{{认证}}"}),
                ("land", "land", "落地", {"dataset_id": "s"}),
            ],
            [("start", "l"), ("start", "r"), ("l", "land"), ("r", "land")],
        )
    )
    assert graph.indegree["land"] == 2, "汇聚点要等两个分支都完成"


def test_canvas_position_does_not_reach_node_config() -> None:

    node = FlowNode(
        id="a",
        kind="http",
        label="取数",
        config={"url": "https://upstream.example.com/x"},
        position=NodePosition(x=120, y=40),
    )

    assert node.position is not None and node.position.x == 120

    HttpConfig.model_validate(node.config)
    with pytest.raises(ValidationError):
        FlowNode(id="b", kind="http", label="错的", config={}, x=1)  # type: ignore[call-arg]


def test_rejects_reference_to_sibling_branch() -> None:

    with pytest.raises(AppError, match="不在这个节点的上游"):
        flow_graph.build(
            _spec(
                [
                    ("a", "http", "A", {}),
                    ("b", "http", "B", {"url": "{{C}}"}),
                    ("c", "http", "C", {}),
                ],
                [("a", "b"), ("a", "c")],
            )
        )


def test_iterate_may_reference_its_own_item() -> None:

    spec = _spec(
        [
            ("a", "http", "列表", {"url": "https://upstream.example.com/l"}),
            ("b", "iterate", "逐个拉", {"url": "https://upstream.example.com/d/{{item.id}}"}),
        ],
        [("a", "b")],
    )
    flow_graph.build(spec)


def test_loop_may_reference_its_own_cursor() -> None:
    spec = _spec(
        [
            (
                "l",
                "loop",
                "翻页",
                {
                    "url": "https://upstream.example.com/x",
                    "query": {"cursor": "{{loop.cursor}}"},
                },
            )
        ],
        [],
    )
    flow_graph.build(spec)


def test_item_is_not_a_free_pass_for_other_nodes() -> None:

    spec = _spec(
        [("a", "http", "取数", {"url": "https://upstream.example.com/{{item.id}}"})],
        [],
    )
    with pytest.raises(AppError, match="没有这个节点"):
        flow_graph.build(spec)


def test_secret_reference_passes_validation_for_any_node() -> None:
    spec = _spec(
        [
            (
                "a",
                "http",
                "取数",
                {
                    "url": "https://upstream.example.com/x",
                    "headers": {"Authorization": "Bearer {{secret.apm}}"},
                },
            )
        ],
        [],
    )
    flow_graph.build(spec)


def test_rejects_reference_to_missing_node() -> None:
    with pytest.raises(AppError, match="没有这个节点"):
        flow_graph.build(_spec([("a", "http", "A", {"url": "{{幽灵}}"})], []))


def test_rejects_duplicate_node_codes() -> None:

    spec = _raw(
        [
            ("s", "start", "开始", {}),
            ("dup", "http", "取数 A", {}),
            ("dup", "http", "取数 B", {}),
            ("e", "end", "结束", {}),
        ],
        [("s", "dup"), ("dup", "e")],
    )
    with pytest.raises(AppError, match="编码重复"):
        flow_graph.build(spec)


def test_allows_duplicate_names_when_nobody_references_them() -> None:

    spec = _spec(
        [
            ("a", "http", "取数", {"url": "https://upstream.example.com/1"}),
            ("b", "http", "取数", {"url": "https://upstream.example.com/2"}),
        ],
        [],
    )
    flow_graph.build(spec)


def test_rejects_an_ambiguous_name_only_when_it_is_referenced() -> None:

    spec = _spec(
        [
            ("a", "http", "取数", {"url": "https://upstream.example.com/1"}),
            ("b", "http", "取数", {"url": "https://upstream.example.com/2"}),
            ("c", "transform", "汇总", {"sql": "SELECT '{{取数.count}}'"}),
        ],
        [("a", "c"), ("b", "c")],
    )
    with pytest.raises(AppError, match="同时指向 2 个节点"):
        flow_graph.build(spec)


def test_rejects_cycle() -> None:
    spec = _spec([("a", "http", "A", {}), ("b", "http", "B", {})], [("a", "b"), ("b", "a")])
    with pytest.raises(AppError, match="环"):
        flow_graph.build(spec)


def test_rejects_nodes_after_land() -> None:

    with pytest.raises(AppError, match="只能接「结束」"):
        flow_graph.build(
            _spec(
                [("a", "http", "A", {}), ("b", "land", "落地", {}), ("c", "http", "C", {})],
                [("a", "b"), ("b", "c")],
            )
        )


def test_a_node_not_connected_to_start_blocks_publishing() -> None:

    with pytest.raises(AppError, match="没有上游"):
        flow_graph.require_complete(
            flow_graph.build(
                _raw(
                    [
                        ("s", "start", "开始", {}),
                        ("t", "transform", "转换", {"sql": "SELECT 1"}),
                        ("e", "end", "结束", {}),
                    ],
                    [("s", "e")],
                )
            )
        )


def test_rejects_empty_flow() -> None:
    with pytest.raises(AppError, match="空的"):
        flow_graph.build(_spec([], []))


def test_duplicate_edges_do_not_inflate_indegree() -> None:

    graph = flow_graph.build(
        _spec(
            [("a", "http", "A", {}), ("b", "land", "落地", {"dataset_id": "s"})],
            [("a", "b"), ("a", "b")],
        )
    )
    assert graph.indegree["b"] == 1


def test_input_nodes_lists_direct_upstream_by_code() -> None:

    graph = flow_graph.build(
        _spec(
            [
                ("l", "http", "左", {}),
                ("r", "http", "右", {}),
                ("m", "land", "落地", {"dataset_id": "s"}),
            ],
            [("l", "m"), ("r", "m")],
        )
    )
    assert sorted(flow_graph.input_nodes(graph, "m")) == ["l", "r"]


def _branch_spec() -> FlowSpec:

    return flow_graph.normalize(
        FlowSpec.model_validate(
            {
                "nodes": [
                    {"id": "src", "kind": "http", "label": "取数", "config": {}},
                    {
                        "id": "cond",
                        "kind": "condition",
                        "label": "有数据吗",
                        "config": {
                            "conditions": [{"left": "{{取数.rows}}", "operator": "not_empty"}]
                        },
                    },
                    {"id": "yes", "kind": "land", "label": "落地", "config": {"dataset_id": "s"}},
                    {
                        "id": "no",
                        "kind": "transform",
                        "label": "告警",
                        "config": {"sql": "SELECT 1"},
                    },
                ],
                "edges": [
                    {"source": "src", "target": "cond"},
                    {"source": "cond", "target": "yes", "handle": "true"},
                    {"source": "cond", "target": "no", "handle": "false"},
                ],
            }
        )
    )


def test_accepts_condition_with_labelled_handles() -> None:
    graph = flow_graph.build(_branch_spec())
    handles = {handle for _, handle in graph.downstream["cond"]}
    assert handles == {"true", "false"}


def test_rejects_condition_edge_without_handle() -> None:

    spec = _branch_spec()
    spec.edges[1].handle = None
    with pytest.raises(AppError, match="标明走 true 还是 false"):
        flow_graph.build(spec)


def test_rejects_handle_on_non_condition_node() -> None:

    spec = _branch_spec()
    spec.edges[0].handle = "true"
    with pytest.raises(AppError, match="只有条件节点才有"):
        flow_graph.build(spec)


@pytest.mark.parametrize(
    ("operator", "left", "right", "expected"),
    [
        ("eq", "abc", "abc", True),
        ("eq", "abc", "abd", False),
        ("ne", "abc", "abd", True),
        ("contains", "hello world", "world", True),
        ("not_contains", "hello", "world", True),
        ("gt", "10", "9", True),
        ("gt", "9", "10", False),
        ("gte", "10", "10", True),
        ("lt", "1", "2", True),
        ("lte", "2", "2", True),
        ("empty", "", "", True),
        ("empty", "x", "", False),
        ("not_empty", "x", "", True),
    ],
)
def test_condition_operators(operator: str, left: str, right: str, expected: bool) -> None:
    from modules.flow.nodes import _compare

    assert _compare(left, operator, right) is expected


def test_numeric_comparison_treats_strings_as_numbers() -> None:

    from modules.flow.nodes import _compare

    assert _compare("10", "gt", "9") is True


def test_numeric_comparison_on_non_numbers_errors_clearly() -> None:
    from modules.flow.nodes import _compare

    with pytest.raises(AppError, match="没法做数值比较"):
        _compare("abc", "gt", "1")


def test_merge_after_branch_ignores_skipped_upstream() -> None:

    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, _gather_input

    pool = VariablePool()
    pool.publish("走了的分支", rows=[{"a": 1}, {"a": 2}])

    ctx = Mock(spec=NodeContext)
    ctx.pool = pool
    ctx.inputs = ["走了的分支", "没走的分支"]

    node = Mock()
    node.label = "汇总"
    assert len(_gather_input(ctx, node)) == 2


def test_merge_errors_when_every_upstream_was_skipped() -> None:

    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, _gather_input

    ctx = Mock(spec=NodeContext)
    ctx.pool = VariablePool()
    ctx.inputs = ["甲", "乙"]

    node = Mock()
    node.label = "汇总"
    with pytest.raises(AppError, match="一个都没产出"):
        _gather_input(ctx, node)


def _bounded(nodes, edges):  # type: ignore[no-untyped-def]
    return _raw(
        [("s", "start", "开始", {}), *nodes, ("e", "end", "结束", {})],
        edges,
    )


def test_rejects_two_start_nodes() -> None:
    spec = _raw(
        [("s1", "start", "开始", {}), ("s2", "start", "开始2", {}), ("e", "end", "结束", {})],
        [("s1", "e"), ("s2", "e")],
    )
    with pytest.raises(AppError, match="有且只有一个「开始」"):
        flow_graph.build(spec)


def test_rejects_missing_end_node() -> None:
    spec = _raw(
        [("s", "start", "开始", {}), ("a", "http", "取数", {})],
        [("s", "a")],
    )
    with pytest.raises(AppError, match="有且只有一个「结束」"):
        flow_graph.build(spec)


def test_an_incomplete_graph_still_runs_but_cannot_be_published() -> None:

    spec = _bounded(
        [("a", "http", "取数", {}), ("b", "http", "岔路", {})],
        [("s", "a"), ("s", "b"), ("a", "e")],
    )
    graph = flow_graph.build(spec)

    with pytest.raises(AppError, match="走不到「结束」"):
        flow_graph.require_complete(graph)


def test_a_node_with_no_upstream_blocks_publishing() -> None:

    spec = _bounded(
        [("a", "http", "取数", {}), ("b", "http", "没连上的", {})],
        [("s", "a"), ("a", "e")],
    )
    with pytest.raises(AppError, match="连不到「开始」"):
        flow_graph.require_complete(flow_graph.build(spec))


def test_a_dangling_node_is_never_executed() -> None:

    spec = _bounded(
        [("a", "http", "取数", {}), ("b", "database", "悬空的直连", {})],
        [("s", "a"), ("a", "e")],
    )
    assert flow_graph.build(spec).roots == ["s"]


def test_rejects_edge_into_start() -> None:
    spec = _bounded([("a", "http", "取数", {})], [("s", "a"), ("a", "e"), ("a", "s")])
    with pytest.raises(AppError, match="是入口，不能有上游"):
        flow_graph.build(spec)


def test_land_may_only_be_followed_by_end() -> None:
    spec = _bounded(
        [("l", "land", "落地", {"dataset_id": "x"}), ("t", "template", "后续", {"template": "x"})],
        [("s", "l"), ("l", "t"), ("t", "e")],
    )
    with pytest.raises(AppError, match="只能接「结束」"):
        flow_graph.build(spec)


def test_normalize_is_identity_when_boundaries_exist() -> None:

    spec = _bounded([("a", "http", "取数", {})], [("s", "a"), ("a", "e")])
    assert flow_graph.normalize(spec) == spec


def test_normalize_wires_legacy_graph_between_boundaries() -> None:

    legacy = _raw(
        [("a", "http", "取数", {}), ("b", "land", "落地", {"dataset_id": "x"})],
        [("a", "b")],
    )
    fixed = flow_graph.normalize(legacy)
    graph = flow_graph.build(fixed)
    start = next(n for n in fixed.nodes if n.kind == "start")
    end = next(n for n in fixed.nodes if n.kind == "end")
    assert graph.roots == [start.id]
    assert [t for t, _ in graph.downstream["b"]] == [end.id]


def test_start_params_are_overridable_at_run_time() -> None:
    from modules.flow.nodes import run_start

    node = FlowNode(id="s", kind="start", label="开始", config={"params": {"year": "2026"}})
    ctx = _ctx()
    ctx.params = {"year": "2025", "scenario": "Actual"}  # type: ignore[attr-defined]
    output = run_start(node, ctx)  # type: ignore[arg-type]
    assert output.value == {"year": "2025", "scenario": "Actual"}
    assert "改了 scenario、year" in output.note


def test_passing_the_default_value_back_is_not_an_override() -> None:

    from modules.flow.nodes import run_start

    node = FlowNode(id="s", kind="start", label="开始", config={"params": {"year": "2026"}})
    ctx = _ctx()
    ctx.params = {"year": "2026"}  # type: ignore[attr-defined]
    assert "改了" not in run_start(node, ctx).note  # type: ignore[arg-type]


def test_aggregate_concat_merges_every_branch_that_produced() -> None:
    from modules.flow.nodes import run_aggregate

    ctx = _ctx()
    ctx.pool.publish("A", rows=[{"id": 1}])  # type: ignore[attr-defined]
    ctx.pool.publish("B", rows=[{"id": 2}, {"id": 1}])  # type: ignore[attr-defined]
    ctx.inputs = ["A", "B", "没跑的"]  # type: ignore[attr-defined]
    node = FlowNode(id="g", kind="aggregate", label="汇总", config={"mode": "concat"})
    assert run_aggregate(node, ctx).rows == [{"id": 1}, {"id": 2}, {"id": 1}]  # type: ignore[arg-type]


def test_aggregate_can_dedupe_by_business_key() -> None:
    from modules.flow.nodes import run_aggregate

    ctx = _ctx()
    ctx.pool.publish("A", rows=[{"id": 1, "v": "旧"}])  # type: ignore[attr-defined]
    ctx.pool.publish("B", rows=[{"id": 1, "v": "新"}, {"id": 2, "v": "x"}])  # type: ignore[attr-defined]
    ctx.inputs = ["A", "B"]  # type: ignore[attr-defined]
    node = FlowNode(
        id="g", kind="aggregate", label="汇总", config={"mode": "concat", "dedupe_by": ["id"]}
    )
    rows = run_aggregate(node, ctx).rows  # type: ignore[arg-type]
    assert rows == [{"id": 1, "v": "旧"}, {"id": 2, "v": "x"}], "保留先出现的那一行"


def test_aggregate_first_takes_the_branch_that_actually_ran() -> None:

    from modules.flow.nodes import run_aggregate

    ctx = _ctx()
    ctx.pool.publish("走了的", rows=[{"id": 1}])  # type: ignore[attr-defined]
    ctx.pool.publish("没走的", rows=[])  # type: ignore[attr-defined]
    ctx.inputs = ["没走的", "走了的"]  # type: ignore[attr-defined]
    node = FlowNode(id="g", kind="aggregate", label="汇总", config={"mode": "first"})
    assert run_aggregate(node, ctx).rows == [{"id": 1}]  # type: ignore[arg-type]


def test_aggregate_needs_at_least_two_upstreams() -> None:
    spec = _spec(
        [("a", "http", "取数", {}), ("g", "aggregate", "汇总", {})],
        [("a", "g")],
    )
    with pytest.raises(AppError, match="至少要接两条上游"):
        flow_graph.build(spec)


def test_loop_stops_when_the_cursor_runs_out(monkeypatch: pytest.MonkeyPatch) -> None:

    from modules.flow import nodes as node_module

    pages = {
        "": {"rows": [{"i": 1}], "next": "c1"},
        "c1": {"rows": [{"i": 2}], "next": "c2"},
        "c2": {"rows": [{"i": 3}], "next": ""},
    }
    seen: list[str] = []

    def fake_request(ctx, *, method, url, headers, query, body=""):  # type: ignore[no-untyped-def]
        cursor = query.get("cursor", "")
        seen.append(cursor)
        return pages[cursor]

    monkeypatch.setattr(node_module, "_request", fake_request)
    node = FlowNode(
        id="l",
        kind="loop",
        label="翻页",
        config={
            "url": "https://upstream.example.com/x",
            "query": {"cursor": "{{loop.cursor}}"},
            "items_path": "$.rows",
            "cursor_path": "$.next",
        },
    )
    output = node_module.run_loop(node, _ctx())  # type: ignore[arg-type]
    assert seen == ["", "c1", "c2"]
    assert output.rows == [{"i": 1}, {"i": 2}, {"i": 3}]
    assert "3 轮" in output.note


def test_loop_refuses_to_spin_forever(monkeypatch: pytest.MonkeyPatch) -> None:

    from modules.flow import nodes as node_module

    monkeypatch.setattr(
        node_module,
        "_request",
        lambda ctx, **kw: {"rows": [], "next": "永远有下一页"},
    )
    node = FlowNode(
        id="l",
        kind="loop",
        label="翻页",
        config={
            "url": "https://upstream.example.com/x",
            "cursor_path": "$.next",
            "max_iterations": 3,
        },
    )
    with pytest.raises(AppError, match="转了 3 轮"):
        node_module.run_loop(node, _ctx())  # type: ignore[arg-type]


def test_file_node_refuses_paths_outside_the_data_root(tmp_path: Path) -> None:

    from modules.flow.nodes import run_file

    ctx = _ctx()
    ctx.data_root = tmp_path  # type: ignore[attr-defined]
    node = FlowNode(
        id="f", kind="file", label="读文件", config={"path": "../../etc/passwd", "format": "csv"}
    )
    with pytest.raises(AppError, match="超出了数据目录"):
        run_file(node, ctx)  # type: ignore[arg-type]


def test_file_node_parses_csv_from_the_data_root(tmp_path: Path) -> None:
    from modules.flow.nodes import run_file

    (tmp_path / "x.csv").write_text("a,b\n1,2\n3,4\n", encoding="utf-8")
    ctx = _ctx()
    ctx.data_root = tmp_path  # type: ignore[attr-defined]
    node = FlowNode(id="f", kind="file", label="读文件", config={"path": "x.csv"})
    assert run_file(node, ctx).rows == [{"a": "1", "b": "2"}, {"a": "3", "b": "4"}]  # type: ignore[arg-type]


def test_file_node_wants_exactly_one_of_url_or_path() -> None:
    from modules.flow.nodes import run_file

    node = FlowNode(id="f", kind="file", label="读文件", config={})
    with pytest.raises(AppError, match="二选一"):
        run_file(node, _ctx())  # type: ignore[arg-type]


def test_database_node_rejects_anything_but_a_single_select() -> None:

    from core.sql_gate import assert_single_select

    for sql in ("DELETE FROM t", "SELECT 1; DROP TABLE t", "UPDATE t SET a = 1"):
        with pytest.raises(AppError):
            assert_single_select(sql)
    assert_single_select("SELECT * FROM t")


def test_notify_wraps_the_message_for_each_channel(monkeypatch: pytest.MonkeyPatch) -> None:
    from modules.flow import nodes as node_module

    sent: dict[str, str] = {}

    def fake_request(ctx, *, method, url, headers, query, body=""):  # type: ignore[no-untyped-def]
        sent["body"] = body
        return {}

    monkeypatch.setattr(node_module, "_request", fake_request)
    ctx = _ctx()
    ctx.pool.publish("清洗", rows=[{"a": 1}, {"a": 2}])  # type: ignore[attr-defined]
    ctx.inputs = ["清洗"]  # type: ignore[attr-defined]
    node = FlowNode(
        id="n",
        kind="notify",
        label="播报",
        config={
            "channel": "feishu",
            "url": "https://upstream.example.com/hook",
            "template": "落地 {{ count }} 行",
        },
    )
    node_module.run_notify(node, ctx)  # type: ignore[arg-type]
    assert json.loads(sent["body"]) == {"msg_type": "text", "content": {"text": "落地 2 行"}}


def test_secret_reference_resolves_outside_the_node_namespace() -> None:
    pool = VariablePool({"apm_token": "s3cr3t-value"})
    assert pool.render("Bearer {{secret.apm_token}}") == "Bearer s3cr3t-value"

    assert pool.known() == []


def test_unknown_secret_says_where_to_create_it() -> None:
    pool = VariablePool({})
    with pytest.raises(AppError, match="平台 → 凭证"):
        pool.render("{{secret.没建过的}}")


def test_secret_values_are_masked_on_the_way_out() -> None:

    from modules.flow.engine import _redactor

    pool = VariablePool({"tk": "s3cr3t-value"})
    redact = _redactor(pool)
    step = redact(
        StepResult(
            node_id="a",
            label="取数",
            kind="http",
            status="failed",
            error="401 for header Authorization: Bearer s3cr3t-value",
            sample=[{"echo": "s3cr3t-value"}],
        )
    )
    assert "s3cr3t-value" not in (step.error or "")
    assert "s3cr3t-value" not in json.dumps(step.sample)


def _ctx() -> object:

    from modules.flow.nodes import NodeContext

    return NodeContext(
        pool=VariablePool(),
        session=None,  # type: ignore[arg-type]
        session_factory=None,  # type: ignore[arg-type]
        data_root=Path(tempfile.mkdtemp(prefix="flow-test-")),
        outbound_policy=OutboundPolicyRules(),
        client=None,  # type: ignore[arg-type]
        inputs=[],
    )


def _rows(output: NodeOutput) -> list[dict]:

    if output.frame is not None:
        return output.frame.materialize(limit=1_000_000, label="测试")
    return list(output.rows or [])


def test_retry_gives_up_on_config_errors_immediately(monkeypatch: pytest.MonkeyPatch) -> None:

    calls = 0

    def boom(node, ctx):  # type: ignore[no-untyped-def]
        nonlocal calls
        calls += 1
        raise InvalidRequestError("SQL 写错了", code=ErrorCode.INVALID_CONFIG)

    monkeypatch.setitem(RUNNERS, "http", boom)
    node = FlowNode(id="a", kind="http", label="取数", retry=NodeRetry(attempts=3))
    with pytest.raises(AppError):
        GraphEngine._attempt(node, _ctx())  # type: ignore[arg-type]
    assert calls == 1


def test_retry_retries_upstream_errors(monkeypatch: pytest.MonkeyPatch) -> None:

    calls = 0

    def flaky(node, ctx):  # type: ignore[no-untyped-def]
        nonlocal calls
        calls += 1
        if calls < 3:
            raise InvalidRequestError("上游返回 503", code=ErrorCode.UPSTREAM_ERROR)
        return NodeOutput(value="ok", rows=[{"a": 1}])

    monkeypatch.setitem(RUNNERS, "http", flaky)
    node = FlowNode(
        id="a", kind="http", label="取数", retry=NodeRetry(attempts=3, interval_seconds=0.1)
    )
    output = GraphEngine._attempt(node, _ctx())  # type: ignore[arg-type]
    assert calls == 3
    assert output.value == "ok"


def test_retry_exhausted_raises_the_last_error(monkeypatch: pytest.MonkeyPatch) -> None:
    calls = 0

    def always(node, ctx):  # type: ignore[no-untyped-def]
        nonlocal calls
        calls += 1
        raise InvalidRequestError("上游返回 503", code=ErrorCode.UPSTREAM_ERROR)

    monkeypatch.setitem(RUNNERS, "http", always)
    node = FlowNode(
        id="a", kind="http", label="取数", retry=NodeRetry(attempts=2, interval_seconds=0.1)
    )
    with pytest.raises(AppError):
        GraphEngine._attempt(node, _ctx())  # type: ignore[arg-type]
    assert calls == 3


def test_connection_errors_are_retryable_without_being_app_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    calls = 0

    def refused(node, ctx):  # type: ignore[no-untyped-def]
        nonlocal calls
        calls += 1
        if calls < 2:
            raise httpx.ConnectError("Connection refused")
        return NodeOutput(value="ok")

    monkeypatch.setitem(RUNNERS, "http", refused)
    node = FlowNode(
        id="a", kind="http", label="取数", retry=NodeRetry(attempts=2, interval_seconds=0.1)
    )
    assert GraphEngine._attempt(node, _ctx()).value == "ok"  # type: ignore[arg-type]
    assert calls == 2


def test_truncate_keeps_target_and_ancestors() -> None:
    spec = _spec(
        [
            ("a", "http", "A", {}),
            ("b", "http", "B", {}),
            ("c", "transform", "C", {"sql": "SELECT 1"}),
            ("d", "land", "落地", {"dataset_id": "s"}),
        ],
        [("a", "b"), ("b", "c"), ("c", "d")],
    )
    sub = flow_graph.truncate_to(spec, "c")

    assert [n.id for n in sub.nodes] == ["start", "a", "b", "c", "end"]
    assert all(e.target != "d" for e in sub.edges), "落地节点不该被裁进来"


def test_truncate_drops_sibling_branches() -> None:

    spec = _spec(
        [
            ("root", "http", "起点", {}),
            ("l", "http", "左", {}),
            ("r", "http", "右", {}),
        ],
        [("root", "l"), ("root", "r")],
    )
    sub = flow_graph.truncate_to(spec, "l")
    assert sorted(n.id for n in sub.nodes) == ["end", "l", "root", "start"]


def test_truncate_keeps_the_enabled_variables() -> None:

    spec = _spec([("a", "http", "A", {"url": "https://x/{{var.scenario}}"})], [])
    spec = spec.model_copy(update={"variables": ["var-id-1"]})
    assert flow_graph.truncate_to(spec, "a").variables == ["var-id-1"]


def test_truncate_rejects_unknown_node() -> None:
    with pytest.raises(AppError, match="不在图里"):
        flow_graph.truncate_to(_spec([("a", "http", "A", {})], []), "nope")


def test_rename_maps_and_keeps_unmapped() -> None:
    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, run_rename

    pool = VariablePool()
    pool.publish("上游", rows=[{"Entity": "E1", "Amount": "1.5", "Extra": "x"}])
    ctx = Mock(spec=NodeContext)
    ctx.pool = pool
    ctx.inputs = ["上游"]

    node = Mock()
    node.label = "改名"
    node.config = {
        "rules": [{"source": "Entity", "target": "entity_id"}],
        "keep_unmapped": True,
    }
    out = run_rename(node, ctx)
    assert out.rows == [{"entity_id": "E1", "Amount": "1.5", "Extra": "x"}]


def test_rename_can_drop_unmapped_columns() -> None:
    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, run_rename

    pool = VariablePool()
    pool.publish("上游", rows=[{"Entity": "E1", "Junk": "x"}])
    ctx = Mock(spec=NodeContext)
    ctx.pool = pool
    ctx.inputs = ["上游"]

    node = Mock()
    node.label = "改名"
    node.config = {
        "rules": [{"source": "Entity", "target": "entity_id"}],
        "keep_unmapped": False,
    }
    assert run_rename(node, ctx).rows == [{"entity_id": "E1"}]


def test_rename_errors_when_no_source_field_matches() -> None:

    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, run_rename

    pool = VariablePool()
    pool.publish("上游", rows=[{"actual_name": 1}])
    ctx = Mock(spec=NodeContext)
    ctx.pool = pool
    ctx.inputs = ["上游"]

    node = Mock()
    node.label = "改名"
    node.config = {"rules": [{"source": "写错的名字", "target": "x"}]}
    with pytest.raises(AppError, match="一个都没在数据里出现"):
        run_rename(node, ctx)


def test_template_renders_with_rows() -> None:
    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, run_template

    pool = VariablePool()
    pool.publish("上游", rows=[{"id": "A"}, {"id": "B"}])
    ctx = Mock(spec=NodeContext)
    ctx.pool = pool
    ctx.inputs = ["上游"]

    node = Mock()
    node.label = "模板"
    node.config = {"template": "{% for r in rows %}{{ r.id }};{% endfor %}共{{ count }}"}
    assert run_template(node, ctx).value == "A;B;共2"


def test_transform_sql_can_reference_start_params() -> None:

    from modules.flow.nodes import run_transform

    ctx = _ctx()
    ctx.pool.publish("开始", value={"year": "2026"})  # type: ignore[attr-defined]
    ctx.pool.publish("取数", rows=[{"y": "2026", "v": 1}, {"y": "2025", "v": 2}])  # type: ignore[attr-defined]
    ctx.inputs = ["取数"]  # type: ignore[attr-defined]
    node = FlowNode(
        id="t",
        kind="transform",
        label="筛年份",
        config={"sql": "SELECT * FROM input WHERE y = '{{开始.year}}'"},
    )
    output = run_transform(node, ctx)  # type: ignore[arg-type]
    assert _rows(output) == [{"y": "2026", "v": 1}]


def _two_upstreams() -> tuple[VariablePool, list[str]]:
    pool = VariablePool()
    pool.publish("http_1", label="取合同", rows=[{"entity_id": "21042", "amount": "100.50"}])
    pool.publish("http_2", label="取主体", rows=[{"code": "21042", "name": "上海示例物流"}])
    return pool, ["http_1", "http_2"]


def _transform(pool: VariablePool, inputs: list[str], sql: str) -> NodeOutput:
    from modules.flow.nodes import run_transform

    ctx = _ctx()
    ctx.pool = pool  # type: ignore[attr-defined]
    ctx.inputs = inputs  # type: ignore[attr-defined]
    node = FlowNode(id="t", kind="transform", label="转换", config={"sql": sql})
    return run_transform(node, ctx)  # type: ignore[arg-type]


def test_each_upstream_is_a_table_named_after_the_node() -> None:

    pool, inputs = _two_upstreams()
    out = _transform(
        pool,
        inputs,
        'SELECT a.entity_id, b.name FROM "取合同" a JOIN "取主体" b ON a.entity_id = b.code',
    )
    assert _rows(out) == [{"entity_id": "21042", "name": "上海示例物流"}]


def test_input_is_still_the_union_of_every_upstream() -> None:

    pool, inputs = _two_upstreams()
    out = _transform(pool, inputs, "SELECT count(*) AS n FROM input")
    assert _rows(out) == [{"n": 2}]


def test_duplicate_node_names_fall_back_to_the_code() -> None:

    pool = VariablePool()
    pool.publish("a_1", label="取数", rows=[{"x": 1}])
    pool.publish("a_2", label="取数", rows=[{"x": 2}])

    assert _rows(_transform(pool, ["a_1", "a_2"], "SELECT * FROM a_1")) == [{"x": 1}]
    with pytest.raises(InvalidRequestError) as caught:
        _transform(pool, ["a_1", "a_2"], 'SELECT * FROM "取数"')
    assert "a_1" in caught.value.message, "报错要说清楚该写哪个名字"


def test_an_unknown_table_says_which_ones_are_available() -> None:

    pool, inputs = _two_upstreams()
    with pytest.raises(InvalidRequestError) as caught:
        _transform(pool, inputs, 'SELECT * FROM "写错了"')
    message = caught.value.message
    assert "取合同" in message and "取主体" in message and "input" in message


def test_transform_output_is_json_serializable() -> None:

    from decimal import Decimal

    from modules.flow.nodes import run_transform

    ctx = _ctx()
    ctx.pool.publish("取数", rows=[{"k": "a"}])  # type: ignore[attr-defined]
    ctx.inputs = ["取数"]  # type: ignore[attr-defined]
    node = FlowNode(
        id="t",
        kind="transform",
        label="转类型",
        config={
            "sql": (
                "SELECT CAST('3540332.269200' AS DECIMAL(38,6)) AS amount,"
                " DATE '2026-09-08' AS day FROM input"
            )
        },
    )
    output = run_transform(node, ctx)  # type: ignore[arg-type]

    rows = _rows(output)
    assert rows == [{"amount": "3540332.269200", "day": "2026-09-08"}]
    assert output.sample(3) == rows

    json.dumps(rows)
    json.dumps(output.sample(3))

    assert Decimal(rows[0]["amount"]) == Decimal("3540332.2692")


def test_template_jinja_variables_are_not_mistaken_for_node_references() -> None:

    spec = _spec(
        [
            ("a", "http", "取数", {"url": "https://upstream.example.com/x"}),
            (
                "b",
                "template",
                "说明",
                {"template": "共 {{ count }} 行：{% for r in rows %}{{ r.id }}{% endfor %}"},
            ),
        ],
        [("a", "b")],
    )
    flow_graph.build(spec)


def test_template_can_reach_any_ancestor_by_name() -> None:

    from modules.flow.nodes import run_template

    ctx = _ctx()
    ctx.pool.publish("落地", value={"version_id": "v2026", "rows_written": 12})  # type: ignore[attr-defined]
    ctx.pool.publish("清洗", rows=[{"a": 1}])  # type: ignore[attr-defined]
    ctx.inputs = ["清洗"]  # type: ignore[attr-defined]
    node = FlowNode(
        id="t",
        kind="template",
        label="播报",
        config={"template": "版本 {{ 落地.version_id }}，{{ count }} 行"},
    )
    assert run_template(node, ctx).value == "版本 v2026，1 行"  # type: ignore[arg-type]


def test_template_never_sees_credentials() -> None:

    pool = VariablePool({"tk": "s3cr3t"})
    pool.publish("A", value="x")
    assert "secret" not in pool.jinja_context()
    assert "s3cr3t" not in str(pool.jinja_context())


def test_template_sandbox_blocks_attribute_escape() -> None:

    from unittest.mock import Mock

    from modules.flow.nodes import NodeContext, run_template

    ctx = Mock(spec=NodeContext)
    ctx.pool = VariablePool()
    ctx.inputs = []

    node = Mock()
    node.label = "模板"
    node.config = {"template": "{{ ''.__class__.__mro__ }}"}
    with pytest.raises(AppError, match="模板渲染失败"):
        run_template(node, ctx)


def test_iterate_scope_does_not_leak_between_rows() -> None:

    pool = VariablePool()
    pool.publish("token", value="T")
    a = pool.child_with_item({"id": "A"})
    b = pool.child_with_item({"id": "B"})
    assert a.render("{{item.id}}") == "A"
    assert b.render("{{item.id}}") == "B"
    assert "item" not in pool.known(), "原池子不能被污染"


def test_stale_config_key_is_rejected_before_anything_runs() -> None:

    spec = _spec(
        [
            ("h", "http", "拉数", {"url": "https://demo.local/x"}),
            ("l", "land", "落地", {"source_id": "apm_valuation"}),
        ],
        [("h", "l")],
    )
    with pytest.raises(InvalidRequestError, match="落地.*source_id"):
        flow_graph.build(spec)


def test_wrong_typed_config_value_is_rejected_before_anything_runs() -> None:

    spec = _spec([("h", "http", "拉数", {"max_pages": 0})], [])
    with pytest.raises(InvalidRequestError, match="拉数"):
        flow_graph.build(spec)


def test_every_node_kind_has_a_config_model() -> None:

    from typing import get_args

    from contracts.flow import NODE_CONFIG_MODELS, NodeKind

    assert set(get_args(NodeKind)) == set(NODE_CONFIG_MODELS)
    assert set(NODE_CONFIG_MODELS) == set(RUNNERS)


def test_http_节点解析金额不过float():

    from modules.flow.nodes import decimal_safe_json

    parsed = decimal_safe_json('{"amount": 12345678901234567890.12, "rate": 0.1}')
    assert parsed["amount"] == "12345678901234567890.12"
    assert parsed["rate"] == "0.1"

    nested = decimal_safe_json('{"data": {"rows": [{"amt": 1.005}, {"amt": 2.675}]}}')
    assert [row["amt"] for row in nested["data"]["rows"]] == ["1.005", "2.675"]

    assert decimal_safe_json('{"n": 42}')["n"] == 42
    assert decimal_safe_json('{"ok": true, "s": "x", "z": null}') == {
        "ok": True,
        "s": "x",
        "z": None,
    }


def test_非默认租户的运行_文件节点不能读数据目录(tmp_path: Path) -> None:

    from modules.flow.nodes import RunMeta, run_file

    (tmp_path / "x.csv").write_text("a\n1\n", encoding="utf-8")
    ctx = _ctx()
    ctx.data_root = tmp_path  # type: ignore[attr-defined]
    ctx.run = RunMeta(tenant_id="t_other")  # type: ignore[attr-defined]
    node = FlowNode(id="f", kind="file", label="读文件", config={"path": "x.csv"})
    with pytest.raises(AppError, match="不能读数据目录"):
        run_file(node, ctx)  # type: ignore[arg-type]


@pytest.mark.parametrize("tenant", ["default", "t_other"])
def test_外部工具节点只给默认租户(tenant: str, monkeypatch: pytest.MonkeyPatch) -> None:

    from types import SimpleNamespace

    from modules.capability import service as capability_service
    from modules.flow.nodes import RunMeta, run_tool

    called: list[str] = []

    def invoke(*args: object, **kwargs: object) -> object:
        called.append(str(args[1]))
        return SimpleNamespace(ok=True, data={"x": 1}, error="")

    monkeypatch.setattr(capability_service, "invoke", invoke)
    ctx = _ctx()
    ctx.run = RunMeta(tenant_id=tenant)  # type: ignore[attr-defined]
    node = FlowNode(
        id="t",
        kind="tool",
        label="外部工具",
        config={"provider_id": "p1", "tool_name": "t1", "provider_version": 1},
    )
    if tenant == "default":
        run_tool(node, ctx)  # type: ignore[arg-type]
        assert called == ["p1"]
    else:
        with pytest.raises(AppError, match="只对默认租户开放"):
            run_tool(node, ctx)  # type: ignore[arg-type]
        assert called == []


def test_运行的租户取自运行记录() -> None:
    from types import SimpleNamespace

    from modules.flow.runner import _run_meta

    run = SimpleNamespace(
        id="r1",
        workflow_id="",
        started_at=None,
        request={},
        tenant_id="t_other",
    )
    session = SimpleNamespace(get=lambda *_a: None)
    assert _run_meta(session, run).tenant_id == "t_other"  # type: ignore[arg-type]
