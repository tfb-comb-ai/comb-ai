from __future__ import annotations

import asyncio
import base64
import json
import subprocess
import sys
import urllib.parse
import uuid
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select

from shuzi_assistant import office_doc as od
from shuzi_assistant import office_ops
from shuzi_assistant.config import Settings
from shuzi_assistant.models import MessageRow
from shuzi_assistant.office_bridge import OfficeBridge
from shuzi_assistant.office_craft import RUNNER, CraftExecutor, CraftRun, ExecFailedError
from shuzi_assistant.prompt import office_section
from shuzi_assistant.routes.office_ai import LEGACY
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app, new_session, run_db
from tests.test_office_ai import API, OK, fixture, parts_of, run_turn, upload

CLI_DIR = Path(__file__).resolve().parents[1] / ".cache" / "craft"
needs_cli = pytest.mark.skipif(
    not (CLI_DIR / "gridcraft-0.19.1").is_dir(), reason="先 python scripts/sync_craft_cli.py"
)


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


class FakeExecutor:
    mode = "subprocess"

    def __init__(self, answer: CraftRun | Exception) -> None:
        self.answer = answer
        self.jobs: list[tuple[str, bytes, list[dict[str, Any]]]] = []

    async def run(self, fmt: str, data: bytes, changes: list[dict[str, Any]]) -> CraftRun:
        self.jobs.append((fmt, data, changes))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def propose(client, sid, aid, changes, base=1):
    args = {"summary": "改营收", "artifact_id": aid, "base_version": base, "changes": changes}
    run_turn(client, sid, ("tool", "office_propose", args))
    message_id, part = parts_of(sid, "office_propose")[-1]
    assert part["state"] == "output-available", part
    return str(message_id), part["toolCallId"]


def execute(client, sid, aid, message_id, call_id, what="execute"):
    return client.post(
        f"{API}/sessions/{sid}/office/{aid}/assistant/{what}",
        json={"message_id": message_id, "call_id": call_id, "locale": "zh-CN"},
        headers=OK,
    )


MD = "# 周会\n\n- 营收 120 万\n- 成本 80 万\n- 待办".encode()
CHANGE = [{"op": "replace_text", "line": 3, "old": "120", "new": "125"}]


def upload_md(client, sid):
    response = client.post(
        f"{API}/files",
        files={"file": ("周会.md", MD, "text/markdown")},
        data={
            "meta": json.dumps(
                {"format": "md", "name": "周会.md", "title": "周会", "session_id": str(sid)}
            )
        },
        headers=OK,
    )
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _job(changes: list[dict[str, Any]], text: bytes = MD) -> dict[str, Any]:

    job = {"app": "markdown", "file": base64.b64encode(text).decode(), "changes": changes}
    done = subprocess.run(
        [sys.executable, "-I", str(RUNNER), "run", "--cli-dir", "/nonexistent"],
        input=json.dumps(job).encode(),
        capture_output=True,
        env={},
        check=True,
    )
    return json.loads(done.stdout)


def test_markdown_changes_apply_bottom_up_against_the_lines_read():

    out = _job(
        [
            {"op": "replace_text", "line": 3, "old": "120", "new": "125"},
            {"op": "replace_lines", "start": 4, "end": 4, "text": "- 成本 82 万\n- 毛利 43 万"},
            {"op": "insert_lines", "after": 0, "text": "> 草稿"},
            {"op": "replace_lines", "start": 5, "end": 5, "text": ""},
        ]
    )
    assert out["ok"] and not out["unchanged"]
    assert base64.b64decode(out["file"]).decode() == (
        "> 草稿\n# 周会\n\n- 营收 125 万\n- 成本 82 万\n- 毛利 43 万"
    )
    assert out["output"] == [
        "第 1 行：> 草稿",
        "第 4 行：- 营收 125 万",
        "第 5 行：- 成本 82 万",
        "第 6 行：- 毛利 43 万",
    ]


def test_markdown_changes_that_do_not_fit_change_nothing():
    assert _job([{"op": "replace_text", "line": 3, "old": "999", "new": "1"}]) == {
        "ok": False,
        "step": 0,
        "error": "text found 0 times on line 3",
        "output": [],
    }
    out = _job(
        [
            {"op": "insert_lines", "after": 1, "text": "x"},
            {"op": "replace_lines", "start": 6, "end": 9, "text": ""},
        ]
    )
    assert out["ok"] is False and out["step"] == 1
    same = _job([{"op": "replace_text", "line": 3, "old": "120", "new": "120"}])
    assert same["ok"] and same["unchanged"]


