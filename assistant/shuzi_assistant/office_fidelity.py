from __future__ import annotations

import functools
import json
import posixpath
import re
import struct
import time
import unicodedata
from collections import Counter
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal
from xml.parsers import expat

from shuzi_assistant.office_doc import NS, OfficeReadError, Package

Fmt = Literal["xlsx", "docx", "pptx"]
Severity = Literal["lost", "changed", "noise"]

STREAM_LIMIT = 1024 * 1024 * 1024
TIME_LIMIT = 5.0
MAX_DEPTH = 1000
MAX_TAG = 1024 * 1024

MAX_TOKEN = 16 * 1024 * 1024
CHUNK = 64 * 1024


MAX_ENTRIES = 20_000
MAX_DIRECTORY = 2 * 1024 * 1024


CF_KEPT_CELLS = 4_000_000
WHERE_LEN, TEXT_LEN, NAME_LEN = 200, 300, 60
FILE = "整个文件"
BOOK = "工作簿"
BODY = "正文"
APP = {"xlsx": "gridcraft", "docx": "wordcraft", "pptx": "deckcraft"}
REMOVALS = Path(__file__).resolve().parent.parent / "craft" / "removals.json"

X14 = "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"
_CT = "http://schemas.openxmlformats.org/package/2006/content-types "
_REL = NS["rel"] + " Relationship"
_S, _W, _P, _A = (NS[k] + " " for k in ("s", "w", "p", "a"))
_X14 = X14 + " "
_R_ID = NS["r"] + " id"
_DML = "http://schemas.openxmlformats.org/drawingml/2006/"


LABELS = {
    "sheet": "工作表",
    "sheet_order": "工作表顺序",
    "sheet_name": "工作表名字",
    "sheet_hidden": "隐藏的工作表",
    "defined_name": "定义的名称",
    "conditional_format": "条件格式规则",
    "conditional_format_over_limit": "超出 400 万格上限的条件格式规则",
    "conditional_format_x14": "Excel 2010 扩展的条件格式（数据条、图标集等）",
    "data_validation": "数据验证",
    "merged_cell": "合并单元格",
    "hyperlink": "超链接",
    "table": "表格",
    "sparkline": "迷你图",
    "formula": "公式",
    "cell": "有值的格子",
    "protection": "工作表保护",
    "freeze_pane": "冻结窗格",
    "autofilter": "自动筛选",
    "chart": "图表",
    "picture": "图片",
    "image": "图片 / 媒体文件",
    "drawing": "绘图层",
    "embedding": "嵌入对象",
    "custom_xml": "自定义 XML",
    "vba": "宏（VBA 工程）",
    "pivot_table": "数据透视表",
    "pivot_cache": "数据透视表缓存",
    "slicer": "切片器",
    "slicer_cache": "切片器缓存",
    "comments": "批注",
    "threaded_comments": "线程式批注",
    "external_link": "外部工作簿链接",
    "smartart": "SmartArt 图形",
    "activex": "ActiveX 控件",
    "printer_settings": "打印机设置",
    "tracked_change": "修订记录",
    "comment": "批注",
    "footnote": "脚注",
    "endnote": "尾注",
    "header": "页眉",
    "footer": "页脚",
    "field": "域（目录、页码、引用等）",
    "section": "分节",
    "content_control": "内容控件",
    "bookmark": "书签",
    "numbering": "编号列表定义",
    "paragraph": "段落",
    "slide": "幻灯片",
    "slide_order": "幻灯片顺序",
    "slide_master": "幻灯片母版",
    "slide_layout": "幻灯片版式",
    "shape": "形状",
    "notes": "备注",
    "animation": "动画",
    "transition": "切换效果",
}
PRESENCE = {"protection", "freeze_pane", "autofilter", "notes", "animation", "transition"}
NOISE = {"printer_settings"}
INFO_ONLY = {"sheet_hidden"}
CONTAINERS = {"sheet", "slide"}

NEVER_EXPECTED = {"conditional_format_x14", "conditional_format_over_limit", "smartart"}


_PART_KINDS: dict[str, tuple[str, frozenset[str]]] = {
    "chart+xml": ("chart", frozenset({"docx"})),
    "drawing+xml": ("drawing", frozenset({"xlsx"})),
    "vbaproject": ("vba", frozenset({"xlsx", "docx", "pptx"})),
    "pivotcachedefinition+xml": ("pivot_cache", frozenset({"xlsx"})),
    "slicercache+xml": ("slicer_cache", frozenset({"xlsx"})),
    "externallink+xml": ("external_link", frozenset({"xlsx"})),
    "diagramdata+xml": ("smartart", frozenset({"xlsx"})),
    "activex+xml": ("activex", frozenset({"xlsx", "docx", "pptx"})),
    "printersettings": ("printer_settings", frozenset({"xlsx", "docx", "pptx"})),
    "header+xml": ("header", frozenset({"docx"})),
    "footer+xml": ("footer", frozenset({"docx"})),
    "slidemaster+xml": ("slide_master", frozenset({"pptx"})),
    "slidelayout+xml": ("slide_layout", frozenset({"pptx"})),
}
_MEDIA_RELS = {"image", "video", "audio", "media"}
_EMBED_RELS = {"oleObject", "package"}
_CUSTOM_XML = re.compile(r"(^|/)customXml/item\d+\.xml$", re.I)
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f  ]+")


