from __future__ import annotations

import pytest
from pydantic_ai.messages import is_retry

from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import RESULT, build_app, new_session, post, stored

pytestmark = pytest.mark.integration
OPTIONS = "/api/v1/assistant/options"
CONFIG = "/api/v1/assistant/config"


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def model(id_: str, label: str, *, default: bool = False, window: int = 128_000) -> dict:
    return {
        "id": id_,
        "label": label,
        "provider": "公司网关",
        "context_window": window,
        "max_output_tokens": 8192,
        "is_default": default,
    }


MODELS = [model("1", "快模型", default=True), model("2", "强模型", window=32_000)]


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


def last_instructions(script: Script) -> str:
    return "\n".join(str(getattr(m, "instructions", "") or "") for m in script.received[-1])


SPACE = "space-1"


def run(client, text="你好", token="tok-ok", space: str | None = SPACE, **extra):
    sid = new_session(space_id=space)
    body, _ = submit(sid, text, **extra)
    response = post(client, body, token)
    return sid, response


def test_options_lists_visible_models_and_examples_without_modes(mcp):
    with build_app(Script(("text", "x")), mcp, models=MODELS) as client:
        got = client.get(OPTIONS, headers=auth()).json()
    assert [m["id"] for m in got["models"]] == ["1", "2"] and got["default_model"] == "1"
    assert got["examples"] and "modes" not in got and "default_mode" not in got


def test_options_carry_input_modalities_defaulting_to_text(mcp):

    models = [{**MODELS[0], "input_modalities": ["text", "image"]}, MODELS[1]]
    with build_app(Script(("text", "x")), mcp, models=models) as client:
        got = client.get(OPTIONS, headers=auth()).json()
    assert [m["input_modalities"] for m in got["models"]] == [["text", "image"], ["text"]]


