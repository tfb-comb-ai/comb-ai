from __future__ import annotations

import base64
import copy
import io
import json
import posixpath
import re
import shutil
import subprocess
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

import pytest

from shuzi_assistant import deck_layout as dl
from shuzi_assistant.deck_spec import DeckSpec
from tests.support.needs import requires
from tests.support.png import make_png

ROOT = Path(__file__).resolve().parents[1]
BUILDER = ROOT / "craft" / "deck"
NODE = shutil.which("node")
FIXTURE = json.loads((ROOT / "tests" / "fixtures" / "deck" / "monthly.json").read_text("utf-8"))
needs_node = requires(
    NODE is None or not (BUILDER / "node_modules" / "pptxgenjs").is_dir(),
    "没有 Node 或没装演示构建器的依赖：make deck-deps",
)
NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"
CJK = re.compile(r"[一-鿿]")
IMAGE = "11111111-2222-3333-4444-555555555555"


def every_kind() -> dict:

    raw = copy.deepcopy(FIXTURE["spec"])
    month = raw["slides"][4]
    extra = [
        {
            "kind": "image_text",
            "title": "新门店样板间",
            "image": {"attachment_id": IMAGE},
            "bullets": ["动线更短", {"text": "陈列更集中", "sub": ["家电和家居放在一起"]}],
            "image_side": "right",
            "notes": "照片是门店上传的",
        },
        {
            "kind": "quote",
            "title": "客户怎么说",
            "quote": "送货快、安装师傅专业，下次还来。",
            "author": "华东某门店客户",
        },
    ]
    for kind in ("line", "area", "column", "pie"):
        chart = copy.deepcopy(month)
        chart.update(chart_type=kind, title=f"营收走势（{kind}）")
        chart["series"] = [{"name": "营收", "values": chart["series"][0]["values"]}]
        chart["source"]["columns"] = chart["source"]["columns"][:2]
        extra.append(chart)
    raw["slides"][9:9] = extra
    return raw


def build(raw: dict, tmp_path: Path) -> tuple[DeckSpec, bytes]:
    deck = DeckSpec.model_validate(raw)
    png = make_png(80, 60, lambda x, y: (200, 120 + y, 40 + x))
    images = {IMAGE: ("image/png;base64," + base64.b64encode(png).decode(), 80, 60)}
    laid = dl.layout(deck, images)
    assert dl.blocking(laid.findings) == []
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps(laid.plan(deck), ensure_ascii=False))
    out = tmp_path / "out.pptx"
    proc = subprocess.run(
        [NODE, str(BUILDER / "build.mjs"), str(plan), str(out)], capture_output=True, timeout=60
    )
    assert proc.returncode == 0, proc.stderr.decode()
    return deck, out.read_bytes()


class Package:
    def __init__(self, data: bytes) -> None:
        self.zip = zipfile.ZipFile(io.BytesIO(data))

    def xml(self, name: str) -> ET.Element:
        return ET.fromstring(self.zip.read(name))

    def rels(self, part: str) -> dict[str, str]:
        folder, name = part.rsplit("/", 1)
        tree = self.xml(f"{folder}/_rels/{name}.rels")
        return {r.get("Id"): r.get("Target") for r in tree.iter(REL)}

    def slides(self) -> list[str]:
        pres = self.xml("ppt/presentation.xml")
        rels = self.rels("ppt/presentation.xml")
        ids = [s.get(f"{{{NS['r']}}}id") for s in pres.iterfind("p:sldIdLst/p:sldId", NS)]
        return [f"ppt/{rels[i]}" for i in ids]

    def target(self, part: str, rel_type: str) -> list[str]:
        folder, name = part.rsplit("/", 1)
        tree = self.xml(f"{folder}/_rels/{name}.rels")
        return [
            posixpath.normpath(posixpath.join(folder, r.get("Target"))).lstrip("/")
            for r in tree.iter(REL)
            if r.get("Type", "").endswith(rel_type)
        ]


