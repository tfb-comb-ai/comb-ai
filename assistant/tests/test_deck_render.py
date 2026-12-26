from __future__ import annotations

import asyncio
import base64
import importlib.util
import io
import json
import struct
import zipfile
import zlib
from pathlib import Path

from shuzi_assistant import craft_catalog
from shuzi_assistant import deck_layout as dl
from shuzi_assistant.config import Settings
from shuzi_assistant.deck_spec import DeckSpec
from shuzi_assistant.deck_tools import DeckRunner, page_texts
from tests.support.needs import requires
from tests.support.png import make_png
from tests.test_deck_builder import FIXTURE, every_kind, needs_node

DECKCRAFT = craft_catalog.app_of("pptx").version

ROOT = Path(__file__).resolve().parents[1]
CLI_DIR = ROOT / ".cache" / "craft"


def _load(name: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / "craft" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


deck_exec = _load("deck_exec")
craft_exec = _load("craft_exec")
needs_cli = requires(
    not (CLI_DIR / f"deckcraft-{DECKCRAFT}" / "bin" / "deckcraft-cli").is_file(),
    "没有 DeckCraft 命令行：make craft-cli",
)


def plan_of(raw: dict, images=None):
    deck = DeckSpec.model_validate(raw)
    plan = dl.layout(deck, images).plan(deck)
    return deck, plan


@needs_node
@needs_cli
def test_the_executor_builds_renders_and_checks_every_kind():
    from tests.test_deck_builder import IMAGE

    png = make_png(80, 60, lambda x, y: (200, 120 + y, 40 + x))
    images = {IMAGE: ("image/png;base64," + base64.b64encode(png).decode(), 80, 60)}
    deck, plan = plan_of(every_kind(), images)
    runner = DeckRunner(Settings())
    assert runner.mode == "subprocess"
    titles = [s.title for s in deck.slides]
    out = asyncio.run(runner.build(plan, titles, page_texts(plan)))
    assert out["ok"], out
    assert [f for f in out["findings"] if f["severity"] == "error"] == []
    assert out["render"]["status"] == "ok"
    thumbs = [base64.b64decode(t) for t in out["thumbnails"]]
    assert len(thumbs) == len(deck.slides) == 16
    for png in thumbs:
        assert png[:8] == b"\x89PNG\r\n\x1a\n"
        assert struct.unpack(">II", png[16:24]) == (960, 540)

    assert not [f for f in out["findings"] if f["code"] in ("blank_render", "edge_content")]
    data = base64.b64decode(out["file"])
    assert zipfile.ZipFile(io.BytesIO(data)).testzip() is None


@needs_node
def test_without_the_renderer_it_says_not_rendered(tmp_path):

    _, plan = plan_of(FIXTURE["spec"])
    out = deck_exec.run(
        {"mode": "deck", "plan": plan, "titles": [], "deckcraft": DECKCRAFT},
        tmp_path,
        node=DeckRunner(Settings()).node,
        deck_dir=ROOT / "craft" / "deck",
        timeout=60,
        memory_mb=2048,
        spawn=craft_exec._spawn,
    )
    assert out["ok"] and out["file"]
    assert out["render"] == {
        "status": "not_rendered",
        "reason": f"执行器里没有 DeckCraft {DECKCRAFT} 命令行",
    }
    assert out["thumbnails"] == []


def test_without_node_the_job_is_refused(tmp_path):
    out = deck_exec.run(
        {"mode": "deck", "plan": {"slides": []}},
        tmp_path,
        node=None,
        deck_dir=None,
        timeout=5,
        memory_mb=256,
        spawn=craft_exec._spawn,
    )
    assert "没有演示生成器" in out["fatal"]


def white(x, y):
    return (255, 255, 255)


def test_a_blank_slide_is_found():
    [f] = deck_exec.pixel_findings(make_png(240, 135, white), 3)
    assert (f["code"], f["severity"], f["slide"]) == ("blank_render", "error", 3)


def test_content_touching_the_edge_is_found_but_a_normal_slide_is_not():
    def centred(x, y):
        return (20, 40, 80) if 40 <= x < 200 and 30 <= y < 100 else (255, 255, 255)

    def clipped(x, y):
        return (20, 40, 80) if x >= 180 and 30 <= y < 100 else (255, 255, 255)

    assert deck_exec.pixel_findings(make_png(240, 135, centred), 1) == []
    [f] = deck_exec.pixel_findings(make_png(240, 135, clipped), 2)
    assert (f["code"], f["severity"], f["slide"]) == ("edge_content", "warning", 2)
    assert "右" in f["message"]

    def dark(x, y):
        return (255, 255, 255) if 60 <= x < 180 and 50 <= y < 80 else (15, 42, 74)

    assert deck_exec.pixel_findings(make_png(240, 135, dark), 1) == []


def _png_with_filters(width: int, height: int, pixels) -> bytes:

    bpp = 3
    rows = [bytes(c for x in range(width) for c in pixels(x, y)) for y in range(height)]
    out = bytearray()
    prev = bytes(width * bpp)
    for y, row in enumerate(rows):
        kind = y % 5
        line = bytearray()
        for i, v in enumerate(row):
            a = row[i - bpp] if i >= bpp else 0
            b = prev[i]
            c = prev[i - bpp] if i >= bpp else 0
            if kind == 0:
                pred = 0
            elif kind == 1:
                pred = a
            elif kind == 2:
                pred = b
            elif kind == 3:
                pred = (a + b) >> 1
            else:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pred = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
            line.append((v - pred) & 255)
        out += bytes([kind]) + line
        prev = row

    def chunk(kind: bytes, body: bytes) -> bytes:
        crc = struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)
        return struct.pack(">I", len(body)) + kind + body + crc

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(out)))
        + chunk(b"IEND", b"")
    )


