from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import time
import uuid

import pytest
from pydantic_ai.messages import BinaryContent, ModelRequest, ToolReturnPart, UserPromptPart

from shuzi_assistant import craft_catalog
from shuzi_assistant.capabilities import TOOL_KINDS
from shuzi_assistant.config import Settings
from shuzi_assistant.deck_tools import DECK_TOOL, NOT_CHECKED, DeckRunner
from tests.support.png import make_png
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_attachments_chat import MODELS
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, stored
from tests.test_deck_builder import needs_node
from tests.test_deck_render import needs_cli
from tests.test_office_ai import API, OK, fixture, parts_of

DECKCRAFT = craft_catalog.app_of("pptx").version

QUERY = {"measures": ["v.amount"], "dimensions": ["v.region"]}
PNG = make_png(32, 18, lambda x, y: (20 + x, 40, 80 + y))


@pytest.fixture
def mcp_query(clean_database):
    from tests.test_chat import RESULT

    with serve(
        make_app([], call_results={"cube_query": {"content": [], "structuredContent": RESULT}})
    ) as url:
        yield url


class FakeRunner:
    mode = "subprocess"

    def __init__(self, *, render: bool = True, findings: list | None = None) -> None:
        self.render = render
        self.findings = findings or []
        self.plans: list[dict] = []

    async def usable(self):
        return self.mode is not None

    async def aclose(self):
        pass

    async def build(self, plan, titles, texts):
        self.plans.append(plan)
        pages = len(plan["slides"])
        return {
            "ok": True,
            "file": base64.b64encode(fixture("review.pptx")).decode(),
            "findings": self.findings,
            "thumbnails": [base64.b64encode(PNG).decode()] * pages if self.render else [],
            "render": {"status": "ok"}
            if self.render
            else {"status": "not_rendered", "reason": f"执行器里没有 DeckCraft {DECKCRAFT} 命令行"},
        }


class Unavailable(FakeRunner):
    mode = None


def spec(query_id: str, **over) -> dict:
    raw = {
        "title": "华北简报",
        "slides": [
            {"kind": "title", "title": "华北简报", "subtitle": "十月"},
            {
                "kind": "table",
                "title": "华北金额",
                "header": ["区域", "金额"],
                "rows": [["华北", 88.5]],
                "source": {"query_id": query_id, "columns": ["v.region", "v.amount"]},
            },
            {
                "kind": "kpi",
                "title": "两个数",
                "items": [
                    {
                        "label": "华北",
                        "value": 88.5,
                        "source": {"query_id": query_id, "columns": ["v.amount"]},
                    },
                    {
                        "label": "华北（元）",
                        "value": 88.5,
                        "unit": "元",
                        "source": {"query_id": query_id, "columns": ["v.amount"]},
                    },
                ],
            },
        ],
    }
    raw.update(over)
    return raw


def turn(client, sid, *steps, text="做一份 PPT", **extra) -> Script:
    script = Script(*steps, ("text", "好"))
    client.app.state.model_factory = lambda *_: script.model()
    response = post(client, submit(sid, text, **extra)[0])
    assert response.status_code == 200, response.text
    return script


def queried(client, sid) -> str:
    turn(
        client,
        sid,
        ("tool", "cube_query", {"model_id": "valuation", "query": QUERY}),
        text="查一下",
    )
    output = parts_of(sid, "cube_query")[-1][1]["output"]
    return output.get("query_id") or output.get("queryId")


def sent_images(script: Script) -> list[BinaryContent]:
    found = []
    for messages in script.received:
        for message in messages:
            if isinstance(message, ModelRequest):
                for part in message.parts:
                    items = (
                        part.content if isinstance(part, UserPromptPart | ToolReturnPart) else []
                    )
                    if isinstance(items, list):
                        found += [i for i in items if isinstance(i, BinaryContent)]
    return found


def test_deck_create_is_shown_to_the_user():
    assert TOOL_KINDS[DECK_TOOL] == "visible"


