from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from pathlib import Path

import pytest
import yaml

from shuzi_assistant import craft_catalog as cc
from shuzi_assistant import office_doc as od
from shuzi_assistant import office_errors
from shuzi_assistant import office_read as reader
from shuzi_assistant.config import Settings
from shuzi_assistant.office_craft import RUNNER, CraftExecutor
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post
from tests.test_office_ai import API, OK, fixture, parts_of, run_turn, upload

ROOT = Path(__file__).resolve().parents[1]
CLI_DIR = ROOT / ".cache" / "craft"


def _retarget(target: str) -> Path:

    data = Path(tempfile.mkdtemp(prefix="craft-check-"))
    shutil.copytree(ROOT / "craft", data, dirs_exist_ok=True)
    manifest = yaml.safe_load((data / "versions.yml").read_text())
    for pair in target.split(","):
        app, _, version = pair.strip().partition("@")
        manifest["apps"][app]["current"] = version
    (data / "versions.yml").write_text(yaml.safe_dump(manifest, allow_unicode=True))
    return data


if os.environ.get("CRAFT_CHECK_TARGET"):
    cc.DATA = _retarget(os.environ["CRAFT_CHECK_TARGET"])
    cc.catalog.cache_clear()
    cc.skills.cache_clear()
FORMATS = {"gridcraft": "xlsx", "wordcraft": "docx", "deckcraft": "pptx"}
HAVE_CLI = all(
    (CLI_DIR / f"{app.name}-{app.version}" / "bin" / f"{app.name}-cli").is_file()
    for app in cc.catalog().values()
)
needs_cli = pytest.mark.skipif(
    not HAVE_CLI, reason="没有 Craft 命令行：python scripts/sync_craft_cli.py"
)

NEVER = (
    "file.*",
    "app.*",
    "window.*",
    "macro.*",
    "automate.*",
    "python.*",
    "tools.*",
    "mailings.*",
    "proof.*",
    "show.*",
    "media.*",
    "readAloud.*",
    "control.*",
    "developer.*",
)


def test_every_app_has_a_current_version_with_commands():
    for fmt, app in cc.catalog().items():
        assert cc.APPS[fmt] == app.name
        assert len(app.commands) > 300 and len(app.usable()) > 100, app.name


def test_policy_names_real_commands_and_lets_nothing_dangerous_through():

    for app in cc.catalog().values():
        for pattern in (*app.allow, *app.deny):
            if "*" not in pattern:
                assert pattern in app.commands, f"{app.name} 的名单写了不存在的命令 {pattern}"
            else:
                assert any(
                    re.fullmatch(pattern.replace(".", r"\.").replace("*", ".*"), c)
                    for c in app.commands
                ), f"{app.name} 的 {pattern} 一条命令都对不上"
        leaked = [c.id for c in app.usable() if cc.allowed(NEVER, (), c.id)]
        assert not leaked, f"{app.name} 放进来了：{leaked}"
        for c in app.usable():
            assert not re.search(r"\{\s*\"?path\"?\s*\}", c.params), (app.name, c.id, c.params)


def test_skills_are_valid_and_their_examples_only_use_allowed_commands():
    skills = {s.name: s for s in cc.skills()}
    assert set(skills) == set(FORMATS)
    for name, skill in skills.items():
        blocks = re.findall(r"```json\n(.*?)```", skill.body, re.S)
        assert blocks, name
        for block in blocks:
            changes, _ = cc.validate(FORMATS[name], json.loads(block))
            assert changes

        app = cc.catalog()[FORMATS[name]]
        named = set(re.findall(r"`([a-z][A-Za-z]+\.[a-zA-Z.]+)`", skill.body))
        named = {n for n in named if not n.endswith(".*") and "/" not in n}
        assert named and named <= set(app.commands), named - set(app.commands)


def test_craft_commands_and_skill_groups_are_normalized():

    done = subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "craft_commands.py"), "--check"],
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stdout + done.stderr


def test_commands_lists_groups_or_search_hits_within_the_limit():
    out = cc.commands("xlsx")
    assert "groups" in out and "file" not in out["groups"] and out["groups"]["range"] >= 2
    hits = cc.commands("xlsx", "sort")
    assert any(line.startswith("data.sort ") for line in hits["commands"])
    for fmt in ("xlsx", "docx", "pptx"):
        for search in ("a", "e", "text"):
            assert (
                len(json.dumps(cc.commands(fmt, search), ensure_ascii=False)) <= cc.COMMANDS_LIMIT
            )

    assert any(line.startswith("format.bold ") for line in cc.commands("docx", "加粗")["commands"])
    with pytest.raises(cc.CraftProposalError):
        cc.commands("md")


