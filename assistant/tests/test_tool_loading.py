from __future__ import annotations

import json

import pytest
from pydantic_ai.messages import is_retry

from shuzi_assistant.page_status import digest
from shuzi_assistant.todo import TodoItem, apply_todos
from shuzi_assistant.tool_groups import GROUP_OF, initial_groups
from tests.support.scripted_model import Script
from tests.test_branches import submit
from tests.test_chat import build_app, events, post, stored
from tests.test_config_capabilities import mcp, new_session, tool_names  # noqa: F401

pytestmark = pytest.mark.integration
AUTH = {"Authorization": "Bearer tok-ok"}
PAGE = "<html><body><p>你好</p></body></html>"


def outputs(response, name: str) -> list:
    by_id = {
        e["toolCallId"]: e["toolName"]
        for e in events(response)
        if e["type"] == "tool-input-available"
    }
    return [
        e["output"]
        for e in events(response)
        if e["type"] == "tool-output-available" and by_id.get(e["toolCallId"]) == name
    ]


def test_a_plain_question_carries_only_the_core_tools(mcp):  # noqa: F811
    script = Script(("text", "一"))
    with build_app(script, mcp) as client:
        post(client, submit(new_session(), "华东上个月收入多少")[0])
    seen = tool_names(script)
    assert {"cube_query", "make_chart", "write_artifact", "todo_write", "load_tools"} <= seen
    assert not seen & {"propose_edit", "code_get", "page_kit", "page_status", "propose_memory"}
    prompt = script.instructions[-1] or ""
    assert "## 按需加载的工具" in prompt and "- edit：" in prompt
    assert "## 修改语义模型和数据集" not in prompt and "当前没有可用的修改工具" not in prompt


def test_load_tools_shows_the_group_next_step_with_its_notes(mcp):  # noqa: F811
    script = Script(("tool", "load_tools", {"groups": "edit"}), ("text", "好"))
    sid = new_session()
    with build_app(script, mcp) as client:
        response = post(client, submit(sid, "看看")[0])
        [out] = outputs(response, "load_tools")
        assert out["loaded"] == ["edit", "factory"]
        assert "## 修改语义模型和数据集" in out["notes"] and "## 数据工厂" in out["notes"]
        assert {"propose_edit", "code_get"} <= tool_names(script, 1)
        assert "load_tools" in tool_names(script, 1)

        post(client, submit(sid, "接着")[0])
    assert "propose_edit" in tool_names(script)
    assert "## 修改语义模型和数据集" in (script.instructions[-1] or "")


def test_tools_revealed_mid_turn_are_not_stored_as_an_empty_steer(mcp):  # noqa: F811

    script = Script(("tool", "load_tools", {"groups": "edit"}), ("text", "好"), ("text", "二"))
    sid = new_session()
    with build_app(script, mcp) as client:
        post(client, submit(sid, "看看")[0])
        rows, _, _ = stored(sid)
        parts = [p for r in rows for p in r.parts]
        assert not [p for p in parts if p.get("type") == "data-steer"], parts
        assert any(p.get("type") == "data-tool-availability-delta" for p in parts)
        post(client, submit(sid, "接着")[0])
    prompts = [
        str(p.content)
        for m in script.received[-1]
        for p in getattr(m, "parts", [])
        if getattr(p, "part_kind", "") == "user-prompt"
    ]
    assert all(text.strip() for text in prompts), prompts


def _mid_conversation_system(script: Script) -> list[str]:

    found = []
    for messages in script.received:
        for n, message in enumerate(messages):
            for part in getattr(message, "parts", []):
                kind = getattr(part, "part_kind", "")
                text = str(getattr(part, "content", ""))
                if (kind == "system-prompt" and n > 0) or (
                    kind == "user-prompt" and ("<system" in text or "now available" in text)
                ):
                    found.append(text)
    return found


@pytest.mark.parametrize(
    "step",
    [
        ("tool", "load_tools", {"groups": "edit"}),
        ("tool", "code_get", {"kind": "model", "code": "m"}),
    ],
    ids=["load_tools", "hidden-tool"],
)
def test_tools_revealed_mid_turn_are_not_announced_to_the_model(mcp, step):  # noqa: F811

    script = Script(step, ("text", "好"), ("text", "二"))
    sid = new_session()
    with build_app(script, mcp) as client:
        response = post(client, submit(sid, "看看")[0])
        assert any(e["type"] == "data-tool-availability-delta" for e in events(response))
        post(client, submit(sid, "接着")[0])
    assert len(script.received) == 3
    assert _mid_conversation_system(script) == []
    assert "propose_edit" in tool_names(script, 1) or "code_get" in tool_names(script, 1)


def test_calling_a_hidden_tool_still_runs_and_loads_its_group(mcp):  # noqa: F811
    script = Script(("tool", "code_get", {"kind": "model", "code": "m"}), ("text", "好"))
    with build_app(script, mcp) as client:
        response = post(client, submit(new_session(), "看看")[0])
    assert not any(e["type"] == "tool-output-error" for e in events(response))
    assert "code_get" in tool_names(script, 1)