def test_deck_create_definition_is_provider_safe_and_within_budget():

    from pydantic_ai.models import ModelRequestParameters

    from shuzi_assistant.agent import make_model
    from shuzi_assistant.deck_tools import DeckAccess
    from shuzi_assistant.local_tools import build_local_toolset
    from tests.test_tool_schemas import MAX_TOOL_CHARS, ME, NAME, _nothing

    toolset = build_local_toolset(
        lookup=_nothing,
        chart_versions={},
        db=None,  # type: ignore[arg-type]
        session_id=uuid.uuid4(),
        deck=DeckAccess(ME, DeckRunner(Settings())),
    )
    model = make_model("http://platform", ME)
    prepared = model.customize_request_parameters(
        ModelRequestParameters(function_tools=[toolset.tools[DECK_TOOL].tool_def])
    )
    [definition] = prepared.function_tools
    sent = model._map_tool_definition(definition, {})  # type: ignore[attr-defined]
    function = sent["function"]
    assert NAME.match(function["name"]) and function["parameters"]["type"] == "object"
    assert "strict" not in function
    size = len(json.dumps(sent, ensure_ascii=False))
    assert size <= MAX_TOOL_CHARS, size


@pytest.mark.integration
def test_success_creates_an_office_file_with_thumbnails(mcp_query):
    sid = new_session()
    runner = FakeRunner()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = runner
        qid = queried(client, sid)
        script = turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid), "name": "华北简报"}))
        assert DECK_TOOL in script.tool_names[0]
        assert "## 新建演示（PPT）" in script.instructions[0]
        assert "load_skill" in script.instructions[0] and "deck：" in script.instructions[0]
        [(_, part)] = parts_of(sid, DECK_TOOL)
        assert part["state"] == "output-available", part
        out = part["output"]
        assert out["created"] and out["slides"] == 3 and out["name"] == "华北简报.pptx"
        assert out["render"]["status"] == "ok" and out["render"]["visual_check"] != NOT_CHECKED
        assert out["sources"][qid]["model_id"] == "valuation"

        assert "images" not in out and sent_images(script) == []

        files = client.get(f"{API}/files", headers=OK).json()
        [mine] = [f for f in files if f["id"] == out["artifact_id"]]
        assert mine["format"] == "pptx" and mine["latest_version"] == 1
        detail = client.get(f"{API}/files/{out['artifact_id']}", headers=OK).json()
        assert detail["versions"][0]["source"] == "assistant"
        data = client.get(f"{API}/files/{out['artifact_id']}/versions/1/file", headers=OK)
        assert data.content == fixture("review.pptx")

        assert [t["slide"] for t in out["thumbnails"]] == [1, 2, 3]
        got = client.get(out["thumbnails"][0]["url"], headers=OK)
        assert (
            got.status_code == 200
            and got.content == PNG
            and got.headers["content-type"] == "image/png"
        )
        for token in ("tok-other", "tok-same-id"):
            other = client.get(
                out["thumbnails"][0]["url"], headers={"Authorization": f"Bearer {token}"}
            )
            assert other.status_code == 404, token

        sha = hashlib.sha256(fixture("review.pptx")).hexdigest()
        assert (
            client.get(f"{API}/files/{out['artifact_id']}/previews/{sha}", headers=OK).status_code
            == 404
        )

        [plan] = runner.plans
        assert len(plan["slides"]) == 3

    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = runner
        script = turn(client, sid, ("text", "好"), text="看看那份文件")
        assert out["artifact_id"] in script.instructions[0]


@pytest.mark.integration
def test_the_deck_group_loads_on_demand_with_its_skill(mcp_query):

    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = FakeRunner()
        script = turn(client, sid, ("tool", "load_tools", {"groups": ["deck"]}), text="查一下")
        assert DECK_TOOL not in script.tool_names[0] and DECK_TOOL in script.tool_names[1]
        assert (
            "- deck：" in script.instructions[0] and "新建演示（PPT）" not in script.instructions[0]
        )
        [(_, part)] = parts_of(sid, "load_tools")
        notes = part["output"]["notes"]
        assert "## 新建演示（PPT）" in notes and "## 先搭故事线，再写页" in notes