def test_validate_refuses_what_it_cannot_trust_and_tolerates_json_strings():
    ok, notes = cc.validate(
        "xlsx",
        '[{"command": "range.setValues", "params": "{\\"range\\": \\"A1\\", \\"values\\": [[1]]}"}]',
    )
    assert ok == [{"command": "range.setValues", "params": {"range": "A1", "values": [[1]]}}]
    assert notes
    for changes, said in (
        ([{"op": "set_values"}], "office_commands"),
        ([{"command": "cell.setValue", "params": {}}], "没有命令"),
        ([{"command": "file.saveAs", "params": {"path": "x"}}], "不在允许"),
        ([{"command": "macro.run", "params": {}}], "不在允许"),
        ([{"command": "home.bold", "params": {"range": "A1", "bold": True}}], "参数里没有 bold"),
        ([{"command": "home.bold", "params": [1]}], "要是对象"),
        ([{"command": "home.bold", "params": {}, "extra": 1}], "多了 extra"),
        ([{"command": "home.bold"}] * 31, "最多 30"),
        ([], "1–30"),
    ):
        with pytest.raises(cc.CraftProposalError) as caught:
            cc.validate("xlsx", changes)
        assert said in str(caught.value), (changes, str(caught.value))

    with pytest.raises(cc.CraftProposalError, match="不能用 path"):
        cc.validate(
            "pptx", [{"command": "animation.add", "params": {"effect": "fly", "path": "<a/>"}}]
        )


def test_check_proposal_applies_the_query_rules_to_set_values():
    runs = {"q1": {"query": {"measures": ["v.amount"]}}}
    write = {
        "command": "range.setValues",
        "params": {"range": "A1:A2", "values": [[123456.78], [99999.5]]},
    }
    with pytest.raises(cc.CraftProposalError, match="不在本会话的查询结果里：99999.5"):
        cc.check_proposal(
            "xlsx",
            [{**write, "source": {"query_id": "q1", "columns": ["v.amount"]}}],
            runs,
            {"123456.78"},
        )
    out = cc.check_proposal("xlsx", [write], runs, {"123456.78"})
    assert out["no_source"]["ranges"] == ["A1:A2"] and out["app"] == "gridcraft"
    with pytest.raises(cc.CraftProposalError, match="只有 range.setValues 能带 source"):
        cc.check_proposal(
            "xlsx",
            [
                {
                    "command": "home.bold",
                    "params": {},
                    "source": {"query_id": "q1", "columns": ["x"]},
                }
            ],
            runs,
            None,
        )


def test_a_formula_fill_is_preceded_by_selecting_the_same_range():

    fill = {"command": "range.fill", "params": {"range": "C3:C362", "input": "=(B3-B2)/B2"}}
    out = cc.check_proposal("xlsx", [fill], {}, None)
    assert out["changes"] == [
        {"command": "selection.set", "params": {"range": "C3:C362"}},
        fill,
    ]
    assert any("selection.set" in n and "C3:C362" in n for n in out["notes"])
    picked = {"command": "selection.set", "params": {"range": "$C$3:$C$362"}}
    assert cc.check_proposal("xlsx", [picked, fill], {}, None)["changes"] == [picked, fill]
    sheeted = {
        "command": "range.fill",
        "params": {"range": "月度销售!C3:C9", "input": "=B3*2"},
    }
    assert cc.check_proposal("xlsx", [sheeted], {}, None)["changes"][0] == {
        "command": "selection.set",
        "params": {"range": "月度销售!C3:C9"},
    }
    text = {"command": "range.fill", "params": {"range": "C3:C9", "input": "待定"}}
    assert cc.check_proposal("xlsx", [text], {}, None)["changes"] == [text]

    bad = {"command": "range.setValues", "params": {"range": "A1", "values": "x"}}
    with pytest.raises(cc.CraftProposalError, match="第 2 条"):
        cc.check_proposal("xlsx", [fill, bad], {}, None)
    assert cc.app_of("xlsx").allowed("selection.set")