def _md_settings(tmp_path: Path) -> Settings:
    return Settings(craft_exec_cli_dir=str(tmp_path))


@pytest.mark.integration
def test_markdown_dry_run_and_execute_through_the_one_executor(mcp, tmp_path):

    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        client.app.state.craft_executor = CraftExecutor(_md_settings(tmp_path))
        aid = upload_md(client, sid)
        message_id, call_id = propose(client, sid, aid, CHANGE)

        assert execute(client, sid, aid, message_id, "call_nope").status_code == 404
        dry = execute(client, sid, aid, message_id, call_id, "dry-run").json()
        assert dry == {**dry, "status": "ready", "latest_version": 1}
        assert dry["output"] == ["第 3 行：- 营收 125 万"]
        first = execute(client, sid, aid, message_id, call_id)
        assert first.status_code == 200, first.text
        out = first.json()
        assert out["status"] == "applied" and out["version"] == 2
        assert "125" in out["readback"]
        saved = client.get(f"{API}/files/{aid}/versions/2/file", headers=OK).content
        assert saved == MD.replace(b"120", b"125")
        detail = client.get(f"{API}/sessions/{sid}/artifacts/{aid}", headers=OK).json()
        latest = detail["versions"][-1]
        assert latest["source"] == "assistant" and latest["note"] == "改营收"
        assert latest["message_id"] == message_id

        assert execute(client, sid, aid, message_id, call_id).json() == out
        record = client.get(
            f"{API}/sessions/{sid}/office/{aid}/assistant/execution",
            params={"message_id": message_id, "call_id": call_id},
            headers=OK,
        )
        assert record.status_code == 200 and record.json() == out

        message2, call2 = propose(
            client, sid, aid, [{"op": "replace_text", "line": 3, "old": "125", "new": "125"}], 2
        )
        assert execute(client, sid, aid, message2, call2, "dry-run").json()["status"] == "already"
        assert execute(client, sid, aid, message2, call2).json()["status"] == "already"