@pytest.mark.integration
def test_blocking_findings_are_a_tool_error_naming_the_slide(mcp_query):
    sid = new_session()
    runner = FakeRunner()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = runner
        qid = queried(client, sid)
        bad = spec(qid)
        bad["slides"][1]["rows"] = [["华北", 99.9]]
        bad["slides"][2]["title"] = "两" * 60
        long = "很长的一条要点" * 14
        bad["slides"].append(
            {"kind": "bullets", "title": "要点", "bullets": [{"text": long, "sub": [long] * 4}] * 6}
        )
        turn(client, sid, ("tool", DECK_TOOL, {"spec": bad}))
        [(_, part)] = parts_of(sid, DECK_TOOL)
        said = json.dumps(part, ensure_ascii=False)
        assert part["state"] == "output-error", part
        assert "第 2 页" in said and "slides[1].rows" in said and "对不上" in said
        assert "第 4 页" in said and "slides[3].bullets" in said and "最小字号" in said
        assert runner.plans == []
        assert [
            f for f in client.get(f"{API}/files", headers=OK).json() if f["format"] == "pptx"
        ] == []

        client.app.state.deck_runner = FakeRunner(
            findings=[
                {
                    "code": "blank_render",
                    "severity": "error",
                    "slide": 2,
                    "message": "第 2 页渲染出来是一整片空白",
                }
            ]
        )
        turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}))
        part = parts_of(sid, DECK_TOOL)[-1][1]
        assert part["state"] == "output-error" and "一整片空白" in json.dumps(
            part, ensure_ascii=False
        )
        assert [
            f for f in client.get(f"{API}/files", headers=OK).json() if f["format"] == "pptx"
        ] == []


@pytest.mark.integration
def test_without_a_deck_executor_or_in_plan_mode_the_tool_is_not_offered(mcp_query):
    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = Unavailable()
        script = turn(client, sid, ("text", "好"))
        assert DECK_TOOL not in script.tool_names[0]
        assert "新建演示" not in script.instructions[0]
        assert "deck：" not in script.instructions[0]
        client.app.state.deck_runner = FakeRunner()
        script = turn(client, sid, ("text", "好"), plan=True)
        assert DECK_TOOL not in script.tool_names[0]


@pytest.mark.integration
def test_a_vision_model_sees_thumbnails_and_the_stream_does_not(mcp_query):
    sid = new_session()
    with build_app(Script(("text", "")), mcp_query, models=MODELS, deck_model_images=2) as client:
        client.app.state.deck_runner = FakeRunner(
            findings=[
                {"code": "long_title", "severity": "warning", "slide": 3, "message": "标题两行"}
            ]
        )
        qid = queried(client, sid)
        script = turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}), model="1")
        images = sent_images(script)
        assert [i.identifier for i in images] == ["slide-1", "slide-3"]
        assert all(i.data == PNG for i in images)
        [(_, part)] = parts_of(sid, DECK_TOOL)
        assert isinstance(part["output"], dict) and "第 1、3 页" in part["output"]["images"]
        assert "iVBOR" not in json.dumps(stored(sid)[0][-1].parts)

        script = turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}), model="2")
        assert sent_images(script) == []
        out = parts_of(sid, DECK_TOOL)[-1][1]["output"]
        assert "images" not in out and out["findings"][0]["code"] == "long_title"


@pytest.mark.integration
def test_not_rendered_says_no_visual_check(mcp_query):
    sid = new_session()
    with build_app(Script(("text", "")), mcp_query, models=MODELS) as client:
        client.app.state.deck_runner = FakeRunner(render=False)
        qid = queried(client, sid)
        script = turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}), model="1")
        out = parts_of(sid, DECK_TOOL)[-1][1]["output"]
        assert out["created"] and out["thumbnails"] == []
        assert out["render"] == {
            "status": "not_rendered",
            "visual_check": NOT_CHECKED,
            "reason": f"执行器里没有 DeckCraft {DECKCRAFT} 命令行",
        }
        assert NOT_CHECKED in out["note"] and "不要说看过" in out["note"]
        assert sent_images(script) == []


@pytest.mark.integration
@needs_node
@needs_cli
def test_real_executor_end_to_end(mcp_query):
    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = DeckRunner(Settings())
        qid = queried(client, sid)
        turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}))
        out = parts_of(sid, DECK_TOOL)[-1][1]["output"]
        assert out["created"] and out["render"]["status"] == "ok", out
        assert len(out["thumbnails"]) == 3
        png = client.get(out["thumbnails"][1]["url"], headers=OK).content
        assert png.startswith(b"\x89PNG")
        data = client.get(f"{API}/files/{out['artifact_id']}/versions/1/file", headers=OK).content
        assert data.startswith(b"PK")