def _settings(**extra) -> Settings:
    return Settings(craft_exec_cli_dir=str(CLI_DIR), **extra)


def _values(data: bytes, where: str) -> list:
    return reader.read_part(od.read_xlsx(data), where, None, 0)["values"]


@needs_cli
def test_subprocess_executor_runs_the_official_cli_on_all_three():
    executor = CraftExecutor(_settings())
    assert executor.mode == "subprocess"
    run = asyncio.run(
        executor.run(
            "xlsx",
            fixture("sales.xlsx"),
            [
                {"command": "sheet.activate", "params": {"sheet": "月度销售"}},
                {
                    "command": "range.setValues",
                    "params": {"range": "H2:H3", "values": [["合计"], ["=SUM(B3:E3)"]]},
                },
                {"command": "edit.autoFill", "params": {"source": "H3", "target": "H3:H5"}},
            ],
        )
    )
    assert run.ok, run.error
    assert _values(run.file, "月度销售!H2:H2") == [["合计"]]
    cells = od.read_xlsx(run.file).sheet("月度销售").cells
    assert cells[(4, 7)].formula.lstrip("=") == "SUM(B5:E5)"
    doc = asyncio.run(
        executor.run(
            "docx",
            fixture("report.docx"),
            [{"command": "edit.replaceAll", "params": {"text": "12.4%", "with": "13.1%"}}],
        )
    )
    assert doc.ok and "13.1%" in json.dumps(
        [p.text for p in od.read_docx(doc.file).paragraphs], ensure_ascii=False
    )
    deck = asyncio.run(
        executor.run(
            "pptx",
            fixture("review.pptx"),
            [
                {"command": "slide.go", "params": {"index": 0}},
                {"command": "text.set", "params": {"id": 67, "text": "回顾（修订）"}},
            ],
        )
    )
    assert deck.ok, deck.error
    first = reader.read_part(od.read_pptx(deck.file), None, None, 0)["slides"][0]["elements"]
    assert any(e.get("text") == "回顾（修订）" for e in first)


_CJK = re.compile(r"[\u4e00-\u9fff]")

_SAMPLE = {
    "gridcraft": ["run", "--out"],
    "wordcraft": ["run", "--template", "report", "--save"],
    "deckcraft": ["run", "--sample", "--save"],
}


def _strings(value: object) -> list[str]:
    if isinstance(value, str):
        return [s for s in value.split("\n") if _CJK.search(s)]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


@needs_cli
@pytest.mark.parametrize("name", list(FORMATS))
def test_skill_examples_run_through_the_executor(name, tmp_path):

    app = cc.catalog()[FORMATS[name]]
    cli = CLI_DIR / f"{name}-{app.version}" / "bin" / f"{name}-cli"
    sample = tmp_path / f"sample.{FORMATS[name]}"
    subprocess.run([cli, *_SAMPLE[name], sample], check=True, capture_output=True)
    skill = next(s for s in cc.skills() if s.name == name)
    for block in re.findall(r"```json\n(.*?)```", skill.body, re.S):
        changes = json.loads(block)
        run = asyncio.run(
            CraftExecutor(_settings()).run(FORMATS[name], sample.read_bytes(), changes)
        )
        assert run.ok, f"{name} {app.version}：{run.message(changes)}"
        with zipfile.ZipFile(io.BytesIO(run.file)) as z:
            xml = "".join(
                z.read(n).decode(errors="replace") for n in z.namelist() if n.endswith(".xml")
            )
        missing = [s for s in _strings([c.get("params") for c in changes]) if s not in xml]
        assert not missing, f"{name} {app.version}：存出来的文件里没有 {missing}"


@needs_cli
def test_a_formula_fill_lands_relative_to_the_first_cell_of_its_range():

    fill = {"command": "range.fill", "params": {"range": "H3:H5", "input": "=(B3-B2)/B2"}}
    changes = cc.check_proposal("xlsx", [fill], {}, None)["changes"]
    run = asyncio.run(CraftExecutor(_settings()).run("xlsx", fixture("sales.xlsx"), changes))
    assert run.ok, run.error
    cells = od.read_xlsx(run.file).sheet("月度销售").cells
    assert cells[(2, 7)].formula == "=(B3-B2)/B2"
    assert cells[(3, 7)].formula == "=(B4-B3)/B3"
    assert cells[(4, 7)].formula == "=(B5-B4)/B4"


