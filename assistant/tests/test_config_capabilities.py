from __future__ import annotations

import pytest

from shuzi_assistant.page_kit import DEFAULT_SOURCES
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import QUERY, RESULT, build_app, events, post
from tests.test_chat import new_session as _new_session


def new_session(*args, **kwargs):

    return _new_session(*args, space_id="space-1", **kwargs)


pytestmark = pytest.mark.integration
BASE = "/api/v1/assistant/config"


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


def tool_names(script: Script, index: int = -1) -> set[str]:

    return {t for t in script.tool_names[index]}


def test_all_builtin_tools_are_listed_and_enabled_by_default(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        rows = client.get(f"{BASE}/capabilities", headers=auth("tok-admin")).json()
    keys = {r["key"] for r in rows}
    assert {
        "cube_list_models",
        "cube_get_metadata",
        "cube_query",
        "make_chart",
        "write_artifact",
        "edit_artifact",
        "ask_user",
        "load_skill",
    } <= keys
    assert all(r["enabled"] and r["kind"] == "tool" for r in rows)

    assert {r["key"] for r in rows if r["risk"] != "read"} == {
        "propose_edit",
        "propose_memory",
        "propose_component",
        "office_propose",
    }
    assert {r["key"]: r["risk"] for r in rows}["propose_edit"] == "write"


def test_only_admins_read_or_change_capabilities_and_settings(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        for method, path, body in [
            ("get", "/capabilities", None),
            ("put", "/capabilities/tool/make_chart", {"enabled": False}),
            ("get", "/settings", None),
            ("put", "/settings", {"max_tool_rounds": 3}),
            ("get", "/audit", None),
        ]:
            response = getattr(client, method)(
                f"{BASE}{path}", **({"json": body} if body else {}), headers=auth("tok-ok")
            )
            assert response.status_code == 403, path


def test_unknown_tool_key_is_404(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        response = client.put(
            f"{BASE}/capabilities/tool/nope", json={"enabled": False}, headers=auth("tok-admin")
        )
    assert response.status_code == 404


def test_a_disabled_local_tool_is_gone_from_the_next_message(mcp):
    sid = new_session()
    script = Script(("text", "一"), ("text", "二"), ("text", "三"))
    with build_app(script, mcp) as client:
        first, _ = submit(sid, "问一")
        post(client, first)
        assert "make_chart" in tool_names(script)
        client.put(
            f"{BASE}/capabilities/tool/make_chart",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        second, _ = submit(sid, "问二")
        post(client, second)
        assert "make_chart" not in tool_names(script) and "ask_user" in tool_names(script)
        client.put(
            f"{BASE}/capabilities/tool/make_chart",
            json={"enabled": True},
            headers=auth("tok-admin"),
        )
        third, _ = submit(sid, "问三")
        post(client, third)
    assert "make_chart" in tool_names(script)


def test_a_disabled_platform_tool_is_gone_too(mcp):
    sid = new_session()
    script = Script(("text", "好"))
    with build_app(script, mcp) as client:
        client.put(
            f"{BASE}/capabilities/tool/cube_query",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        body, _ = submit(sid, "问")
        post(client, body)
    assert "cube_query" not in tool_names(script) and "cube_list_models" in tool_names(script)


def test_capabilities_are_per_tenant(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        client.put(
            f"{BASE}/capabilities/tool/make_chart",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        other = client.get(f"{BASE}/capabilities", headers=auth("tok-admin2")).json()
    assert all(r["enabled"] for r in other)


def test_settings_defaults_validation_and_persistence(mcp):
    with build_app(Script(("text", "x")), mcp, max_tool_rounds=4) as client:
        default = client.get(f"{BASE}/settings", headers=auth("tok-admin")).json()
        assert default == {
            "max_tool_rounds": 4,
            "retention_days": None,
            "compliance_hold": False,
            "auto_apply": True,
            "memory_enabled": True,
            "page_sources": list(DEFAULT_SOURCES),
        }
        for bad in [
            {"max_tool_rounds": 0},
            {"max_tool_rounds": 101},
            {"retention_days": 0},
            {"auto_apply": None},
        ]:
            assert (
                client.put(f"{BASE}/settings", json=bad, headers=auth("tok-admin")).status_code
                == 422
            )
        saved = client.put(
            f"{BASE}/settings",
            json={"max_tool_rounds": 2, "retention_days": 90, "compliance_hold": True},
            headers=auth("tok-admin"),
        ).json()
        assert saved == {
            "max_tool_rounds": 2,
            "retention_days": 90,
            "compliance_hold": True,
            "auto_apply": True,
            "memory_enabled": True,
            "page_sources": list(DEFAULT_SOURCES),
        }

        partial = client.put(
            f"{BASE}/settings", json={"retention_days": None}, headers=auth("tok-admin")
        ).json()
        assert partial == {
            "max_tool_rounds": 2,
            "retention_days": None,
            "compliance_hold": True,
            "auto_apply": True,
            "memory_enabled": True,
            "page_sources": list(DEFAULT_SOURCES),
        }


def test_the_round_limit_setting_applies_to_the_next_message(mcp):
    sid = new_session()

    with build_app(Script(QUERY, QUERY, ("text", "好")), mcp, max_tool_rounds=6) as client:
        client.put(f"{BASE}/settings", json={"max_tool_rounds": 1}, headers=auth("tok-admin"))
        response = post(client, submit(sid, "问")[0])
    error = next(e for e in events(response) if e["type"] == "error")
    assert "已达到最大步数" in error["errorText"]


def test_every_change_is_audited_with_old_and_new_values(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        client.put(
            f"{BASE}/capabilities/tool/make_chart",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        client.put(f"{BASE}/settings", json={"max_tool_rounds": 3}, headers=auth("tok-admin"))
        rows = client.get(f"{BASE}/audit", headers=auth("tok-admin")).json()
        assert client.get(f"{BASE}/audit", headers=auth("tok-admin2")).json() == []
    by_action = {r["action"]: r for r in rows}
    assert rows[0]["action"] == "settings.update"
    assert by_action["capability.update"]["target"] == "tool:make_chart"
    assert by_action["capability.update"]["detail"] == {"enabled": {"old": True, "new": False}}
    assert by_action["settings.update"]["detail"]["max_tool_rounds"] == {"old": 40, "new": 3}
    assert all(r["actor_id"] == "admin1" for r in rows)


def test_capabilities_registers_the_factory_tools_as_read():

    from shuzi_assistant.capabilities import BUILTIN_TOOLS, TOOL_NAMES

    for name in ("code_list", "code_get", "change_get", "factory_status"):
        assert BUILTIN_TOOLS[name] == "read" and name in TOOL_NAMES


def test_capabilities_registers_the_creation_tools_as_read():

    from shuzi_assistant.capabilities import BUILTIN_TOOLS, TOOL_NAMES

    for name in ("code_example", "code_validate"):
        assert BUILTIN_TOOLS[name] == "read" and name in TOOL_NAMES


@pytest.mark.parametrize("tool", ["code_validate", "code_example", "code_list"])
def test_without_a_creation_tool_the_assistant_is_not_told_to_create(mcp, tool):

    sid = new_session()
    script = Script(("text", "一"))
    with build_app(script, mcp) as client:
        client.put(
            f"{BASE}/capabilities/tool/{tool}",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        first, _ = submit(sid, "帮我改一下模型")
        post(client, first)
    prompt = script.instructions[-1] or ""
    assert "## 新建语义模型和数据集" not in prompt and "当前不能新建" in prompt
    assert "propose_edit" in prompt and "[[edit-receipt]]" in prompt


def test_without_code_list_the_assistant_is_not_told_to_save_reports(mcp):

    sid = new_session()
    script = Script(("text", "一"))
    with build_app(script, mcp) as client:
        client.put(
            f"{BASE}/capabilities/tool/code_list",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        first, _ = submit(sid, "帮我改一下模型")
        post(client, first)
    prompt = script.instructions[-1] or ""
    assert "## 保存到平台" not in prompt and "在探索中打开" in prompt
    assert "propose_edit" in prompt and "[[edit-receipt]]" in prompt


def test_a_disabled_propose_edit_is_gone_from_the_next_message(mcp):

    sid = new_session()
    script = Script(("text", "一"), ("text", "二"))
    with build_app(script, mcp) as client:
        first, _ = submit(sid, "帮我改一下模型")
        post(client, first)
        assert "propose_edit" in tool_names(script)
        assert "propose_edit" in (script.instructions[-1] or "")
        client.put(
            f"{BASE}/capabilities/tool/propose_edit",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        second, _ = submit(sid, "帮我改一下模型")
        post(client, second)
    assert "propose_edit" not in tool_names(script) and "ask_user" in tool_names(script)

    assert "propose_edit" not in (script.instructions[-1] or "")


def test_without_code_get_the_assistant_is_not_told_to_propose(mcp):

    sid = new_session()
    script = Script(("text", "一"))
    with build_app(script, mcp) as client:
        client.put(
            f"{BASE}/capabilities/tool/code_get",
            json={"enabled": False},
            headers=auth("tok-admin"),
        )
        first, _ = submit(sid, "问一")
        post(client, first)
    assert "propose_edit" not in (script.instructions[-1] or "")


def test_auto_apply_is_a_per_tenant_switch_that_options_reports_and_the_audit_records(mcp):

    with build_app(Script(("text", "x")), mcp) as client:
        assert client.get("/api/v1/assistant/options", headers=auth()).json()["auto_apply_allowed"]
        saved = client.put(
            f"{BASE}/settings", json={"auto_apply": False}, headers=auth("tok-admin")
        ).json()
        assert saved["auto_apply"] is False
        options = client.get("/api/v1/assistant/options", headers=auth()).json()
        assert options["auto_apply_allowed"] is False

        assert (
            client.put(f"{BASE}/settings", json={"auto_apply": True}, headers=auth()).status_code
            == 403
        )
        rows = client.get(f"{BASE}/audit", headers=auth("tok-admin")).json()
        changed = [r for r in rows if r["action"] == "settings.update"]
        assert changed[0]["detail"]["auto_apply"] == {"old": True, "new": False}
        client.put(f"{BASE}/settings", json={"auto_apply": True}, headers=auth("tok-admin"))
        assert client.get("/api/v1/assistant/options", headers=auth()).json()["auto_apply_allowed"]


def test_page_sources_are_hostnames_per_tenant_and_reach_the_browser_via_options(mcp):

    with build_app(Script(("text", "x")), mcp) as client:
        default = client.get(f"{BASE}/settings", headers=auth("tok-admin")).json()
        assert default["page_sources"] == list(DEFAULT_SOURCES)
        saved = client.put(
            f"{BASE}/settings",
            json={"page_sources": ["CDN.jsdelivr.net", "fonts.example.com"]},
            headers=auth("tok-admin"),
        )
        assert saved.json()["page_sources"] == ["cdn.jsdelivr.net", "fonts.example.com"]
        for bad in (
            ["https://x.com/a"],
            ["*.x.com"],
            ["a b"],
            ["x.com:8080"],
            ["localhost"],
            ["x.example.com"] * 21,
            None,
        ):
            refused = client.put(
                f"{BASE}/settings", json={"page_sources": bad}, headers=auth("tok-admin")
            )
            assert refused.status_code == 422, bad
        options = client.get("/api/v1/assistant/options", headers=auth()).json()
        assert options["page_sources"] == ["cdn.jsdelivr.net", "fonts.example.com"]

        other = client.get(f"{BASE}/settings", headers=auth("tok-admin2")).json()
        assert other["page_sources"] == list(DEFAULT_SOURCES)
        emptied = client.put(
            f"{BASE}/settings", json={"page_sources": []}, headers=auth("tok-admin")
        )
        assert emptied.json()["page_sources"] == []
        rows = client.get(f"{BASE}/audit", headers=auth("tok-admin")).json()
        assert "page_sources" in [r for r in rows if r["action"] == "settings.update"][0]["detail"]