def image_spec(qid: str, *attachments: str) -> dict:
    raw = spec(qid)
    raw["slides"] += [
        {
            "kind": "image_text",
            "title": f"门店 {i}",
            "image": {"attachment_id": a},
            "bullets": ["样板间"],
        }
        for i, a in enumerate(attachments)
    ]
    return raw


@pytest.mark.integration
def test_image_text_uses_only_this_conversations_own_image_attachments(mcp_query, monkeypatch):
    from shuzi_assistant import deck_tools
    from tests.test_attachments_chat import attach
    from tests.test_chat import ME, Principal

    other_user = Principal("default", "u2", "viewer", "李四", "tok-other")
    sid, elsewhere = new_session(), new_session()
    mine = attach(sid, name="店.png", kind="image", media="image/png", data=PNG)
    runner = FakeRunner()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = runner
        qid = queried(client, sid)

        turn(client, sid, ("tool", DECK_TOOL, {"spec": image_spec(qid, mine, mine)}))
        assert parts_of(sid, DECK_TOOL)[-1][1]["output"]["created"]
        [plan] = runner.plans
        assert list(plan["images"]) == [mine] and json.dumps(plan).count("base64,") == 1

        theirs = attach(
            new_session(other_user),
            name="x.png",
            kind="image",
            media="image/png",
            data=PNG,
            principal=other_user,
        )
        stray = attach(
            elsewhere, name="y.png", kind="image", media="image/png", data=PNG, principal=ME
        )
        for wrong in (theirs, stray):
            turn(client, sid, ("tool", DECK_TOOL, {"spec": image_spec(qid, wrong)}))
            part = parts_of(sid, DECK_TOOL)[-1][1]
            assert part["state"] == "output-error" and f"没有图片附件「{wrong}」" in json.dumps(
                part, ensure_ascii=False
            )

        gif = attach(sid, name="a.gif", kind="image", media="image/gif", data=b"GIF89a\x01")
        zero = attach(
            sid,
            name="z.png",
            kind="image",
            media="image/png",
            data=PNG[:16] + b"\x00" * 8 + PNG[24:],
        )
        for bad in (gif, zero):
            turn(client, sid, ("tool", DECK_TOOL, {"spec": image_spec(qid, bad)}))
            part = parts_of(sid, DECK_TOOL)[-1][1]
            assert part["state"] == "output-error" and "能读出宽高" in json.dumps(
                part, ensure_ascii=False
            )

        monkeypatch.setattr(deck_tools, "MAX_IMAGE_BYTES", len(PNG) - 1)
        turn(client, sid, ("tool", DECK_TOOL, {"spec": image_spec(qid, mine)}))
        assert "8MB 以内" in json.dumps(parts_of(sid, DECK_TOOL)[-1][1], ensure_ascii=False)
        monkeypatch.setattr(deck_tools, "MAX_IMAGE_BYTES", 8 * 1024 * 1024)
        monkeypatch.setattr(deck_tools, "MAX_IMAGES_BYTES", len(PNG) + 1)
        second = attach(sid, name="店2.png", kind="image", media="image/png", data=PNG + b"\x00")
        turn(client, sid, ("tool", DECK_TOOL, {"spec": image_spec(qid, mine, second)}))
        assert "图片合计不能超过" in json.dumps(parts_of(sid, DECK_TOOL)[-1][1], ensure_ascii=False)
        assert len(runner.plans) == 1


@pytest.mark.integration
def test_output_over_the_office_size_limit_is_not_stored(mcp_query, monkeypatch):
    from shuzi_assistant import deck_tools

    monkeypatch.setattr(deck_tools, "OFFICE_MAX_BYTES", 1000)
    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = FakeRunner()
        qid = queried(client, sid)
        turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}))
        part = parts_of(sid, DECK_TOOL)[-1][1]
        assert part["state"] == "output-error" and "超过 Office 文件的上限" in json.dumps(
            part, ensure_ascii=False
        )
        assert [
            f for f in client.get(f"{API}/files", headers=OK).json() if f["format"] == "pptx"
        ] == []


class Broken(FakeRunner):
    async def build(self, plan, titles, texts):
        out = await super().build(plan, titles, texts)
        out["findings"] = [
            {
                "code": "structure",
                "severity": "error",
                "message": "ppt/slides/slide1.xml 不是格式正确的 XML",
            }
        ]
        return out