def test_png_decoder_handles_every_row_filter():
    def pixels(x, y):
        return ((x * 7 + y) % 256, (y * 13) % 256, (x * y) % 256)

    width, height, rows = deck_exec.decode_png(_png_with_filters(17, 11, pixels))
    assert (width, height) == (17, 11)
    for y in range(height):
        assert rows[y] == bytes(c for x in range(width) for c in pixels(x, y)), y


def test_structure_check_finds_broken_packages():
    assert deck_exec.structure(b"not a zip", 1)[0]["code"] == "structure"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        z.writestr(
            "[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Override PartName="/ppt/missing.xml" ContentType="x"/></Types>',
        )
        z.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="x" Target="ppt/presentation.xml"/></Relationships>',
        )
        z.writestr(
            "ppt/presentation.xml",
            '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>',
        )
        z.writestr(
            "ppt/slides/slide1.xml",
            '<p:sld xmlns:p="x" xmlns:a="y"><a:p><a:pPr/><a:r><a:t>a</a:t></a:r><a:pPr/>'
            '<a:r><a:rPr sz="700"/><a:t>b</a:t></a:r></a:p></p:sld>',
        )
        z.writestr("ppt/broken.xml", "<a><b></a>")
    found = deck_exec.structure(buffer.getvalue(), 1)
    messages = " ".join(f["message"] for f in found)
    assert "ppt/broken.xml 不是格式正确的 XML" in messages
    assert "/ppt/missing.xml 不在包里" in messages
    assert "文件里有 0 页，应当是 1 页" in messages
    assert "多个段落属性" in messages
    assert any(f["code"] == "font_small" and f["severity"] == "warning" for f in found)


def test_the_craft_exec_runner_accepts_deck_jobs():

    import subprocess
    import sys

    job = json.dumps({"mode": "deck", "plan": {"slides": []}}).encode()
    proc = subprocess.run(
        [
            sys.executable,
            "-I",
            str(ROOT / "craft" / "craft_exec.py"),
            "run",
            "--cli-dir",
            str(CLI_DIR),
        ],
        input=job,
        capture_output=True,
        env={},
    )
    assert "没有演示生成器" in json.loads(proc.stdout)["fatal"]


def test_thumbnails_are_ordered_by_slide_number_not_by_name(tmp_path):
    names = ["slide-10.png", "slide-2.png", "slide-1.png", "slide-100.png", "slide-09.png"]
    paths = [tmp_path / n for n in names]
    assert [p.name for p in deck_exec.numbered(paths)] == [
        "slide-1.png",
        "slide-2.png",
        "slide-09.png",
        "slide-10.png",
        "slide-100.png",
    ]


@needs_node
def test_a_probe_says_whether_the_executor_takes_deck_jobs(tmp_path):

    import subprocess
    import sys

    def ask(*extra):
        proc = subprocess.run(
            [
                sys.executable,
                "-I",
                str(ROOT / "craft" / "craft_exec.py"),
                "run",
                "--cli-dir",
                str(CLI_DIR),
                *extra,
            ],
            input=json.dumps({"mode": "deck", "probe": True}).encode(),
            capture_output=True,
            env={},
        )
        return json.loads(proc.stdout)

    assert "没有演示生成器" in ask()["fatal"]
    node = DeckRunner(Settings()).node
    assert ask("--node", node, "--deck-dir", str(ROOT / "craft" / "deck")) == {
        "ok": True,
        "probe": True,
    }
