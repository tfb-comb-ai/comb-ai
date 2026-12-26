from __future__ import annotations

import json
import uuid

import pytest

from shuzi_assistant import store
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import ME, build_app, events, payload, post, run_db, stored

pytestmark = pytest.mark.integration

REASON = 'Binder Error: Referenced column "region_cd" not found in FROM clause'
STATUS = {
    "kind": "dataset",
    "code": "sales",
    "name": "销售数据准备",
    "current": None,
    "active": None,
    "last_failure": {
        "number": 7,
        "status": "failed",
        "error": None,
        "failed_tables": {"orders": REASON},
    },
}
DEFINITION = {
    "kind": "dataset",
    "code": "sales",
    "definition": {"tables": [{"id": "orders", "source": {"kind": "sql", "sql": "select 1"}}]},
}


def ok(structured: dict) -> dict:
    return {
        "content": [{"type": "text", "text": json.dumps(structured, ensure_ascii=False)}],
        "structuredContent": structured,
    }


def in_space() -> uuid.UUID:
    async def make(s):
        return (await store.create_session(s, ME, "space-9")).id

    return run_db(make)


def tool_calls(seen: list[dict]) -> list[tuple[str, dict]]:
    return [
        (e["params"]["name"], e["params"]["arguments"]) for e in seen if e["method"] == "tools/call"
    ]


def test_why_is_my_dataset_not_updated_reads_status_then_definition_and_never_queries(
    clean_database,
):
    sid = in_space()
    seen: list[dict] = []
    answer = f"最近一次构建（第 7 次）失败了，订单表报：{REASON}"
    script = Script(
        ("tool", "factory_status", {"kind": "dataset", "code": "sales"}),
        ("tool", "code_get", {"kind": "dataset", "code": "sales"}),
        ("text", answer),
    )
    results = {"factory_status": ok(STATUS), "code_get": ok(DEFINITION)}
    with (
        serve(make_app(seen, call_results=results)) as url,
        build_app(script, url) as client,
    ):
        response = post(client, payload(sid, "数据集 sales 为什么没更新"))
    assert response.status_code == 200

    assert tool_calls(seen) == [
        ("factory_status", {"kind": "dataset", "code": "sales"}),
        ("code_get", {"kind": "dataset", "code": "sales"}),
    ]
    assert {e["space"] for e in seen} == {"space-9"}

    assert not [name for name, _ in tool_calls(seen) if name.startswith("cube_")]
    messages, _, runs = stored(sid)
    assert runs == []

    seen_by_model = " ".join(
        str(getattr(part, "content", ""))
        for message in script.received[2]
        for part in message.parts
    )
    assert REASON in seen_by_model
    assert "factory_status" in script.tool_names[0] and "code_get" in script.tool_names[0]

    assert "## 数据工厂" in (script.instructions[0] or "")
    assert "先用 factory_status" in (script.instructions[0] or "")

    final = messages[-1]
    assert final.status == "complete"
    assert REASON in "".join(p.get("text", "") for p in final.parts if p["type"] == "text")
    assert not [e for e in events(response) if e["type"] == "tool-output-error"]


def test_no_permission_is_reported_honestly_without_retry_or_made_up_status(clean_database):
    sid = in_space()
    seen: list[dict] = []
    denial = {"content": [{"type": "text", "text": "你没有这个数据集的查看权限"}], "isError": True}
    script = Script(
        ("tool", "factory_status", {"kind": "dataset", "code": "sales"}),
        ("text", "我没有权限查看这个数据集，所以不能告诉你它为什么没更新。"),
    )
    with (
        serve(make_app(seen, call_results={"factory_status": denial})) as url,
        build_app(script, url) as client,
    ):
        response = post(client, payload(sid, "数据集 sales 为什么没更新"))
    assert response.status_code == 200
    stream = events(response)

    assert sum(e["type"] == "tool-output-error" for e in stream) == 1
    assert not any("停止重复尝试" in e.get("delta", "") for e in stream)
    assert tool_calls(seen) == [("factory_status", {"kind": "dataset", "code": "sales"})]
    messages, _, runs = stored(sid)
    assert runs == []
    assert script.calls == 2

    assert "没有这个数据集的查看权限" in " ".join(
        str(getattr(part, "content", ""))
        for message in script.received[1]
        for part in message.parts
    )
    text = "".join(p.get("text", "") for p in messages[-1].parts if p["type"] == "text")
    assert text.startswith("我没有权限查看这个数据集")
    assert messages[-1].status == "complete"