@dataclass(frozen=True)
class FidelityItem:
    kind: str
    where: str
    before: int
    after: int
    severity: Severity
    text: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "where": self.where,
            "before": self.before,
            "after": self.after,
            "text": self.text,
        }


@dataclass
class FidelityReport:
    items: list[FidelityItem] = field(default_factory=list)
    error: str = ""

    @property
    def lost(self) -> list[FidelityItem]:
        return [i for i in self.items if i.severity == "lost"]

    @property
    def fidelity(self) -> Literal["clean", "lossy", "unchecked"]:
        if self.error:
            return "unchecked"
        return "lossy" if self.lost else "clean"


def clean(text: str, limit: int) -> str:

    text = "".join(ch for ch in text if unicodedata.category(ch) != "Cf")
    text = _CONTROL.sub(" ", text).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def neutral(text: str) -> str:

    return text.replace("「", "“").replace("」", "”")


def sheet_where(name: str) -> str:
    return f"工作表「{clean(neutral(name), NAME_LEN)}」"


def slide_where(index: int) -> str:

    return f"第 {index + 1} 张幻灯片"


class _Budget:
    def __init__(self) -> None:
        self.left = STREAM_LIMIT
        self.deadline = time.monotonic() + TIME_LIMIT

    def take(self, n: int) -> None:
        self.left -= n
        if self.left < 0:
            raise OfficeReadError("文件解压后太大，没有核对")
        if time.monotonic() > self.deadline:
            raise OfficeReadError(f"核对超过 {TIME_LIMIT:g} 秒，没有核对完")


def _chunks(pkg: Package, path: str, budget: _Budget) -> Iterator[bytes]:
    if path not in pkg.names:
        return
    with pkg.zip.open(pkg.zip.getinfo(path)) as handle:
        while chunk := handle.read(CHUNK):
            budget.take(len(chunk))
            yield chunk


class _Parser:
    def __init__(self, path: str, start: Callable[[str, dict[str, str], int], None]) -> None:
        self.path = path
        self.depth = 0
        self.fed = self.seen = 0
        parser = expat.ParserCreate(namespace_separator=" ")
        parser.SetParamEntityParsing(expat.XML_PARAM_ENTITY_PARSING_NEVER)

        def doctype(*_: Any) -> None:
            raise OfficeReadError(f"文件里的 {path} 带 DOCTYPE，没有核对")

        def begin(name: str, attrs: dict[str, str]) -> None:
            self.seen = parser.CurrentByteIndex
            self.depth += 1
            if self.depth > MAX_DEPTH:
                raise OfficeReadError(f"文件里的 {path} 嵌套太深，没有核对")
            start(name, attrs, self.depth)

        def end(_: str) -> None:
            self.seen = parser.CurrentByteIndex
            self.depth -= 1

        parser.StartDoctypeDeclHandler = doctype
        parser.StartElementHandler = begin
        parser.EndElementHandler = end
        self.parser = parser

    def feed(self, data: bytes, final: bool = False) -> None:
        try:
            self.parser.Parse(data, final)
        except expat.ExpatError as error:
            raise OfficeReadError(f"文件里的 {self.path} 不是合法的 XML") from error
        self.fed += len(data)
        if self.fed - self.seen > MAX_TOKEN:
            raise OfficeReadError(f"文件里的 {self.path} 有一大段没有标签的内容，没有核对")


def _walk(
    pkg: Package, path: str, budget: _Budget, start: Callable[[str, dict[str, str], int], None]
) -> None:
    if path not in pkg.names:
        return
    parser = _Parser(path, start)
    for chunk in _chunks(pkg, path, budget):
        parser.feed(chunk)
    parser.feed(b"", True)


def _elements(pkg: Package, path: str, budget: _Budget, name: str) -> list[dict[str, str]]:
    found: list[dict[str, str]] = []
    _walk(pkg, path, budget, lambda n, a, _: found.append(a) if n == name else None)
    return found


def _count(
    pkg: Package, path: str, budget: _Budget, pick: Callable[[str, dict[str, str]], str | None]
) -> Counter[str]:
    counts: Counter[str] = Counter()

    def start(name: str, attrs: dict[str, str], _: int) -> None:
        kind = pick(name, attrs)
        if kind:
            counts[kind] += 1

    _walk(pkg, path, budget, start)
    return counts


def _local(name: str) -> str:
    return name.rsplit(" ", 1)[-1]


def _named(local: str) -> Callable[[str, dict[str, str]], str | None]:

    return lambda name, _: "x" if _local(name) == local else None