@needs_cli
def test_new_formula_errors_are_reported_and_old_ones_are_not():
    executor = CraftExecutor(_settings())
    base = fixture("sales.xlsx")
    assert office_errors.new_formula_errors(base, base) == []
    run = asyncio.run(
        executor.run(
            "xlsx",
            base,
            [
                {"command": "selection.set", "params": {"range": "H3:H5"}},
                {"command": "range.fill", "params": {"range": "H3:H5", "input": "=B3/0"}},
            ],
        )
    )
    assert run.ok, run.error
    [said] = office_errors.new_formula_errors(base, run.file)
    assert said == "公式算出了错误值：月度销售!H3:H5 里有 3 个 #DIV/0!（如 H3 = =B3/0）"

    again = asyncio.run(
        executor.run(
            "xlsx",
            run.file,
            [{"command": "range.setValues", "params": {"range": "A20", "values": [["备注"]]}}],
        )
    )
    assert again.ok, again.error
    assert office_errors.new_formula_errors(run.file, again.file) == []


@needs_cli
def test_a_failing_command_says_which_one_and_saves_nothing():
    run = asyncio.run(
        CraftExecutor(_settings()).run(
            "xlsx",
            fixture("sales.xlsx"),
            [
                {"command": "home.bold", "params": {"range": "A1"}},
                {
                    "command": "insert.table",
                    "params": {"range": "A1:B3", "name": "T1"},
                },
            ],
        )
    )
    assert not run.ok and run.file is None and run.step == 1
    assert run.message([{"command": "home.bold"}, {"command": "insert.table"}]).startswith(
        "第 2 条（insert.table）"
    )


@needs_cli
def test_socket_executor_talks_to_the_serve_mode(tmp_path):
    sock = tmp_path / "craft.sock"
    server = subprocess.Popen(
        [
            sys.executable,
            "-I",
            str(RUNNER),
            "serve",
            "--socket",
            str(sock),
            "--cli-dir",
            str(CLI_DIR),
        ],
        stdout=subprocess.PIPE,
        env={},
    )
    try:
        for _ in range(100):
            if sock.exists():
                break
            time.sleep(0.05)
        executor = CraftExecutor(_settings(craft_exec_socket=str(sock)))
        assert executor.mode == "socket"
        run = asyncio.run(
            executor.run(
                "xlsx",
                fixture("sales.xlsx"),
                [
                    {
                        "command": "range.setValues",
                        "params": {"range": "区域占比!D1", "values": [[7]]},
                    }
                ],
            )
        )
        assert run.ok and _values(run.file, "区域占比!D1:D1") == [[7]]
    finally:
        server.terminate()
        server.wait(5)


def test_runner_rejects_unknown_apps_and_missing_versions(tmp_path):
    job = {"app": "excel", "version": "1", "file": "", "commands": []}
    done = subprocess.run(
        [sys.executable, "-I", str(RUNNER), "run", "--cli-dir", str(tmp_path)],
        input=json.dumps(job).encode(),
        capture_output=True,
        env={},
    )
    assert "fatal" in json.loads(done.stdout)
    job = {
        "app": "gridcraft",
        "version": "9.9.9",
        "file": base64.b64encode(b"x").decode(),
        "commands": [],
    }
    done = subprocess.run(
        [sys.executable, "-I", str(RUNNER), "run", "--cli-dir", str(tmp_path)],
        input=json.dumps(job).encode(),
        capture_output=True,
        env={},
    )
    assert "没有 gridcraft 9.9.9" in json.loads(done.stdout)["fatal"]


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def _propose(client, sid, aid, changes, base=1):
    args = {"summary": "加一列合计", "artifact_id": aid, "base_version": base, "changes": changes}
    run_turn(client, sid, ("tool", "office_propose", args))
    message_id, part = parts_of(sid, "office_propose")[-1]
    assert part["state"] == "output-available", part
    return str(message_id), part["toolCallId"]


def _call(client, sid, aid, what, message_id, call_id):
    return client.post(
        f"{API}/sessions/{sid}/office/{aid}/assistant/{what}",
        json={"message_id": message_id, "call_id": call_id, "locale": "zh-CN"},
        headers=OK,
    )


CHANGES = [
    {
        "command": "range.setValues",
        "params": {"range": "月度销售!H2:H3", "values": [["合计"], ["=SUM(B3:E3)"]]},
    }
]