class OldExecutor(FakeRunner):
    async def build(self, plan, titles, texts):
        from shuzi_assistant.office_craft import ExecUnavailableError

        raise ExecUnavailableError("执行器里没有演示生成器")


@pytest.mark.integration
def test_generator_faults_are_a_plain_result_not_a_retry(mcp_query):

    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        qid = queried(client, sid)
        for runner, said in ((Broken(), "演示生成器的问题"), (OldExecutor(), "不可用")):
            client.app.state.deck_runner = runner
            turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}))
            part = parts_of(sid, DECK_TOOL)[-1][1]
            assert part["state"] == "output-available" and part["output"]["created"] is False
            assert (
                said in part["output"]["error"]
                and "不要换着写法反复调用" in part["output"]["error"]
            )


async def test_an_executor_without_deck_mode_is_unavailable_and_hides_the_tool(monkeypatch):
    from shuzi_assistant.office_craft import ExecFailedError, ExecUnavailableError

    runner = DeckRunner(Settings(craft_exec_socket="/nonexistent.sock"))

    async def old(job):
        raise ExecFailedError("执行器出错：不认识的应用或版本")

    monkeypatch.setattr(runner, "_ask", old)
    with pytest.raises(ExecUnavailableError):
        await runner.build({"slides": []}, [], [])


async def _settle(runner):
    if runner._probe_task is not None:
        await runner._probe_task


async def test_the_probe_never_blocks_and_recovers_after_its_ttl(monkeypatch):

    from shuzi_assistant import deck_tools

    runner = DeckRunner(Settings(craft_exec_socket="/nonexistent.sock"))
    answers = [b'{"fatal": "\\u4e0d\\u8ba4\\u8bc6\\u7684\\u5e94\\u7528\\u6216\\u7248\\u672c"}']
    calls = []

    async def socket(payload):
        assert json.loads(payload) == {"mode": "deck", "probe": True}
        calls.append(1)
        await asyncio.sleep(0.05)
        return answers[0]

    monkeypatch.setattr(runner, "_socket", socket)
    got = await asyncio.gather(*(runner.usable() for _ in range(10)))
    assert got == [False] * 10
    await _settle(runner)
    assert calls == [1]
    assert await runner.usable() is False and calls == [1]
    answers[0] = b'{"ok": true, "probe": true}'
    monkeypatch.setattr(runner, "_expires", 0.0)
    assert await runner.usable() is False
    await _settle(runner)
    assert await runner.usable() is True and len(calls) == 2
    assert runner._expires - time.monotonic() > deck_tools.PROBE_FAIL_TTL


async def test_a_hanging_executor_does_not_delay_the_chat(monkeypatch):
    from shuzi_assistant import deck_tools

    monkeypatch.setattr(deck_tools, "PROBE_TIMEOUT", 0.2)
    runner = DeckRunner(Settings(craft_exec_socket="/nonexistent.sock"))

    async def hang(payload):
        await asyncio.sleep(60)

    monkeypatch.setattr(runner, "_socket", hang)
    began = time.monotonic()
    assert await runner.usable() is False
    assert time.monotonic() - began < 0.05
    await _settle(runner)
    assert runner._known is False and runner._expires > time.monotonic()
    await runner.aclose()


@pytest.mark.integration
def test_thumbnail_headers_and_admin_switch(mcp_query):
    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.deck_runner = FakeRunner()
        qid = queried(client, sid)
        turn(client, sid, ("tool", DECK_TOOL, {"spec": spec(qid)}))
        out = parts_of(sid, DECK_TOOL)[-1][1]["output"]
        got = client.get(out["thumbnails"][0]["url"], headers=OK)
        assert got.headers["content-type"] == "image/png"
        assert got.headers["x-content-type-options"] == "nosniff"
        assert got.headers["cache-control"] == "private, max-age=31536000, immutable"

        client.put(
            "/api/v1/assistant/config/capabilities/tool/deck_create",
            json={"enabled": False},
            headers={"Authorization": "Bearer tok-admin"},
        )
        script = turn(client, sid, ("text", "好"))
        assert DECK_TOOL not in script.tool_names[0] and "deck：" not in script.instructions[0]
