from __future__ import annotations

import uuid

import pytest

from shuzi_assistant import store
from shuzi_assistant.auth import Principal
from shuzi_assistant.tool_errors import classify, is_engine_down, is_timeout
from shuzi_assistant.types import NewMessage
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import RESULT, build_app, new_session, run_db


@pytest.mark.parametrize(
    "text, expected",
    [
        ("工具调用「propose_edit」没有执行：这次回复撞到了输出长度上限……", "truncated"),
        ("助手在重复同一步：工具「code_get」用同样的参数调用到了第 3 次", "repeat"),
        ("x「v.day.week」不在这次查询里；可用的维度：v.day", "unknown_field"),
        ("y「v.x」不是这次查询的度量；可用的度量：v.a", "unknown_field"),
        ("没有叫「ds」的数据集。最接近的：sales（用 code_list 看全部）", "not_found"),
        ("这个度量是计算指标（由别的度量算出来），不能直接做两期对比", "unsupported"),
        ("没有这个数据集的查看权限", "permission"),
        ("查询服务暂时不可用，本轮已停止重复尝试。", "upstream"),
        ("MCP 参数无效：query.overlay：Extra inputs are not permitted", "bad_argument"),
        ("View not found or not visible to you: v", "not_found"),
        ("Unknown MCP tool: x", "not_found"),
        (
            "This token lacks the mcp:sql scope needed for cube_sql_query: re-authorize",
            "permission",
        ),
        ("Tool code_get has been turned off by the platform admin", "permission"),
        ("Invalid MCP arguments: query: field required", "bad_argument"),
        (
            '超时 {"error": {"code": "INVALID_PARAMS", "message": "x", "retryable": false}}',
            "bad_argument",
        ),
        ("查询不成立：column x does not exist", "bad_argument"),
        (
            "这几个字段连不到一起：a、b 之间没有多对一的关联路径。请带上一个度量一起查",
            "bad_argument",
        ),
        (
            "查询包含未授权或不属于 View 的维度: ['v.amt']。v.amt 是度量，不是维度：请放进 measures",
            "bad_argument",
        ),
        ("完全没见过的话", "other"),
    ],
)
def test_classify(text, expected):
    assert classify("t", text) == expected


def test_timeout_is_read_from_the_reason_first():

    block = '{"error": {"code": "UPSTREAM_UNAVAILABLE", "message": "Query exceeded the limit", '
    assert is_timeout(block + '"retryable": false, "details": {"reason": "engine_timeout"}}}')
    assert not is_timeout(block + '"retryable": true}}')
    assert is_timeout("查询超时（等了 50 秒）") and is_timeout("Query timed out")
    assert is_timeout("查询还没算完（视图 v）：这次等了 60 秒，还在后台排队或执行。")
    assert not is_timeout("工作流 wf 上一次运行超时")


@pytest.mark.parametrize(
    "text, down",
    [
        ("无法连接查询引擎", True),
        ("查询引擎返回 HTTP 502", True),
        ("查询引擎返回了无效 JSON", True),
        ("查询引擎返回了无效 JSON 流", True),
        ("查询引擎响应必须是 JSON 对象", True),
        ("查询引擎响应缺少有效的 data 数组", True),
        ("查询引擎响应缺少有效的 annotation 对象", True),
        ("查询引擎未遵守分页上限", True),
        ("查询编译响应缺少 sql 字段", True),
        ("查询编译响应的 sql 字段格式错误", True),
        ("查询结果结构包含无效列", True),
        ("查询结果结构包含重复列别名", True),
        ("查询结果包含无效行", True),
        ("查询结果行与结构列数不一致", True),
        ("查询结果太大（视图 v）：结果超过查询引擎单次能交回的大小", False),
        ("查询引擎返回 HTTP 400", False),
        ("查询不成立：Attempt to divide by zero", False),
        ("该语义模型尚未发布或不可访问", False),
        ("查询结果超过查询引擎单次传输上限（约 64 MiB），引擎无法返回结果，请缩小范围", False),
        ("行权限检查没有通过：查询引擎返回 HTTP 500", False),
    ],
)
def test_engine_down_is_read_from_the_text(text, down):
    assert is_engine_down(text) is down


def _tool(name: str, error: str | None = None) -> dict:
    if error is None:
        return {"type": f"tool-{name}", "toolCallId": "c", "state": "output-available"}
    return {"type": f"tool-{name}", "toolCallId": "c", "state": "output-error", "errorText": error}


def _seed(principal: Principal, parts: list[dict]) -> None:
    sid = new_session(principal)

    async def write(s):
        message = NewMessage(id=uuid.uuid4(), role="assistant", parts=parts)
        await store.append_messages(s, sid, None, [message])

    run_db(write)


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


STATS = "/api/v1/assistant/admin/tool-stats"


@pytest.mark.integration
def test_tool_stats_count_calls_failures_and_classes_for_this_tenant_only(mcp):
    home = Principal("default", "u1", "viewer", "张三", "tok-ok")
    other = Principal("other", "u3", "viewer", "他租户用户", "tok-viewer2")
    _seed(home, [_tool("make_chart"), _tool("make_chart", "x「v.a.month」不在这次查询里")])
    _seed(home, [_tool("cube_query", "MCP 参数无效：query.overlay"), _tool("cube_query")])
    _seed(other, [_tool("make_chart", "x「v.b」不在这次查询里")] * 5)
    with build_app(Script(("text", "x")), mcp) as client:
        got = client.get(STATS, headers={"Authorization": "Bearer tok-admin"}).json()
        theirs = client.get(STATS, headers={"Authorization": "Bearer tok-admin2"}).json()
        denied = client.get(STATS, headers={"Authorization": "Bearer tok-ok"})
    by_tool = {row["tool"]: row for row in got}
    assert by_tool["make_chart"] == {
        "tool": "make_chart",
        "calls": 2,
        "failures": 1,
        "classes": {"unknown_field": 1},
    }
    assert by_tool["cube_query"]["failures"] == 1
    assert by_tool["cube_query"]["classes"] == {"bad_argument": 1}
    assert {row["tool"]: row["calls"] for row in theirs} == {"make_chart": 5}
    assert denied.status_code == 403