def test_options_without_platform_models_is_empty_not_an_error(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        got = client.get(OPTIONS, headers=auth())
    assert got.status_code == 200
    assert got.json()["models"] == [] and got.json()["default_model"] is None
    assert client.get(OPTIONS).status_code == 401


def test_mode_routes_are_gone(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        assert client.get(f"{CONFIG}/modes", headers=auth("tok-admin")).status_code == 404


def test_chat_defaults_to_the_platform_default_model(mcp):
    seen: list = []
    with build_app(Script(("text", "好")), mcp, models=MODELS, seen_models=seen) as client:
        sid, response = run(client)
    assert response.status_code == 200
    assert seen == ["1"]
    reply = [m for m in stored(sid)[0] if m.role == "assistant"][-1]
    assert (reply.llm_model, reply.mode) == ("快模型", None)


def test_chat_uses_the_requested_model_id_and_records_its_label(mcp):
    seen: list = []
    with build_app(Script(("text", "好")), mcp, models=MODELS, seen_models=seen) as client:
        sid, _ = run(client, model="2")
    assert seen == ["2"]
    assert [m.llm_model for m in stored(sid)[0] if m.role == "assistant"] == ["强模型"]


def test_chat_rejects_a_model_the_user_cannot_pick_and_stores_nothing(mcp):
    seen: list = []
    with build_app(Script(("text", "好")), mcp, models=MODELS, seen_models=seen) as client:
        sid, response = run(client, model="99")
    assert response.status_code == 422 and seen == []
    assert stored(sid)[0] == []


def test_an_old_page_that_still_sends_a_mode_works_and_the_mode_changes_nothing(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        sid, response = run(client, ALL, mode="chat")
    assert response.status_code == 200
    assert {"cube_query", "propose_edit"} <= tool_names(script)
    assert [m.mode for m in stored(sid)[0] if m.role == "assistant"] == [None]


def test_window_is_asked_for_the_chosen_model(mcp):
    calls: list = []
    with build_app(Script(("text", "好")), mcp, models=MODELS, platform_calls=calls) as client:
        run(client, model="2")
    assert "/api/v1/ai/llm/info?model=2" in calls


def tool_names(script: Script) -> set[str]:
    return set(script.tool_names[-1])


FACTORY_TOOLS = {"code_list", "code_get", "change_get", "factory_status"}

ALL = "帮我改一下模型，再做个看板页面"


def test_every_enabled_tool_is_there_and_admin_switches_still_turn_tools_off(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        run(client, ALL)
        assert {"cube_query", "make_chart", "write_artifact", "ask_user", "propose_edit"} | (
            FACTORY_TOOLS
        ) <= tool_names(script)
        client.put(
            f"{CONFIG}/capabilities/tool/code_get",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        run(client, ALL)
        assert "code_get" not in tool_names(script)
        assert FACTORY_TOOLS - {"code_get"} <= tool_names(script)


SPACE_TOOLS = {"code_list", "code_get", "change_get", "factory_status", "code_validate"}


def test_a_conversation_without_a_space_is_not_offered_tools_that_need_one(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        run(client, ALL, space=None)
        offered = tool_names(script)
        assert FACTORY_TOOLS <= SPACE_TOOLS and not (SPACE_TOOLS | {"propose_edit"}) & offered
        assert {"cube_query", "make_chart", "write_artifact", "ask_user"} <= offered
        assert "当前没有可用的修改工具" in last_instructions(script)
        run(client, ALL)
        assert FACTORY_TOOLS | {"propose_edit"} <= tool_names(script)


def test_plan_mode_withholds_proposal_tools_for_that_message_only(mcp):

    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        run(client, ALL, plan=True)
        offered = tool_names(script)
        assert not {"propose_edit", "propose_memory"} & offered
        assert {"cube_query", "code_get", "ask_user"} <= offered
        assert "## 计划模式" in last_instructions(script)
        run(client, ALL)
        assert "propose_edit" in tool_names(script)
        assert "## 计划模式" not in last_instructions(script)


def test_prompt_has_admin_then_model_then_personal_text_and_no_mode_section(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        client.put(
            f"{CONFIG}/prompts/tenant",
            json={"body": "管理员口径", "note": "n"},
            headers=auth("tok-admin"),
        )
        client.put(f"{CONFIG}/prompts/user", json={"body": "我的偏好", "note": ""}, headers=auth())
        client.put(
            f"{CONFIG}/model-settings/2",
            json={"instructions": "回答要简短"},
            headers=auth("tok-admin"),
        )
        run(client, model="2")
    text = last_instructions(script)
    marks = ["### 管理员说明", "### 模型说明", "### 个人通用说明"]
    positions = [text.index(m) for m in marks]
    assert positions == sorted(positions)
    assert "回答要简短" in text and "当前模式" not in text


def test_model_instructions_apply_only_to_that_model(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        client.put(
            f"{CONFIG}/model-settings/2",
            json={"instructions": "只给强模型"},
            headers=auth("tok-admin"),
        )
        run(client, model="1")
        assert "只给强模型" not in last_instructions(script)
        run(client, model="2")
        assert "只给强模型" in last_instructions(script)


def test_prompt_version_no_longer_carries_a_mode(mcp):
    with build_app(Script(("text", "好")), mcp, models=MODELS) as client:
        sid, _ = run(client, mode="chat")
    reply = [m for m in stored(sid)[0] if m.role == "assistant"][-1]
    assert reply.prompt_version.startswith("builtin-") and ".m" not in reply.prompt_version


def test_session_detail_shows_model_label_on_replies(mcp):
    with build_app(Script(("text", "好")), mcp, models=MODELS) as client:
        sid, _ = run(client, model="2")
        detail = client.get(f"/api/v1/assistant/sessions/{sid}", headers=auth()).json()
    reply = [m for m in detail["messages"] if m["role"] == "assistant"][-1]
    assert (reply["llm_model"], reply["mode"]) == ("强模型", None)


def test_page_kit_is_offered_and_html_with_untrusted_scripts_is_sent_back(mcp):

    html = '<html><head><script src="https://cdn.tailwindcss.com"></script></head><body>x</body></html>'
    script = Script(
        ("tool", "write_artifact", {"kind": "html", "title": "页面", "content": html}),
        ("text", "好"),
    )
    with build_app(script, mcp, models=MODELS) as client:
        run(client, ALL)
        assert "page_kit" in tool_names(script)
        retries = [
            str(part.content)
            for message in script.received[-1]
            for part in getattr(message, "parts", [])
            if is_retry(part)
        ]
        assert retries and "https://cdn.tailwindcss.com" in retries[0] and "page_kit" in retries[0]


def test_component_pages_are_checked_and_repaired_when_written(mcp):

    queries = (
        '<script type="application/json" id="sz-queries">{"q": {"source": "model", "request": '
        '{"model_id": "sales", "view": "orders", "query": {"measures": ["orders.gmv"], '
        '"dimensions": ["orders.region"]}}}}</script>'
    )

    def page(tag: str) -> str:
        return f'<html data-style="light"><head>{queries}</head><body>{tag}</body></html>'

    bar = (
        '<section data-sz="{key}" data-card="by_region" data-card-title="各区域" data-query="q" '
        'data-x="orders.region" data-y="{y}"></section>'
    )
    script = Script(
        (
            "tool",
            "write_artifact",
            {
                "kind": "html",
                "title": "页面",
                "content": page(bar.format(key="bar@1", y="orders.profit")),
            },
        ),
        (
            "tool",
            "write_artifact",
            {
                "kind": "html",
                "title": "页面",
                "content": page(bar.format(key="bar", y="orders.gmv")),
            },
        ),
        ("text", "好"),
    )
    with build_app(script, mcp, models=MODELS) as client:
        sid, _ = run(client)
        parts = [part for message in script.received[-1] for part in getattr(message, "parts", [])]
        retries = [str(p.content) for p in parts if is_retry(p)]
        assert retries and "orders.profit" in retries[0] and "orders.gmv" in retries[0]
        returns = [p.content for p in parts if getattr(p, "part_kind", "") == "tool-return"]
        assert any("bar@1" in str(r.get("notes")) for r in returns if isinstance(r, dict)), returns
        listed = client.get(f"/api/v1/assistant/sessions/{sid}/artifacts", headers=auth()).json()
        detail = client.get(
            f"/api/v1/assistant/sessions/{sid}/artifacts/{listed[0]['id']}", headers=auth()
        ).json()
        assert 'data-sz="bar@1"' in detail["versions"][-1]["content"]


def test_page_style_must_be_a_known_style_and_reaches_the_prompt(mcp):
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        sid = new_session(space_id=SPACE)
        body, _ = submit(sid, "你好", page_style="nope")
        assert post(client, body, "tok-ok").status_code == 422
        assert stored(sid)[0] == []
        run(client, page_style="dark-board")
        assert "新页面默认风格：dark-board" in last_instructions(script)
        body, _ = submit(sid, "再来", style_tag="nope")
        assert post(client, body, "tok-ok").status_code == 422
        run(client, page_style="dark-board", style_tag="ink-copper")
        assert "这条消息指定了页面风格：ink-copper（墨与铜）" in last_instructions(script)
        body, _ = submit(sid, "再来", analysis_tag="columns")
        assert post(client, body, "tok-ok").status_code == 422


def test_a_table_in_context_brings_the_join_section_unless_table_describe_is_off(mcp):

    table = [{"kind": "table", "id": "tbl_targets", "label": "区域目标"}]
    script = Script(("text", "好"))
    with build_app(script, mcp, models=MODELS) as client:
        run(client, "各区域退款")
        assert "## 数据表" not in last_instructions(script)
        run(client, "各区域退款和目标", context=table)
        assert "## 数据表" in last_instructions(script)
        client.put(
            f"{CONFIG}/capabilities/tool/table_describe",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        run(client, "各区域退款和目标", context=table)
        assert "## 数据表" not in last_instructions(script)


def test_auto_records_the_resolved_model_id_and_name_and_review_shows_it(mcp):
    with build_app(Script(("text", "好")), mcp, models=MODELS) as client:
        sid, _ = run(client)
        review = client.get(
            f"/api/v1/assistant/admin/sessions/{sid}", headers=auth("tok-admin")
        ).json()
    reply = [m for m in stored(sid)[0] if m.role == "assistant"][-1]
    assert (reply.llm_model_id, reply.llm_model) == ("1", "快模型")
    shown = [m for m in review["messages"] if m["role"] == "assistant"][-1]
    assert (shown["llm_model_id"], shown["llm_model"]) == ("1", "快模型")
    assert shown["usage"]["requests"] == 1


def test_without_the_model_list_the_name_comes_from_the_gateway(mcp):

    def info(request):
        if request.url.path == "/api/v1/ai/llm/info":
            import httpx

            body = {"model": "默认模型", "context_window": 8000, "max_output_tokens": 1000}
            return httpx.Response(200, json=body)
        return None

    with build_app(Script(("text", "好")), mcp, platform_override=info) as client:
        sid, _ = run(client)
    reply = [m for m in stored(sid)[0] if m.role == "assistant"][-1]
    assert (reply.llm_model_id, reply.llm_model) == (None, "默认模型")