class _Graph:
    def __init__(self, pkg: Package, budget: _Budget) -> None:
        self.pkg, self.budget = pkg, budget
        self.edges: dict[str, list[tuple[str, str]]] = {}

    def rels(self, part: str) -> list[tuple[str, str]]:
        if part not in self.edges:
            base, name = posixpath.split(part.lstrip("/"))
            out = []
            for rel in _elements(
                self.pkg, posixpath.join(base, "_rels", f"{name}.rels"), self.budget, _REL
            ):
                target = rel.get("Target", "")
                if rel.get("TargetMode") == "External" or not target:
                    continue
                path = (
                    target.lstrip("/")
                    if target.startswith("/")
                    else posixpath.normpath(posixpath.join(base, target))
                )
                out.append((rel.get("Type", "").rsplit("/", 1)[-1], path))
            self.edges[part] = out
        return self.edges[part]

    def by_id(self, part: str) -> dict[str, str]:

        base, name = posixpath.split(part.lstrip("/"))
        out = {}
        for rel in _elements(
            self.pkg, posixpath.join(base, "_rels", f"{name}.rels"), self.budget, _REL
        ):
            target = rel.get("Target", "")
            if rel.get("TargetMode") != "External" and target:
                out[rel.get("Id", "")] = (
                    target.lstrip("/")
                    if target.startswith("/")
                    else posixpath.normpath(posixpath.join(base, target))
                )
        return out

    def of_type(self, part: str, *tails: str) -> list[str]:
        return [p for t, p in self.rels(part) if t in tails and p in self.pkg.names]

    def main(self, fmt: str) -> str:
        for tail, path in self.rels(""):
            if tail == "officeDocument":
                return path
        default = {"xlsx": "xl/workbook.xml", "docx": "word/document.xml"}.get(
            fmt, "ppt/presentation.xml"
        )
        if default in self.pkg.names:
            return default
        raise OfficeReadError("文件里找不到主部件")


@dataclass
class _Snapshot:
    counts: dict[tuple[str, str], int] = field(default_factory=dict)
    order: list[str] = field(default_factory=list)
    labels: dict[str, str] = field(default_factory=dict)
    names: dict[str, str] = field(default_factory=dict)
    parts: dict[str, str] = field(default_factory=dict)
    graph: _Graph | None = None
    main: str = ""
    file_kinds: dict[str, str] = field(default_factory=dict)
    fmt: str = ""


def _file_counts(snap: _Snapshot, blocked: set[str]) -> Counter[str]:

    assert snap.graph is not None
    seen = {snap.main}
    queue = [snap.main]
    counts: Counter[str] = Counter()
    for part in queue:
        for _, target in snap.graph.rels(part):
            if target in seen or target not in snap.graph.pkg.names or target in blocked:
                continue
            seen.add(target)
            queue.append(target)
            if kind := snap.file_kinds.get(target):
                counts[kind] += 1
    return counts


def _classify(snap: _Snapshot) -> None:

    assert snap.graph is not None
    pkg = snap.graph.pkg
    overrides: dict[str, str] = {}
    defaults: dict[str, str] = {}

    def start(name: str, attrs: dict[str, str], _: int) -> None:
        if name == _CT + "Override":
            overrides[attrs.get("PartName", "").lstrip("/").lower()] = attrs.get("ContentType", "")
        elif name == _CT + "Default":
            defaults[attrs.get("Extension", "").lower()] = attrs.get("ContentType", "")

    _walk(pkg, "[Content_Types].xml", snap.graph.budget, start)
    incoming: dict[str, set[str]] = {}
    seen = {snap.main}
    queue = [snap.main]
    for part in queue:
        for tail, target in snap.graph.rels(part):
            incoming.setdefault(target, set()).add(tail)
            if target not in seen and target in pkg.names:
                seen.add(target)
                queue.append(target)
    for part in queue[1:]:
        ct = (
            overrides.get(part.lower()) or defaults.get(part.rsplit(".", 1)[-1].lower(), "")
        ).lower()
        tails = incoming.get(part, set())
        if ct.startswith(("image/", "video/", "audio/")) or tails & _MEDIA_RELS:
            snap.file_kinds[part] = "image"
        elif tails & _EMBED_RELS or ct.endswith("oleobject"):
            snap.file_kinds[part] = "embedding"
        elif "customXml" in tails or _CUSTOM_XML.search(part):
            snap.file_kinds[part] = "custom_xml"
        else:
            kind, formats = _PART_KINDS.get(ct.rsplit(".", 1)[-1], ("", frozenset()))
            if kind and snap.fmt in formats:
                snap.file_kinds[part] = kind
    for kind, n in _file_counts(snap, set()).items():
        snap.counts[(FILE, kind)] = n


_SD_OPEN = re.compile(rb"<((?:[A-Za-z_][\w.-]*:)?)sheetData\b")
_SD_CLOSE = re.compile(rb"</(?:[\w.-]+:)?sheetData\s*>")
_REF = re.compile(r"^\$?([A-Za-z]{0,3})\$?(\d*)$")
_ROWS, _COLS = 1_048_576, 16_384


