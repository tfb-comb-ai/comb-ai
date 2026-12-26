from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from contracts.flow import FlowNode
from contracts.outbound_policy import OutboundPolicyRules
from modules.flow import frames, nodes, responses
from modules.flow.variables import VariablePool


@pytest.fixture(autouse=True)
def _open_outbound(monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setattr(nodes, "check_outbound_url", lambda *a, **k: None)


@pytest.fixture
def tiny(monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setattr(responses, "SMALL_BYTES", 300)
    monkeypatch.setattr(nodes, "SMALL_BYTES", 300)
    monkeypatch.setattr(responses, "_SKIP_BUDGET", 200)


@pytest.fixture
def slow(tiny: None, monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setattr(responses.Fetched, "frame", lambda self, *a, **k: None)


def _ctx(root: Path, handler, pool: VariablePool | None = None) -> nodes.NodeContext:
    return nodes.NodeContext(
        pool=pool or VariablePool(),
        session=None,  # type: ignore[arg-type]
        session_factory=None,  # type: ignore[arg-type]
        data_root=root,
        outbound_policy=OutboundPolicyRules(),
        client=httpx.Client(transport=httpx.MockTransport(handler)),
        inputs=[],
        spool=frames.run_dir(root, "run-stream"),
    )


BIG = "__BIG_AMOUNT__"


def _json(payload: object, **headers: str):
    text = json.dumps(payload, ensure_ascii=False).replace(
        f'"{BIG}"', "12345678901234567890.123456"
    )
    body = text.encode()
    return lambda request: httpx.Response(200, content=body, headers=headers)


def _rows_of(output: nodes.NodeOutput) -> list[dict]:
    if output.frame is not None:
        return output.frame.materialize(limit=10_000, label="测试")
    return list(output.rows or [])


def _http(config: dict) -> FlowNode:
    return FlowNode(
        id="h", kind="http", label="取数", config={"url": "https://up.example.com/x", **config}
    )


ROWS = [
    {"Entity": f"E{i}", "amount": BIG if i == 0 else i + 0.5, "meta": {"k": i}} for i in range(20)
]


def test_small_responses_keep_their_old_shape(tmp_path: Path) -> None:

    output = nodes.run_http(
        _http({"items_path": "$.data"}), _ctx(tmp_path, _json({"data": ROWS[:2]}))
    )
    assert output.frame is None
    assert output.rows == [
        {"Entity": "E0", "amount": "12345678901234567890.123456", "meta": {"k": 0}},
        {"Entity": "E1", "amount": "1.5", "meta": {"k": 1}},
    ]


def test_large_responses_go_through_duckdb(tmp_path: Path, tiny: None) -> None:

    output = nodes.run_http(
        _http({"items_path": "$.data"}), _ctx(tmp_path, _json({"code": 0, "data": ROWS}))
    )
    assert output.frame is not None and output.frame.rows == 20
    rows = _rows_of(output)
    assert rows[3] == {"Entity": "E3", "amount": 3.5, "meta": {"k": 3}}
    assert not output.frame.nested, "结构一致的嵌套对象是原生 STRUCT，不用转 JSON 文本"

    data = next(entry for entry in output.shape if entry.path == "$.data")
    assert data.kind == "array" and data.count == 20
    assert not list((tmp_path / "_flow_spool").rglob("*.json")), "下载的原始响应用完就删"


def test_fast_path_keeps_the_rules(tmp_path: Path, tiny: None) -> None:

    rows = [{"a": 1, "b": "x", "pad": "p" * 50}, {"a": "一", "pad": "p" * 50}] * 5
    output = nodes.run_http(_http({"items_path": "$.data"}), _ctx(tmp_path, _json({"data": rows})))
    assert output.frame is not None
    assert output.frame.mixed == {"a"}
    assert output.frame.partial == {"b"}
    assert _rows_of(output)[1]["a"] == "一", "打架的列拆成普通文本，不留 JSON 的引号"


def test_falls_back_when_the_big_value_is_not_last(tmp_path: Path, tiny: None) -> None:

    output = nodes.run_http(
        _http({"items_path": "$.data"}), _ctx(tmp_path, _json({"data": ROWS, "total": 20}))
    )
    assert output.frame is not None and output.frame.rows == 20
    assert json.loads(_rows_of(output)[3]["meta"]) == {"k": 3}, "逐行路径的嵌套结构是 JSON 文本"


def test_row_by_row_fallback_streams_into_a_frame(tmp_path: Path, slow: None) -> None:

    output = nodes.run_http(
        _http({"items_path": "$.data"}), _ctx(tmp_path, _json({"code": 0, "data": ROWS}))
    )
    assert output.frame is not None and output.frame.rows == 20
    rows = _rows_of(output)
    assert rows[0]["amount"] == "12345678901234567890.123456"
    assert json.loads(rows[3]["meta"]) == {"k": 3}
    assert output.frame.nested == {"meta"}
    data = next(entry for entry in output.shape if entry.path == "$.data")
    assert data.kind == "array" and data.count == 20


def test_items_path_on_an_object_follows_the_usual_fallbacks(tmp_path: Path, tiny: None) -> None:

    wrapped = nodes.run_http(
        _http({"items_path": "$.result"}), _ctx(tmp_path, _json({"result": {"rows": ROWS}}))
    )
    assert wrapped.frame is not None and wrapped.frame.rows == 20
    single = nodes.run_http(
        _http({"items_path": "$"}), _ctx(tmp_path, _json({"only": "x" * 400, "n": 1}))
    )
    assert _rows_of(single) == [{"only": "x" * 400, "n": 1}]


@pytest.mark.parametrize("big", [False, True])
def test_json_encoded_twice_is_unpacked(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, big: bool
) -> None:

    if big:
        monkeypatch.setattr(responses, "SMALL_BYTES", 300)
        monkeypatch.setattr(nodes, "SMALL_BYTES", 300)
    payload = {
        "status": True,
        "data": json.dumps([{"Entity": f"E{i}", "data": "1.10"} for i in range(30)]),
    }
    output = nodes.run_http(_http({"items_path": "$.data"}), _ctx(tmp_path, _json(payload)))
    rows = _rows_of(output)
    assert len(rows) == 30 and rows[0] == {"Entity": "E0", "data": "1.10"}
    assert (output.frame is not None) is big


def test_paging_switches_to_disk_once_it_grows(tmp_path: Path, tiny: None) -> None:

    pages = {
        "0": {"data": ROWS[:1], "more": True},
        "1": {"data": ROWS[1:15], "more": True},
        "2": {"data": ROWS[15:], "more": False},
    }

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=pages[request.url.params["page"]])

    output = nodes.run_http(
        _http({"items_path": "$.data", "page_param": "page", "has_more_path": "$.more"}),
        _ctx(tmp_path, handler),
    )
    assert output.frame is not None
    assert [r["Entity"] for r in _rows_of(output)] == [f"E{i}" for i in range(20)]
    assert "3 页" in output.note


def test_poll_streams_the_ready_response(tmp_path: Path, tiny: None) -> None:

    answers = iter([{"data": None}, {"data": ROWS}])

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=next(answers))

    node = FlowNode(
        id="p",
        kind="poll",
        label="取回结果",
        config={"url": "https://up.example.com/r", "interval_seconds": 1, "timeout_seconds": 10},
    )
    output = nodes.run_poll(node, _ctx(tmp_path, handler))
    assert output.frame is not None and output.frame.rows == 20
    assert "问了 2 次" in output.note


def test_non_utf8_responses_are_transcoded(tmp_path: Path, tiny: None) -> None:

    body = json.dumps(
        {"data": [{"名称": "上海示例物流", "n": i} for i in range(20)]}, ensure_ascii=False
    )
    handler = lambda request: httpx.Response(  # noqa: E731
        200, content=body.encode("gbk"), headers={"content-type": "application/json; charset=gbk"}
    )
    output = nodes.run_http(_http({"items_path": "$.data"}), _ctx(tmp_path, handler))
    assert _rows_of(output)[0] == {"名称": "上海示例物流", "n": 0}


def test_the_whole_parse_path_has_a_size_cap(tmp_path: Path) -> None:

    ctx = _ctx(tmp_path, _json({"data": "x" * 5000}))
    ctx.response_max_bytes = 1000
    with pytest.raises(Exception, match="整份解析的上限"):
        nodes.run_http(_http({"pluck": "$.data"}), ctx)


def test_upstream_errors_still_say_what_came_back(tmp_path: Path) -> None:
    handler = lambda request: httpx.Response(502, text="bad gateway: upstream down")  # noqa: E731
    with pytest.raises(Exception, match="上游返回 502：bad gateway"):
        nodes.run_http(_http({"items_path": "$"}), _ctx(tmp_path, handler))