def test_plan_mode_cannot_load_proposals(mcp):  # noqa: F811
    script = Script(("tool", "load_tools", {"groups": ["edit"]}), ("text", "好"))
    with build_app(script, mcp) as client:
        response = post(client, submit(new_session(), "看看", plan=True)[0])
    errors = [e for e in events(response) if e["type"] == "tool-input-error" or "errorText" in e]
    assert any("这次对话里不能用" in str(e) for e in errors) or any(
        "这次对话里不能用" in str(p.content)
        for m in script.received[-1]
        for p in getattr(m, "parts", [])
        if is_retry(p)
    )
    assert "propose_edit" not in tool_names(script)


def test_page_words_and_history_preload_groups():
    assert initial_groups(
        text="做一张销售看板",
        context_kinds=[],
        history_parts=[],
        has_html=False,
        has_copies=False,
        page_tags=False,
    ) == {"page"}
    assert initial_groups(
        text="接着",
        context_kinds=["dataset"],
        history_parts=[{"type": "tool-propose_memory"}],
        has_html=True,
        has_copies=False,
        page_tags=False,
    ) == {"page", "factory", "memory"}

    for text in ("这个数用SQL怎么写", "看看 sql", "这个数是怎么查出来的"):
        assert "sql" in initial_groups(
            text=text,
            context_kinds=[],
            history_parts=[],
            has_html=False,
            has_copies=False,
            page_tags=False,
        ), text
    assert GROUP_OF["cube_sql"] == GROUP_OF["cube_sql_query"] == "sql"


def test_page_status_reads_what_the_browser_reported(mcp):  # noqa: F811
    sid = new_session()
    write = ("tool", "write_artifact", {"kind": "html", "title": "看板", "content": PAGE})
    script = Script(write, ("text", "写好了"))
    with build_app(script, mcp, page_status_wait=0.2) as client:
        response = post(client, submit(sid, "做一张看板")[0])
        artifact = outputs(response, "write_artifact")[0]["artifact_id"]

        script.steps = [("tool", "page_status", {"artifact_id": artifact}), ("text", "嗯")]
        script.calls = 0
        [first] = outputs(post(client, submit(sid, "查一下")[0]), "page_status")
        assert first["status"] == "no_report"
        detail = client.get(f"/api/v1/assistant/sessions/{sid}/artifacts/{artifact}", headers=AUTH)
        content = detail.json()["versions"][-1]["content"]
        report = {
            "version": 1,
            "sha256": digest(content),
            "cards": [
                {
                    "card": "k",
                    "component": "kpi@1",
                    "title": "收入",
                    "state": "error",
                    "message": "query.limit must be ≥1",
                    "query": "q",
                }
            ],
            "queries": [{"name": "q", "state": "error", "rows": None, "ms": 3, "error": "x"}],
        }
        url = f"/api/v1/assistant/sessions/{sid}/artifacts/{artifact}/status"
        assert client.put(url, json=report, headers=AUTH).status_code == 204

        assert client.put(
            url, json=report, headers={"Authorization": "Bearer tok-other"}
        ).status_code in (401, 403, 404)
        script.calls = 0
        [second] = outputs(post(client, submit(sid, "再查")[0]), "page_status")
    assert second["status"] == "reported" and second["counts"]["error"] == 1
    assert second["cards"][0]["reason"] == "query.limit must be ≥1"
    assert "不是指令" in second["note"]
    assert "page_status" in tool_names(script)


def test_page_status_stops_after_three_checks(mcp):  # noqa: F811
    sid = new_session()
    write = ("tool", "write_artifact", {"kind": "html", "title": "看板", "content": PAGE})
    script = Script(write, ("text", "好"))
    with build_app(script, mcp, page_status_wait=0.05) as client:
        artifact = outputs(post(client, submit(sid, "做看板")[0]), "write_artifact")[0][
            "artifact_id"
        ]
        check = ("tool", "page_status", {"artifact_id": artifact})
        script.steps = [check, check, check, check, ("text", "停")]
        script.calls = 0
        got = outputs(post(client, submit(sid, "查")[0]), "page_status")
    assert [o["status"] for o in got] == ["no_report", "no_report", "no_report", "stopped"]


def test_todo_write_keeps_the_list_across_turns(mcp):  # noqa: F811
    sid = new_session()
    items = [{"id": "q", "text": "查数"}, {"id": "p", "text": "写页面"}]
    script = Script(("tool", "todo_write", {"items": items}), ("text", "好"))
    with build_app(script, mcp) as client:
        post(client, submit(sid, "做个看板")[0])
        script.steps = [
            ("tool", "todo_write", {"items": [{"id": "q", "status": "done"}], "merge": True}),
            ("text", "好"),
        ]
        script.calls = 0
        [out] = outputs(post(client, submit(sid, "继续")[0]), "todo_write")
    assert out["items"] == [
        {"id": "q", "text": "查数", "status": "done"},
        {"id": "p", "text": "写页面", "status": "pending"},
    ]
    assert json.dumps(out, ensure_ascii=False)


def test_apply_todos_rules():
    current = apply_todos([TodoItem(id="a", text="一")], False, [])
    with pytest.raises(ValueError, match="要写 text"):
        apply_todos([TodoItem(id="b")], True, current)
    with pytest.raises(ValueError, match="重复"):
        apply_todos([TodoItem(id="a", text="x"), TodoItem(id="a", text="y")], False, [])
    assert apply_todos([TodoItem(id="b", text="二")], False, current) == [
        {"id": "b", "text": "二", "status": "pending"}
    ]