@pytest.mark.integration
@needs_cli
def test_dry_run_stores_nothing_and_execute_saves_one_version(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:
        client.app.state.craft_executor = CraftExecutor(_settings())
        aid = upload(client, sid)
        message_id, call_id = _propose(client, sid, aid, CHANGES)
        dry = _call(client, sid, aid, "dry-run", message_id, call_id)
        assert dry.status_code == 200, dry.text
        assert dry.json()["status"] == "ready" and dry.json()["latest_version"] == 1
        assert '"cells":2' in dry.json()["output"][0]
        detail = client.get(f"{API}/sessions/{sid}/artifacts/{aid}", headers=OK).json()
        assert detail["latest_version"] == 1
        out = _call(client, sid, aid, "execute", message_id, call_id).json()
        assert out["status"] == "applied" and out["version"] == 2, out
        saved = client.get(f"{API}/files/{aid}/versions/2/file", headers=OK).content
        assert _values(saved, "月度销售!H2:H2") == [["合计"]]
        latest = client.get(f"{API}/sessions/{sid}/artifacts/{aid}", headers=OK).json()["versions"][
            -1
        ]
        assert latest["source"] == "assistant" and latest["message_id"] == message_id

        assert _call(client, sid, aid, "execute", message_id, call_id).json() == out
        assert (
            _call(client, sid, aid, "dry-run", message_id, call_id).json()["status"] == "conflict"
        )

        bad = [{"command": "sheet.activate", "params": {"sheet": "不存在的表"}}]
        message2, call2 = _propose(client, sid, aid, bad, base=2)
        out = _call(client, sid, aid, "dry-run", message2, call2).json()
        assert out["status"] == "invalid" and out["message"].startswith(
            "第 1 条（sheet.activate）"
        ), out


@pytest.mark.integration
@needs_cli
def test_new_formula_errors_show_up_in_the_dry_run_and_the_receipt(mcp):

    sid = new_session()
    changes = [{"command": "range.fill", "params": {"range": "H3:H5", "input": "=B3/0"}}]
    with build_app(Script(("text", "")), mcp) as client:
        client.app.state.craft_executor = CraftExecutor(_settings())
        aid = upload(client, sid)
        message_id, call_id = _propose(client, sid, aid, changes)
        dry = _call(client, sid, aid, "dry-run", message_id, call_id).json()
        assert dry["status"] == "ready", dry
        said = "公式算出了错误值：月度销售!H3:H5 里有 3 个 #DIV/0!（如 H3 = =B3/0）"
        assert dry["problems"][0] == said, dry
        out = _call(client, sid, aid, "execute", message_id, call_id).json()
        assert out["status"] == "applied" and out["problems"][0] == said, out


@pytest.mark.integration
def test_command_proposals_without_an_executor_are_503(mcp):
    sid = new_session()
    with build_app(Script(("text", "")), mcp) as client:

        class Missing:
            mode = None

        client.app.state.craft_executor = Missing()
        aid = upload(client, sid)
        message_id, call_id = _propose(client, sid, aid, CHANGES)
        for what in ("dry-run", "execute"):
            response = _call(client, sid, aid, what, message_id, call_id)
            assert response.status_code == 503, response.text
            assert response.json()["error"]["code"] == "OFFICE_EXEC_UNAVAILABLE"


@pytest.mark.integration
def test_builtin_craft_skills_are_offered_only_with_office_files(mcp):

    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session()
        plain = Script(("text", "好"))
        client.app.state.model_factory = lambda *_: plain.model()
        assert post(client, submit(sid, "你好")[0]).status_code == 200
        assert "gridcraft" not in (plain.instructions[-1] or "")
        upload(client, sid)
        skill = Script(("tool", "load_skill", {"name": "gridcraft"}), ("text", "好"))
        client.app.state.model_factory = lambda *_: skill.model()
        assert post(client, submit(sid, "改表")[0]).status_code == 200
        assert "- gridcraft：" in (skill.instructions[-1] or "")
        _, part = parts_of(sid, "load_skill")[-1]
        assert "range.setValues" in json.dumps(part["output"], ensure_ascii=False)


def test_sourced_writes_keep_dimension_text_and_source_in_params_is_moved():

    runs = {"q1": {"query": {"measures": ["v.amount"], "dimensions": ["v.code"]}}}
    out = cc.check_proposal(
        "xlsx",
        [
            {
                "command": "range.setValues",
                "params": {
                    "range": "A1:B3",
                    "values": [["编码", "金额"], ["00123", "2108129.980000"], ["0450", "12"]],
                    "source": {"query_id": "q1", "columns": ["v.code", "v.amount"], "header": True},
                },
            }
        ],
        runs,
        {"2108129.980000", "12"},
    )
    change = out["changes"][0]
    assert change["source"]["query_id"] == "q1" and "source" not in change["params"]
    assert change["params"]["parse"] is False
    assert change["params"]["values"] == [["编码", "金额"], ["00123", 2108129.98], ["0450", 12]]
    assert any("source 写在了 params 里" in n for n in out["notes"])

    plain = cc.check_proposal(
        "xlsx",
        [{"command": "range.setValues", "params": {"range": "A1", "values": [["1"]]}}],
        {},
        None,
    )
    assert plain["changes"][0]["params"] == {"range": "A1", "values": [["1"]]}


def test_sources_are_recorded_in_the_file_like_the_frontend_does():

    from shuzi_assistant import office_sources as osrc

    base = fixture("sales.xlsx")
    names = [s.name for s in od.read_xlsx(base).sheets]
    request = {"model_id": "m", "view": "v", "query": {"measures": ["v.amount"]}}
    changes = [
        {"command": "sheet.activate", "params": {"sheet": names[-1]}},
        {
            "command": "range.setValues",
            "params": {"range": "H2", "values": [["区域", "金额"], ["华东", 1.5]]},
            "source": {"query_id": "q1", "columns": ["v.region", "v.amount"], "header": True},
        },
    ]
    added = osrc.from_changes(changes, {"q1": request}, base)
    assert [(s["sheet"], s["range"], s["request"]) for s in added] == [
        (names[-1], "H2:I3", request)
    ]
    once = osrc.write(base, added)
    again = osrc.write(once, added)
    assert [s["range"] for s in osrc.read(again)] == ["H2:I3"]
    assert od.read_xlsx(again).sources[0]["query_id"] == "q1"
    overview = reader.read_part(od.read_xlsx(again), None, None, 0)
    entry = next(s for s in overview["sheets"] if s["name"] == names[-1])
    assert entry["sources"][0]["model_id"] == "m" and entry["sources"][0]["range"] == "H2:I3"
    with zipfile.ZipFile(io.BytesIO(again)) as z:
        assert "docProps/custom.xml" in z.namelist()
        assert "custom-properties" in z.read("_rels/.rels").decode()


def test_sources_do_not_decompress_oversized_parts(monkeypatch):

    from shuzi_assistant import office_sources as osrc

    def pad(data: bytes, name: str) -> bytes:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            parts = {i.filename: z.read(i) for i in z.infolist()}
        parts[name] += b" " * 20_000
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            for n, body in parts.items():
                z.writestr(n, body)
        return out.getvalue()

    base = fixture("sales.xlsx")
    sheet = od.read_xlsx(base).sheets[0].name
    source = {"query_id": "q1", "columns": [], "header": False}
    changes = [
        {"command": "range.setValues", "params": {"range": "H2", "values": [[1]]}, "source": source}
    ]
    recorded = osrc.write(base, osrc.from_changes(changes, {}, base))
    assert osrc.read(pad(recorded, "docProps/custom.xml"))[0]["sheet"] == sheet

    monkeypatch.setattr(od, "PART_LIMIT", 10_000)
    monkeypatch.setattr(osrc, "PART_LIMIT", 10_000)
    assert osrc.read(pad(recorded, "docProps/custom.xml")) == []
    big_book = pad(base, "xl/workbook.xml")
    assert osrc.from_changes(changes, {}, big_book) == []
    added = [{"sheet": sheet, "range": "H2:H2", "query_id": "q1", "at": "t"}]
    assert osrc.write(big_book, added) is big_book


@needs_cli
def test_recorded_sources_survive_the_next_official_command():

    from shuzi_assistant import office_sources as osrc

    base = fixture("sales.xlsx")
    sheet = od.read_xlsx(base).sheets[0].name
    src = [
        {
            "sheet": sheet,
            "range": "A1:B2",
            "query_id": "q1",
            "columns": [],
            "header": True,
            "request": {"model_id": "m"},
            "at": "2026-11-21T00:00:00+00:00",
        }
    ]
    run = asyncio.run(
        CraftExecutor(_settings()).run(
            "xlsx",
            osrc.write(base, src),
            [{"command": "home.bold", "params": {"range": "A1:B1", "on": True}}],
        )
    )
    assert run.ok, run.error
    assert osrc.read(run.file) == src


@pytest.fixture
def mcp_query(clean_database):
    from tests.test_chat import RESULT

    with serve(
        make_app([], call_results={"cube_query": {"content": [], "structuredContent": RESULT}})
    ) as url:
        yield url


@pytest.mark.integration
@needs_cli
def test_execute_records_the_source_of_queried_values(mcp_query):

    from shuzi_assistant import office_sources as osrc

    sid = new_session()
    with build_app(Script(("text", "")), mcp_query) as client:
        client.app.state.craft_executor = CraftExecutor(_settings())
        aid = upload(client, sid)
        query = {"measures": ["v.amount"], "dimensions": ["v.region"]}
        run_turn(client, sid, ("tool", "cube_query", {"model_id": "valuation", "query": query}))
        output = parts_of(sid, "cube_query")[-1][1]["output"]
        query_id = output.get("query_id") or output.get("queryId")
        write = {
            "command": "range.setValues",
            "params": {
                "range": "月度销售!H2:I3",
                "values": [["区域", "金额"], ["华北", "88.5"]],
            },
            "source": {"query_id": query_id, "columns": ["v.region", "v.amount"], "header": True},
        }
        message_id, call_id = _propose(client, sid, aid, [write])
        out = _call(client, sid, aid, "execute", message_id, call_id).json()
        assert out["status"] == "applied" and out["refreshable"] == ["月度销售!H2:I3"], out
        saved = client.get(f"{API}/files/{aid}/versions/2/file", headers=OK).content
        [src] = osrc.read(saved)
        assert src["range"] == "H2:I3" and src["request"]["model_id"] == "valuation"
        assert _values(saved, "月度销售!I3:I3") == [[88.5]]


def test_prompt_section_says_where_the_numbers_came_from():

    from shuzi_assistant.prompt import office_section

    text = office_section([("a1", "表", "xlsx", 1)], can_read=True, can_propose=True)
    for phrase in ("sources", 'code_get(kind="model"', "不在 params 里", "head 只是前几行"):
        assert phrase in text, phrase


def test_sourced_rows_must_each_match_one_row_of_the_query():

    text = json.dumps(
        {
            "columns": ["v.region", "v.month.month", "v.rate"],
            "rows": [
                ["华南", "2026-09-01T00:00:00.000", "0.4264"],
                ["西南", "2026-09-01T00:00:00.000", "0.4100"],
            ],
        }
    )
    runs = {
        "q1": {
            "query": {
                "measures": ["v.rate"],
                "dimensions": ["v.region"],
                "timeDimensions": [{"dimension": "v.month", "granularity": "month"}],
            }
        }
    }
    cells = {"0.4264", "0.4100"}

    def propose(values):
        return cc.check_proposal(
            "xlsx",
            [
                {
                    "command": "range.setValues",
                    "params": {"range": "A1", "values": values},
                    "source": {
                        "query_id": "q1",
                        "columns": ["v.region", "v.month.month", "v.rate"],
                        "header": True,
                    },
                }
            ],
            runs,
            cells,
            {"q1": text},
        )

    propose(
        [["区域", "月", "毛利率"], ["西南", "2026年9月", "0.41"], ["华南", "2026-09", "=0.4264"]]
    )
    with pytest.raises(cc.CraftProposalError, match="第 2 行（西南、2026-09、0.4264）.*对不上"):
        propose([["区域", "月", "毛利率"], ["西南", "2026-09", "0.4264"]])
    with pytest.raises(cc.CraftProposalError, match="有 2 列"):
        propose([["区域", "月", "毛利率"], ["西南", "0.41"]])


CELL_CASES = json.loads((ROOT / "tests" / "sheet-values.cases.json").read_text())["cases"]


@pytest.mark.parametrize("case", CELL_CASES, ids=lambda c: f"{c['column']}={c['value']}")
def test_cell_of_matches_the_frontend_refresh(case):

    assert cc.cell_of(case["column"], case["value"]) == case["out"]