def title_of(slide: ET.Element) -> str:
    for sp in slide.iter(f"{{{NS['p']}}}sp"):
        ph = sp.find("p:nvSpPr/p:nvPr/p:ph", NS)
        if ph is not None and ph.get("type") == "title":
            return "".join(t.text or "" for t in sp.iter(f"{{{NS['a']}}}t"))
    return ""


@needs_node
def test_every_slide_kind_builds_and_reads_back_independently(tmp_path):
    deck, data = build(every_kind(), tmp_path)
    pkg = Package(data)
    slides = pkg.slides()
    assert len(slides) == len(deck.slides) == 16
    trees = [pkg.xml(s) for s in slides]
    assert [title_of(t) for t in trees] == [s.title for s in deck.slides]

    charts = {
        n: pkg.target(slides[n], "/chart") for n, s in enumerate(deck.slides) if s.kind == "chart"
    }
    assert all(len(found) == 1 for found in charts.values()), charts
    kinds = {}
    for n, [part] in charts.items():
        chart = pkg.xml(part)
        plot = chart.find("c:chart/c:plotArea", NS)
        kinds[n] = sorted(child.tag.split("}")[1] for child in plot if child.tag.endswith("Chart"))
        spec_slide = deck.slides[n]
        names = [v.text for v in plot.iterfind(".//c:ser/c:tx//c:v", NS)]
        assert names == [s.name for s in spec_slide.series], n
        cats = [v.text for v in plot.find(".//c:ser/c:cat", NS).iterfind(".//c:pt/c:v", NS)]
        assert cats == spec_slide.categories, n
        first = [float(v.text) for v in plot.find(".//c:ser/c:val", NS).iterfind(".//c:pt/c:v", NS)]
        scale = dl.SCALE.get(spec_slide.number_format or "", 1)
        assert first == [
            dl.scaled(v, scale) if scale != 1 else v for v in spec_slide.series[0].values
        ], n

        assert chart.iter(f"{{{NS['a']}}}ea") and all(
            ea.get("typeface") == dl.FONT for ea in chart.iter(f"{{{NS['a']}}}ea")
        )
    assert sorted(map(tuple, kinds.values())) == sorted(
        [
            ("barChart", "lineChart"),
            ("barChart",),
            ("doughnutChart",),
            ("lineChart",),
            ("areaChart",),
            ("barChart",),
            ("pieChart",),
        ]
    )

    [table_at] = [n for n, s in enumerate(deck.slides) if s.kind == "table"]
    tbl = trees[table_at].find(".//a:tbl", NS)
    rows = [
        [
            "".join(t.text or "" for t in tc.iter(f"{{{NS['a']}}}t"))
            for tc in tr.iterfind("a:tc", NS)
        ]
        for tr in tbl.iterfind("a:tr", NS)
    ]
    assert rows[0] == ["大区", "营收", "毛利率"] and rows[1] == ["华东", "1,285.6万", "34.1%"]
    assert len(rows) == 6

    notes_at = [n for n, s in enumerate(deck.slides) if s.notes]
    for n in notes_at:
        [part] = pkg.target(slides[n], "/notesSlide")
        text = "".join(t.text or "" for t in pkg.xml(part).iter(f"{{{NS['a']}}}t"))
        assert deck.slides[n].notes in text

    [image_at] = [n for n, s in enumerate(deck.slides) if s.kind == "image_text"]
    assert trees[image_at].find(".//p:pic", NS) is not None
    assert pkg.target(slides[image_at], "/image")

    for n, tree in enumerate(trees):
        for run in tree.iter(f"{{{NS['a']}}}r"):
            text = "".join(t.text or "" for t in run.iter(f"{{{NS['a']}}}t"))
            if CJK.search(text):
                rpr = run.find("a:rPr", NS)
                assert rpr.get("lang") == "zh-CN", (n, text)
                assert rpr.find("a:ea", NS).get("typeface") == dl.FONT, (n, text)
        for para in tree.iter(f"{{{NS['a']}}}p"):
            assert len(para.findall("a:pPr", NS)) <= 1, n

        assert "•" not in "".join(t.text or "" for t in tree.iter(f"{{{NS['a']}}}t"))

    names = pkg.zip.namelist()
    assert not [n for n in names if n.endswith("/")]
    types = pkg.zip.read("[Content_Types].xml").decode()
    for part in re.findall(r'PartName="/([^"]+)"', types):
        assert part in names, part
    theme = pkg.zip.read("ppt/theme/theme1.xml").decode()
    assert f'<a:ea typeface="{dl.FONT}"/>' in theme
    assert dl.THEMES["ocean"].primary in theme