def _area(sqref: str) -> int:

    total = 0
    for ref in sqref.split():
        a, _, b = ref.partition(":")
        ends = [_REF.match(x) for x in (a, b or a)]
        if not all(ends):
            continue
        (c0, r0), (c1, r1) = ((m.group(1), m.group(2)) for m in ends if m)
        cols = _COLS if not c0 else abs(_col(c1) - _col(c0)) + 1
        rows = _ROWS if not r0 else abs(int(r1 or r0) - int(r0)) + 1
        total += cols * rows
    return total


def _col(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + ord(ch) - 64
    return n


def _count_cells(part: bytes, prefix: bytes) -> tuple[int, int]:

    v, f = b"<" + prefix + b"v", b"<" + prefix + b"f"
    values = part.count(v + b">") - part.count(v + b"></" + prefix + b"v>")
    if v + b" " in part:
        values += len(re.findall(re.escape(v) + rb"\s[^<>]{0,200}>[^<]", part))
    values += part.count(b"<" + prefix + b"is>") + part.count(b"<" + prefix + b"is ")
    formulas = part.count(f + b">") + part.count(f + b" ") + part.count(f + b"/>")
    return values, formulas


def _safe_cut(buf: bytearray) -> int:

    last = buf.rfind(b"<")
    if last < 0:
        return len(buf)
    gt = buf.find(b">", last)
    return len(buf) if gt >= 0 and len(buf) - gt > 16 else last


def _scan_sheet(pkg: Package, path: str, budget: _Budget, parser: _Parser) -> tuple[int, int]:

    values = formulas = 0
    buf = bytearray()
    state = "before"
    prefix = b""
    for chunk in _chunks(pkg, path, budget):
        buf += chunk
        while buf:
            if state == "before":
                m = _SD_OPEN.search(buf)
                end = buf.find(b">", m.end()) if m else -1
                if m is None or end < 0:
                    cut = m.start() if m else max(0, len(buf) - 64)
                    parser.feed(bytes(buf[:cut]))
                    del buf[:cut]
                    break
                prefix = bytes(m.group(1))
                parser.feed(bytes(buf[: m.start()]) + b"<" + prefix + b"sheetData/>")
                state = "after" if buf[end - 1 : end] == b"/" else "inside"
                del buf[: end + 1]
            elif state == "inside":
                m = _SD_CLOSE.search(buf)
                cut = m.start() if m else _safe_cut(buf)
                v, f = _count_cells(bytes(buf[:cut]), prefix)
                values, formulas = values + v, formulas + f
                if m is None:
                    del buf[:cut]
                    break
                state = "after"
                del buf[: m.end()]
            else:
                parser.feed(bytes(buf))
                buf.clear()
        if len(buf) > MAX_TAG:
            raise OfficeReadError(f"文件里的 {path} 有超长的标签，没有核对")
    if state == "inside":
        raise OfficeReadError(f"文件里的 {path} 不是合法的 XML")
    parser.feed(bytes(buf), True)
    return values, formulas


def _sheet_counts(graph: _Graph, path: str) -> Counter[str]:
    pkg, budget = graph.pkg, graph.budget
    c: Counter[str] = Counter()
    cf = {"kept": 0, "area": 0}
    simple = {
        _S + "dataValidation": "data_validation",
        _X14 + "dataValidation": "data_validation",
        _S + "mergeCell": "merged_cell",
        _S + "hyperlink": "hyperlink",
        _S + "tablePart": "table",
        _X14 + "sparkline": "sparkline",
        _X14 + "cfRule": "conditional_format_x14",
    }

    def start(name: str, attrs: dict[str, str], depth: int) -> None:
        if kind := simple.get(name):
            c[kind] += 1
        elif name == _S + "conditionalFormatting":
            cf["area"] = _area(attrs.get("sqref", ""))
        elif name == _S + "cfRule":
            if cf["kept"] + cf["area"] > CF_KEPT_CELLS:
                c["conditional_format_over_limit"] += 1
            else:
                cf["kept"] += cf["area"]
                c["conditional_format"] += 1
        elif depth == 2 and name == _S + "sheetProtection":
            c["protection"] = 1
        elif depth == 2 and name == _S + "autoFilter":
            c["autofilter"] = 1
        elif name == _S + "pane" and attrs.get("state") in ("frozen", "frozenSplit"):
            c["freeze_pane"] = 1

    values, formulas = _scan_sheet(pkg, path, budget, _Parser(path, start))
    c["cell"], c["formula"] = values, formulas
    chart, pic = f"{_DML}chart chart", f"{_DML}spreadsheetDrawing pic"
    for drawing in graph.of_type(path, "drawing"):
        c += _count(
            pkg,
            drawing,
            budget,
            lambda n, _: "chart" if n == chart else "pic" if n == pic else None,
        )
    c["picture"] = c.pop("pic", 0)
    parts = (
        ("comments", "comments", "comment"),
        ("threadedComment", "threaded_comments", "threadedComment"),
        ("slicer", "slicer", "slicer"),
    )
    for tail, kind, local in parts:
        for part in graph.of_type(path, tail):
            c[kind] += _count(pkg, part, budget, _named(local))["x"]
    c["pivot_table"] = len(graph.of_type(path, "pivotTable"))
    return c


def _xlsx(snap: _Snapshot) -> None:
    graph = snap.graph
    assert graph is not None
    keys: list[str] = []
    pending: list[str] = []
    hidden = 0
    by_id = graph.by_id(snap.main)

    def start(name: str, attrs: dict[str, str], _: int) -> None:
        nonlocal hidden
        if name == _S + "sheet":
            key = f"sheet:{attrs.get('sheetId') or attrs.get(_R_ID, '')}"
            if key in snap.parts:
                raise OfficeReadError("文件里有重复的 sheetId，没有核对")
            keys.append(key)
            snap.order.append(key)
            snap.names[key] = attrs.get("name", "")
            snap.labels[key] = sheet_where(attrs.get("name", ""))
            snap.parts[key] = by_id.get(attrs.get(_R_ID, ""), "")
            hidden += attrs.get("state") in ("hidden", "veryHidden")
        elif name == _S + "definedName" and attrs.get("hidden") not in ("1", "true"):
            local = attrs.get("localSheetId", "")
            pending.append(local if local.isdigit() else "")

    _walk(graph.pkg, snap.main, graph.budget, start)
    for scope in pending:
        key = keys[int(scope)] if scope and int(scope) < len(keys) else BOOK
        snap.counts[(key, "defined_name")] = snap.counts.get((key, "defined_name"), 0) + 1
    snap.counts[(BOOK, "sheet_hidden")] = hidden
    for key in keys:
        snap.counts[(key, "sheet")] = 1
        if snap.parts[key] in graph.pkg.names:
            for kind, n in _sheet_counts(graph, snap.parts[key]).items():
                snap.counts[(key, kind)] = n


_DOC_TAGS = {
    "ins": "tracked_change",
    "del": "tracked_change",
    "moveFrom": "tracked_change",
    "moveTo": "tracked_change",
    "fldSimple": "field",
    "sectPr": "section",
    "tbl": "table",
    "sdt": "content_control",
    "p": "paragraph",
}
_W_TYPE = _W + "type"


def _body_tag(name: str, attrs: dict[str, str]) -> str | None:
    if name.startswith(_W):
        local = name[len(_W) :]
        if local == "fldChar":
            return "field" if attrs.get(_W + "fldCharType") == "begin" else None
        if local == "bookmarkStart":
            return None if attrs.get(_W + "name") == "_GoBack" else "bookmark"
        return _DOC_TAGS.get(local)
    if name == f"{_DML}diagram relIds":
        return "smartart"
    return None


def _notes_tag(tag: str) -> Callable[[str, dict[str, str]], str | None]:
    full = _W + tag

    def pick(name: str, attrs: dict[str, str]) -> str | None:
        if name != full or attrs.get(_W_TYPE) in (
            "separator",
            "continuationSeparator",
            "continuationNotice",
        ):
            return None
        return tag

    return pick


def _docx(snap: _Snapshot) -> None:
    graph = snap.graph
    assert graph is not None
    if snap.main not in graph.pkg.names:
        raise OfficeReadError("文件里没有正文")
    for kind, n in _count(graph.pkg, snap.main, graph.budget, _body_tag).items():
        snap.counts[(BODY, kind)] = n
    parts: dict[str, tuple[str, Callable[[str, dict[str, str]], str | None]]] = {
        "comments": ("comment", lambda n, _: "comment" if n == _W + "comment" else None),
        "footnotes": ("footnote", _notes_tag("footnote")),
        "endnotes": ("endnote", _notes_tag("endnote")),
        "numbering": ("numbering", lambda n, _: "numbering" if n == _W + "num" else None),
    }
    for tail, (kind, pick) in parts.items():
        total = sum(
            _count(graph.pkg, p, graph.budget, pick)[kind] for p in graph.of_type(snap.main, tail)
        )
        if total:
            snap.counts[(FILE, kind)] = total


_SLIDE_TAGS = {"sp": "shape", "pic": "picture", "timing": "animation", "transition": "transition"}
_FRAMES = {"chart": "chart", "table": "table", "diagram": "smartart"}


def _slide_tag(name: str, attrs: dict[str, str]) -> str | None:
    if name.startswith(_P):
        return _SLIDE_TAGS.get(name[len(_P) :])
    if name == _A + "graphicData":
        uri = attrs.get("uri", "")
        if uri.startswith(_DML):
            return _FRAMES.get(uri[len(_DML) :])
    return None


def _slide_ids(graph: _Graph, main: str) -> list[tuple[str, str]]:

    by_id = graph.by_id(main)
    return [
        (a.get("id", "") or f"#{i}", by_id.get(a.get(_R_ID, ""), ""))
        for i, a in enumerate(_elements(graph.pkg, main, graph.budget, _P + "sldId"))
    ]


def _pptx(snap: _Snapshot) -> None:
    graph = snap.graph
    assert graph is not None
    for index, (sid, path) in enumerate(_slide_ids(graph, snap.main)):
        key = f"slide:{sid}"
        if key in snap.parts:
            raise OfficeReadError("文件里有重复的幻灯片编号，没有核对")
        snap.order.append(key)
        snap.labels[key] = slide_where(index)
        snap.parts[key] = path
        counts: Counter[str] = Counter({"slide": 1})
        if path in graph.pkg.names:
            counts += _count(graph.pkg, path, graph.budget, _slide_tag)
            counts["notes"] = int(bool(graph.of_type(path, "notesSlide")))
            for part in graph.of_type(path, "comments"):
                counts["comments"] += _count(graph.pkg, part, graph.budget, _named("cm"))["x"]
        for kind in PRESENCE & set(counts):
            counts[kind] = min(counts[kind], 1)
        for kind, n in counts.items():
            snap.counts[(key, kind)] = n


_SNAPSHOT = {"xlsx": _xlsx, "docx": _docx, "pptx": _pptx}


def _preflight(data: bytes) -> None:

    tail = data[-(65535 + 22) :]
    at = tail.rfind(b"PK\x05\x06")
    if at < 0 or len(tail) - at < 22:
        return
    entries, size = struct.unpack("<HI", tail[at + 10 : at + 16])
    if entries == 0xFFFF or size == 0xFFFFFFFF:
        loc = tail.rfind(b"PK\x06\x07", 0, at)
        if loc < 0 or len(tail) - loc < 20:
            raise OfficeReadError("文件的 zip 目录读不了，没有核对")
        (offset,) = struct.unpack("<Q", tail[loc + 8 : loc + 16])
        record = data[offset : offset + 56]
        if record[:4] != b"PK\x06\x06" or len(record) < 48:
            raise OfficeReadError("文件的 zip 目录读不了，没有核对")
        entries, size = struct.unpack("<QQ", record[32:48])
    if entries > MAX_ENTRIES or size > MAX_DIRECTORY:
        raise OfficeReadError("文件里的部件太多，没有核对")


def _open(data: bytes) -> Package:
    _preflight(data)
    return Package(data)


def snapshot(data: bytes, fmt: Fmt, budget: _Budget | None = None) -> _Snapshot:
    pkg = _open(data)
    try:
        if sum(info.file_size for info in pkg.zip.infolist()) > STREAM_LIMIT:
            raise OfficeReadError("文件解压后太大，没有核对")
        graph = _Graph(pkg, budget or _Budget())
        snap = _Snapshot(graph=graph, main=graph.main(fmt), fmt=fmt)
        _classify(snap)
        _SNAPSHOT[fmt](snap)
        return snap
    finally:
        pkg.zip.close()


def _text(kind: str, where: str, before: int, after: int, severity: str) -> str:
    label = LABELS.get(kind, kind)
    if kind in CONTAINERS:
        text = f"{where}没了" if after < before else f"多了{where}"
    elif kind in PRESENCE:
        text = f"{where}的{label}{'没了' if after < before else '是新加的'}"
    elif severity != "lost":
        text = f"{where}的{label}从 {before} 个变成 {after} 个"
    elif after == 0:
        text = f"{where}的 {before} 个{label}都没了"
    else:
        text = f"{where}的{label}从 {before} 个少到 {after} 个"
    return clean(text, TEXT_LEN)


def _is_expected(kind: str, where: str, expected: set[str]) -> bool:
    if kind in NEVER_EXPECTED:
        return False
    return bool({f"{kind}@{where}", f"*@{where}", f"{kind}@*"} & expected)


def _structure(b: _Snapshot, a: _Snapshot) -> list[FidelityItem]:

    items: list[FidelityItem] = []
    kind, where = ("sheet_order", BOOK) if b.fmt == "xlsx" else ("slide_order", FILE)
    common = set(b.order) & set(a.order)
    before = [k for k in b.order if k in common]
    after = [k for k in a.order if k in common]
    if before != after:

        def show(k: str) -> str:
            if b.fmt != "xlsx":
                return b.labels.get(k, k)
            return clean(neutral(b.names[k]), NAME_LEN)

        text = f"{LABELS[kind]}变了：{'、'.join(map(show, before))} → {'、'.join(map(show, after))}"
        items.append(
            FidelityItem(kind, where, len(before), len(after), "changed", clean(text, TEXT_LEN))
        )
    for key in before:
        old, new = b.names.get(key), a.names.get(key)
        if old is not None and new is not None and old != new:
            text = f"{b.labels[key]}改名为「{clean(neutral(new), NAME_LEN)}」"
            items.append(
                FidelityItem("sheet_name", b.labels[key], 1, 1, "changed", clean(text, TEXT_LEN))
            )
    return items


def _diff(b: _Snapshot, a: _Snapshot, expected: set[str]) -> list[FidelityItem]:
    label = {FILE: FILE, BOOK: BOOK, BODY: BODY, **a.labels, **b.labels}
    gone = {k for (k, kind), n in b.counts.items() if kind in CONTAINERS and n} - set(a.order)

    allowed = _file_counts(b, {b.parts[k] for k in gone}) if gone else None
    items: list[FidelityItem] = []
    for key in list(b.counts) + [k for k in a.counts if k not in b.counts]:
        place, kind = key
        before, after = b.counts.get(key, 0), a.counts.get(key, 0)
        if before == after or (place in gone and kind not in CONTAINERS):
            continue
        where = clean(label.get(place, place), WHERE_LEN)
        explained = place == FILE and allowed is not None and after >= allowed.get(kind, 0)
        if kind in NOISE:
            severity: Severity = "noise"
        elif (
            after < before
            and kind not in INFO_ONLY
            and not explained
            and not _is_expected(kind, where, expected)
        ):
            severity = "lost"
        else:
            severity = "changed"
        items.append(
            FidelityItem(
                kind, where, before, after, severity, _text(kind, where, before, after, severity)
            )
        )
    return items + _structure(b, a)


def compare(
    before: bytes,
    after: bytes,
    fmt: Fmt,
    expected: set[str] | None = None,
    budget: _Budget | None = None,
) -> FidelityReport:

    try:
        budget = budget or _Budget()
        b = snapshot(before, fmt, budget)
        a = snapshot(after, fmt, budget)
        return FidelityReport(items=_diff(b, a, expected or set()))
    except OfficeReadError as error:
        return FidelityReport(error=clean(neutral(str(error)), 200))
    except Exception as error:  # noqa: BLE001
        return FidelityReport(error=f"文件读不了（{type(error).__name__}），没有核对")


def check(before: bytes, after: bytes, fmt: Fmt, changes: list[dict[str, Any]]) -> FidelityReport:

    budget = _Budget()
    return compare(before, after, fmt, expected_from(fmt, changes, before, budget), budget)


Entry = str | dict[str, Any]


@functools.cache
def removals() -> dict[str, dict[str, list[Entry]]]:

    data = json.loads(REMOVALS.read_text(encoding="utf-8"))
    return {app: cmds for app, cmds in data.items() if not app.startswith("_")}


def _when(params: dict[str, Any], when: dict[str, Any]) -> bool:
    for key, want in when.items():
        got = params.get(key)
        if want is None and got is not None:
            return False
        if want == "*" and got is None:
            return False
        if want not in (None, "*") and got != want:
            return False
    return True


_SCOPES = {"file": FILE, "book": BOOK, "any": "*"}
_SHEET_REF = re.compile(r"^\s*(?:'((?:[^']|'')+)'|([^'!:]+))!")
_REF_KEYS = ("range", "source", "target", "cell", "ref", "at")


def _targets(base: bytes | None, fmt: str, budget: _Budget) -> tuple[list[str], int, bool]:

    if not base or fmt not in ("xlsx", "pptx"):
        return [], 0, False
    try:
        pkg = _open(base)
        graph = _Graph(pkg, budget)
        main = graph.main(fmt)
        if fmt == "pptx":
            return [sid for sid, _ in _slide_ids(graph, main)], 0, False
        names: list[str] = []
        state = {"active": 0, "hidden": 0}

        def start(name: str, attrs: dict[str, str], _: int) -> None:
            if name == _S + "sheet":
                names.append(attrs.get("name", ""))
                state["hidden"] += attrs.get("state") in ("hidden", "veryHidden")
            elif name == _S + "workbookView" and attrs.get("activeTab", "").isdigit():
                state["active"] = int(attrs["activeTab"])

        _walk(pkg, main, graph.budget, start)
        active = state["active"]
        return names, active if active < len(names) else 0, state["hidden"] > 0
    except Exception:  # noqa: BLE001
        return [], 0, False


class _Sheets:
    def __init__(self, names: list[str], active: int, hidden: bool) -> None:
        self.names, self.hidden = names, hidden
        self.alias: dict[str, str] = {}
        self.stable = True
        self.current: str | None = names[active] if names else None

    def resolve(self, value: Any) -> str | None:
        if isinstance(value, str) and value:
            name = self.alias.get(value, value)
            return name if name in self.names else None
        if isinstance(value, int) and not isinstance(value, bool):
            return self.names[value] if self.stable and 0 <= value < len(self.names) else None
        return None

    def named(self, params: dict[str, Any]) -> tuple[bool, str | None]:

        if params.get("sheet") is not None and not isinstance(params.get("sheet"), bool):
            return True, self.resolve(params["sheet"])
        for ref in _REF_KEYS:
            value = params.get(ref)
            if isinstance(value, str) and (m := _SHEET_REF.match(value)):
                name = (m.group(1) or "").replace("''", "'") or m.group(2).strip()
                return True, self.resolve(name)
        return False, None

    def step(self, name: str, params: dict[str, Any]) -> bool:

        if name == "sheet.activate":
            self.current = self.resolve(params.get("sheet"))
            return True
        if name in ("sheet.next", "sheet.previous"):
            at = self.names.index(self.current) if self.current in self.names else -1
            to = at + (1 if name == "sheet.next" else -1)
            ok = self.stable and not self.hidden and at >= 0 and 0 <= to < len(self.names)
            self.current = self.names[to] if ok else None
            return True
        if name in ("home.insertSheet", "sheet.move"):
            self.stable, self.current = False, None
        elif name in ("home.deleteSheet", "sheet.hide"):
            given, target = self.named(params)
            if name == "home.deleteSheet":
                self.stable = False
            if not given or target is None or target == self.current:
                self.current = None
        elif name == "sheet.rename":
            given, target = self.named(params)
            old = target if given else self.current
            if old is not None and isinstance(params.get("name"), str):
                self.alias[params["name"]] = old
        elif (
            name == "selection.set"
            and params.get("sheet") is not None
            and self.resolve(params["sheet"]) != self.current
        ):
            self.current = None
        return False


class _Slides:
    def __init__(self, ids: list[str]) -> None:
        self.ids = ids
        self.stable = True
        self.current: int | None = 0 if ids else None

    def index(self, value: Any) -> int | None:
        ok = isinstance(value, int) and not isinstance(value, bool) and self.stable
        return value if ok and 0 <= value < len(self.ids) else None

    def by_id(self, value: Any) -> int | None:
        return self.ids.index(str(value)) if str(value) in self.ids else None

    def named(self, name: str, params: dict[str, Any]) -> list[int | None] | None:

        if name in ("slide.delete", "animation.clear") and params.get("index") is not None:
            return [self.index(params["index"])]
        if name == "slide.delete" and isinstance(params.get("ids"), list):
            return [self.by_id(x) for x in params["ids"]]
        return None

    def step(self, name: str, params: dict[str, Any]) -> bool:

        n = len(self.ids)
        if name == "slide.go":
            if params.get("id") is not None:
                self.current = self.by_id(params["id"])
            else:
                self.current = self.index(params.get("index"))
        elif name in ("slide.next", "slide.previous", "slide.first", "slide.last"):
            at = self.current
            if name == "slide.first":
                to: int | None = 0
            elif name == "slide.last":
                to = n - 1
            elif at is None:
                to = None
            else:
                to = at + (1 if name == "slide.next" else -1)
            self.current = to if self.stable and to is not None and 0 <= to < n else None
        elif name in ("slide.selectRange", "slide.selectSlides"):
            self.current = None
        elif name in ("slide.new", "slide.duplicate", "slide.move", "edit.duplicate"):
            self.stable, self.current = False, None
        else:
            return False
        return True

    def after(self, name: str, params: dict[str, Any]) -> None:

        removes_slides = name in ("slide.delete", "section.remove") or (
            name in ("edit.cut", "edit.delete") and params.get("scope") == "slides"
        )
        if removes_slides:
            self.stable, self.current = False, None


def expected_from(
    fmt: str,
    changes: list[dict[str, Any]],
    base: bytes | None = None,
    budget: _Budget | None = None,
) -> set[str]:

    table = removals().get(APP.get(fmt, ""), {})
    order, active, hidden = _targets(base, fmt, budget or _Budget())
    sheets = _Sheets(order, active, hidden) if fmt == "xlsx" else None
    slides = _Slides(order) if fmt == "pptx" else None
    out: set[str] = set()
    for change in changes:
        name = str(change.get("command") or "")
        raw = change.get("params")
        params: dict[str, Any] = raw if isinstance(raw, dict) else {}
        places: list[str | None]
        if sheets is not None:
            given, target = sheets.named(params)
            places = [target if given else sheets.current]
            if sheets.step(name, params):
                continue
            for place in places:
                if place is not None:
                    out |= {f"cell@{sheet_where(place)}", f"formula@{sheet_where(place)}"}
        elif slides is not None:
            if slides.step(name, params):
                continue
            picked = slides.named(name, params)
            places = [
                None if i is None else slide_where(i)
                for i in (picked if picked is not None else [slides.current])
            ]
        else:
            places = [BODY]
            out.add(f"paragraph@{BODY}")
        for entry in table.get(name, []):
            if isinstance(entry, str):
                kinds, sheet_from = [entry], None
            elif _when(params, entry.get("when") or {}):
                kinds, sheet_from = list(entry.get("kinds") or []), entry.get("sheet_from")
            else:
                continue
            here = places
            if sheet_from and sheets is not None:
                here = [sheets.resolve(params.get(sheet_from))]
            for item in kinds:
                kind, _, scope = item.partition("@")
                if scope in _SCOPES:
                    out.add(f"{kind}@{_SCOPES[scope]}")
                    continue
                for place in here:
                    if place is not None:
                        where = sheet_where(place) if sheets is not None else place
                        out.add(f"{kind}@{where}")
        if slides is not None:
            slides.after(name, params)
    return out