@pytest.mark.integration
def test_execute_verdicts_and_retry(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload_md(client, sid)
        message_id, call_id = propose(client, sid, aid, CHANGE)

        client.app.state.craft_executor = FakeExecutor(CraftRun(ok=False, step=0, error="x"))
        out = execute(client, sid, aid, message_id, call_id).json()
        assert out == {**out, "status": "invalid", "message": "第 1 条（replace_text）：x"}

        client.app.state.craft_executor = FakeExecutor(ExecFailedError("执行超过 60 秒，已停止"))
        failed = execute(client, sid, aid, message_id, call_id).json()
        assert failed["status"] == "failed" and "60 秒" in failed["message"]
        ok = FakeExecutor(CraftRun(ok=True, output=["第 3 行：x"], file=MD + b"z"))
        client.app.state.craft_executor = ok
        assert execute(client, sid, aid, message_id, call_id).json()["status"] == "applied"

        assert ok.jobs == [("md", MD, CHANGE)]

        message2, call2 = propose(client, sid, aid, CHANGE, base=2)
        client.put(
            f"{API}/files/{aid}",
            files={"file": ("x.md", MD + b"u", "application/octet-stream")},
            data={"meta": json.dumps({"base_version": 2, "edit_id": "edit-0001"})},
            headers=OK,
        )
        late = FakeExecutor(CraftRun(ok=True, file=MD))
        client.app.state.craft_executor = late
        out = execute(client, sid, aid, message2, call2).json()
        assert out["status"] == "conflict" and out["latest_version"] == 3 and late.jobs == []


@pytest.mark.integration
def test_execute_without_an_executor_is_503_and_leaves_no_record(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload_md(client, sid)
        message_id, call_id = propose(client, sid, aid, CHANGE)

        class Missing:
            mode = None

        client.app.state.craft_executor = Missing()
        response = execute(client, sid, aid, message_id, call_id)
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "OFFICE_EXEC_UNAVAILABLE"
        record = client.get(
            f"{API}/sessions/{sid}/office/{aid}/assistant/execution",
            params={"message_id": message_id, "call_id": call_id},
            headers=OK,
        )
        assert record.status_code == 404


def _make_legacy(sid, message_id: str) -> None:

    async def edit(s):
        row = (await s.scalars(select(MessageRow).where(MessageRow.session_id == sid))).all()
        for message in row:
            if str(message.id) != message_id:
                continue
            parts = []
            for part in message.parts:
                if part["type"] == "tool-office_propose":
                    old = [{"op": "set_values", "range": "月度销售!H2", "values": [["合计"]]}]
                    part = {**part, "output": {**part["output"], "changes": old}}
                    part["input"] = {**part["input"], "changes": old}
                parts.append(part)
            message.parts = parts
        await s.flush()

    run_db(edit)


@pytest.mark.integration
def test_old_format_proposals_are_refused_with_a_reason_not_run(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload(client, sid)
        message_id, call_id = propose(
            client,
            sid,
            aid,
            [
                {
                    "command": "range.setValues",
                    "params": {"range": "月度销售!H2", "values": [["合计"]]},
                }
            ],
        )
        _make_legacy(sid, message_id)
        spy = FakeExecutor(CraftRun(ok=True, file=b"x"))
        client.app.state.craft_executor = spy
        for what in ("dry-run", "execute"):
            out = execute(client, sid, aid, message_id, call_id, what)
            assert out.status_code == 200, out.text
            assert out.json()["status"] == "invalid" and out.json()["message"] == LEGACY
        assert spy.jobs == []
        detail = client.get(f"{API}/sessions/{sid}/artifacts/{aid}", headers=OK).json()
        assert detail["latest_version"] == 1


def _convert(client, name: str, data: bytes, source: str):
    return client.post(
        f"{API}/files/convert",
        files={"file": (name, data, "application/octet-stream")},
        data={"from": source},
        headers=OK,
    )


@pytest.mark.integration
@needs_cli
def test_convert_turns_csv_and_old_formats_into_xlsx_with_the_official_cli(mcp):
    with build_app(Script(("text", "")), mcp) as client:
        client.app.state.craft_executor = CraftExecutor(Settings(craft_exec_cli_dir=str(CLI_DIR)))
        csv = "名称,金额\n华东,565503.71\n".encode()
        response = _convert(client, "a.csv", csv, "csv")
        assert response.status_code == 200, response.text
        book = od.read_xlsx(response.content)
        assert len(book.sheets) == 1
        notes = json.loads(urllib.parse.unquote(response.headers["x-shuzi-convert-notes"]))
        assert notes == []

        assert _convert(client, "a.exe", b"x", "exe").status_code == 422
        anonymous = client.post(
            f"{API}/files/convert", files={"file": ("a.csv", csv)}, data={"from": "csv"}
        )
        assert anonymous.status_code == 401


@pytest.mark.integration
def test_convert_without_an_executor_is_503(mcp):
    with build_app(Script(("text", "")), mcp) as client:

        class Missing:
            mode = None

            async def convert(self, *_):
                from shuzi_assistant.office_craft import ExecUnavailableError

                raise ExecUnavailableError("x")

        client.app.state.craft_executor = Missing()
        response = _convert(client, "a.csv", b"a,b\n1,2\n", "csv")
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "OFFICE_EXEC_UNAVAILABLE"


KEY = ("t1", "u1", uuid.uuid4(), uuid.uuid4())


def test_bridge_without_a_tab_is_no_page():
    assert asyncio.run(OfficeBridge().send(KEY, "select", {"range": "A!A1"})) == {
        "status": "no_page"
    }


def test_bridge_claim_then_result_and_only_the_target_tab_can_claim():
    async def scenario() -> dict[str, Any]:
        bridge = OfficeBridge()
        await bridge.poll(KEY, "tab-aaaa", wait=0)
        sending = asyncio.create_task(bridge.send(KEY, "select", {"range": "A!A1"}))
        commands = await bridge.poll(KEY, "tab-aaaa", wait=2)
        assert [c.action for c in commands] == ["select"]
        cid = commands[0].id
        assert not bridge.claim(KEY, cid, "tab-bbbb")
        assert bridge.claim(KEY, cid, "tab-aaaa")
        assert not bridge.claim(KEY, cid, "tab-aaaa")
        assert bridge.result(KEY, cid, "tab-aaaa", False, "选不中")
        return await sending

    out = asyncio.run(scenario())
    assert out["status"] == "failed" and out["message"] == "选不中" and out["claimed"]


def test_bridge_success_carries_what_the_page_reported():

    async def scenario() -> dict[str, Any]:
        bridge = OfficeBridge()
        await bridge.poll(KEY, "tab-aaaa", wait=0)
        sending = asyncio.create_task(bridge.send(KEY, "select", {"slide": "s1", "page": 1}))
        cid = (await bridge.poll(KEY, "tab-aaaa", wait=2))[0].id
        assert bridge.claim(KEY, cid, "tab-aaaa")
        assert bridge.result(KEY, cid, "tab-aaaa", True, "翻到了第 1 页（共 3 页）")
        return await sending

    out = asyncio.run(scenario())
    assert out["status"] == "done" and out["detail"] == "翻到了第 1 页（共 3 页）"


def test_bridge_times_out_when_the_tab_never_claims():
    async def scenario() -> dict[str, Any]:
        bridge = OfficeBridge()
        await bridge.poll(KEY, "tab-aaaa", wait=0)
        out = await bridge.send(KEY, "select", {"range": "A!A1"}, ttl=0.2)
        commands = await bridge.poll(KEY, "tab-aaaa", wait=0)
        assert commands == []
        return out

    out = asyncio.run(scenario())
    assert out["status"] == "timeout" and not out["claimed"]


def test_check_view_validates_positions_and_refuses_file_changes():
    book = od.read_xlsx(fixture("sales.xlsx"))
    assert office_ops.check_view("xlsx", book, "select", range_="月度销售!b3:c5") == {
        "range": "月度销售!B3:C5"
    }
    with pytest.raises(office_ops.OfficeProposalError, match="office_propose"):
        office_ops.check_view("xlsx", book, "hide_rows", range_="月度销售!A3")
    deck = od.read_pptx(fixture("review.pptx"))
    assert office_ops.check_view("pptx", deck, "scroll_to", slide="s1") == {
        "slide": "s1",
        "page": 1,
    }


def test_check_view_gives_collabora_the_page_and_a_searchable_prefix():

    deck = od.read_pptx(fixture("review.pptx"))
    for s in deck.slides:
        target = office_ops.check_view("pptx", deck, "select", slide=s.id)
        assert target["page"] == s.page
    doc = od.read_docx(fixture("report.docx"))
    texts = [p.text for p in doc.paragraphs]
    for n, text in enumerate(texts, start=1):
        target = office_ops.check_view("docx", doc, "select", paragraph=n)
        if not text.strip():
            assert "text" not in target
            continue
        probe = target["text"]
        assert text.lstrip().startswith(probe) and 0 < len(probe) <= 40
        assert "\t" not in probe

        assert target["occurrence"] == sum(t.count(probe) for t in texts[: n - 1])
    assert office_ops._search_prefix("a\tb") == "a"
    assert office_ops._search_prefix("x" * 50) == "x" * 40


@pytest.mark.integration
def test_office_view_without_an_open_page_says_it_did_nothing(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        aid = upload(client, sid)
        run_turn(
            client,
            sid,
            (
                "tool",
                "office_view",
                {"artifact_id": aid, "action": "select", "range": "月度销售!B3"},
            ),
        )
        _, part = parts_of(sid, "office_view")[-1]
        assert part["output"]["status"] == "no_page" and part["output"]["done"] is False
        assert "没做" in part["output"]["message"]

        poll = client.post(
            f"{API}/sessions/{sid}/office/{aid}/bridge/poll?wait=0",
            json={"tab_id": "tab-aaaa"},
            headers=OK,
        )
        assert poll.status_code == 200 and poll.json()["latest_version"] == 1
        assert (
            client.post(
                f"{API}/sessions/{sid}/office/{aid}/bridge/commands/nope/claim",
                json={"tab_id": "tab-aaaa"},
                headers=OK,
            ).status_code
            == 409
        )


def test_prompt_section_teaches_office_view_and_new_ops():
    text = office_section([("a1", "表", "xlsx", 1)], can_read=True, can_propose=True)
    for phrase in (
        "office_view",
        "no_page",
        "office_commands",
        "load_skill",
        "gridcraft",
        "官方命令",
    ):
        assert phrase in text, phrase