@needs_node
@pytest.mark.parametrize("theme", sorted(dl.THEMES))
def test_each_theme_builds_with_its_colours(theme, tmp_path):
    raw = copy.deepcopy(FIXTURE["spec"])
    raw["theme"] = theme
    _, data = build(raw, tmp_path)
    pkg = Package(data)
    t = dl.THEMES[theme]
    masters = " ".join(
        pkg.zip.read(n).decode()
        for n in pkg.zip.namelist()
        if "slideLayouts/slideLayout" in n and n.endswith(".xml")
    )
    assert t.dark_bg in masters and t.bg in masters
    chart = pkg.zip.read(pkg.target(pkg.slides()[5], "/chart")[0]).decode()
    assert t.palette[0] in chart
    assert f"shuzi-{theme}" in pkg.zip.read("ppt/theme/theme1.xml").decode()


@needs_node
def test_the_builder_refuses_bad_colours(tmp_path):
    deck = DeckSpec.model_validate(FIXTURE["spec"])
    plan = dl.layout(deck).plan(deck)
    plan["theme"]["colors"]["text"] = "#1F2933"
    path = tmp_path / "plan.json"
    path.write_text(json.dumps(plan, ensure_ascii=False))
    proc = subprocess.run(
        [NODE, str(BUILDER / "build.mjs"), str(path), str(tmp_path / "x.pptx")], capture_output=True
    )
    assert proc.returncode == 2 and "颜色不对" in proc.stderr.decode()
    assert not (tmp_path / "x.pptx").exists()


@needs_node
def test_the_same_image_is_in_the_plan_once_and_in_the_file_once(tmp_path):

    raw = copy.deepcopy(FIXTURE["spec"])
    page = {
        "kind": "image_text",
        "title": "门店",
        "image": {"attachment_id": IMAGE},
        "bullets": ["样板间"],
    }
    raw["slides"] = raw["slides"][:2] + [{**page, "title": f"门店 {i}"} for i in range(3)]
    deck = DeckSpec.model_validate(raw)
    png = make_png(80, 60, lambda x, y: (200, 120 + y, 40 + x))
    data_uri = "image/png;base64," + base64.b64encode(png).decode()
    plan = dl.layout(deck, {IMAGE: (data_uri, 80, 60)}).plan(deck)
    assert plan["images"] == {IMAGE: data_uri}
    assert json.dumps(plan).count(data_uri[30:80]) == 1
    _, data = build(raw, tmp_path)
    pkg = Package(data)
    media = [n for n in pkg.zip.namelist() if n.startswith("ppt/media/")]
    assert len(media) == 1, media
    targets = {t for s in pkg.slides()[2:] for t in pkg.target(s, "/image")}
    assert targets == set(media)


@needs_node
def test_control_characters_do_not_break_the_xml(tmp_path):
    raw = copy.deepcopy(FIXTURE["spec"])
    raw["slides"][1]["title"] = "今天\x0b讲三件事\x07￾"
    raw["slides"][1]["bullets"][2] = "下一步\x01：三项"
    raw["slides"][1]["notes"] = "备注\x1f"
    deck, data = build(raw, tmp_path)
    pkg = Package(data)
    for name in pkg.zip.namelist():
        if name.endswith((".xml", ".rels")):
            ET.fromstring(pkg.zip.read(name))
    assert "讲三件事" in title_of(pkg.xml(pkg.slides()[1])) and deck.slides[1].notes == "备注"
