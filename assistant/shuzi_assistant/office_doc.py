from __future__ import annotations

import io
import posixpath
import re
import zipfile
from dataclasses import dataclass, field
from typing import Any
from xml.etree import ElementTree as ET

PART_LIMIT = 40 * 1024 * 1024
MAX_CELLS = 2_000_000

NS = {
    "s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
}
_R_ID = f"{{{NS['r']}}}id"
_EMU_PER_PT = 12700


class OfficeReadError(ValueError): ...


class Package:
    def __init__(self, data: bytes) -> None:
        try:
            self.zip = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile as error:
            raise OfficeReadError("文件不是 Office 文件（不是 zip 包）") from error
        self.names = set(self.zip.namelist())

    def raw(self, path: str) -> bytes | None:
        path = path.lstrip("/")
        if path not in self.names:
            return None
        info = self.zip.getinfo(path)
        if info.file_size > PART_LIMIT:
            raise OfficeReadError(f"文件里的 {path} 太大，读不了")
        with self.zip.open(info) as handle:
            data = handle.read(PART_LIMIT + 1)
        if len(data) > PART_LIMIT:
            raise OfficeReadError(f"文件里的 {path} 太大，读不了")
        return data

    def xml(self, path: str) -> ET.Element | None:
        data = self.raw(path)
        if data is None:
            return None
        try:
            return ET.fromstring(data)  # nosec
        except ET.ParseError as error:
            raise OfficeReadError(f"文件里的 {path} 不是合法的 XML") from error

    def rels(self, part: str) -> dict[str, tuple[str, str]]:

        base, name = posixpath.split(part.lstrip("/"))
        root = self.xml(posixpath.join(base, "_rels", f"{name}.rels"))
        out: dict[str, tuple[str, str]] = {}
        if root is None:
            return out
        for rel in root.findall("rel:Relationship", NS):
            target = rel.get("Target", "")
            if rel.get("TargetMode") == "External":
                continue
            path = (
                target.lstrip("/")
                if target.startswith("/")
                else posixpath.normpath(posixpath.join(base, target))
            )
            out[rel.get("Id", "")] = (rel.get("Type", "").rsplit("/", 1)[-1], path)
        return out

    def main_part(self, kind: str) -> str:
        for _, (typ, path) in self.rels("").items():
            if typ == "officeDocument":
                return path
        default = {
            "xlsx": "xl/workbook.xml",
            "docx": "word/document.xml",
            "pptx": "ppt/presentation.xml",
        }
        return default[kind]


def _text(node: ET.Element | None) -> str:
    return "".join(node.itertext()) if node is not None else ""


_A1 = re.compile(r"^\$?([A-Za-z]{1,3})\$?(\d{1,7})$")


def col_index(letters: str) -> int:

    n = 0
    for ch in letters.upper():
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def col_letters(index: int) -> str:
    out = ""
    index += 1
    while index:
        index, rem = divmod(index - 1, 26)
        out = chr(65 + rem) + out
    return out


def cell_ref(row: int, col: int) -> str:
    return f"{col_letters(col)}{row + 1}"


def parse_cell(ref: str) -> tuple[int, int] | None:

    m = _A1.match(ref.strip())
    if not m:
        return None
    return int(m.group(2)) - 1, col_index(m.group(1))


@dataclass(frozen=True)
class Box:
    r0: int
    c0: int
    r1: int
    c1: int

    @property
    def rows(self) -> int:
        return self.r1 - self.r0 + 1

    @property
    def cols(self) -> int:
        return self.c1 - self.c0 + 1

    def a1(self) -> str:
        start, end = cell_ref(self.r0, self.c0), cell_ref(self.r1, self.c1)
        return start if start == end else f"{start}:{end}"


def parse_box(text: str) -> Box | None:
    parts = text.split(":")
    if len(parts) > 2:
        return None
    a = parse_cell(parts[0])
    b = parse_cell(parts[-1])
    if a is None or b is None:
        return None
    return Box(min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]))


@dataclass
class Cell:
    value: Any
    formula: str | None = None
    error: str | None = None


@dataclass
class Sheet:
    name: str
    path: str
    cells: dict[tuple[int, int], Cell] = field(default_factory=dict)
    merged: list[str] = field(default_factory=list)
    charts: int = 0
    hidden: bool = False

    def bounds(self) -> Box | None:
        if not self.cells:
            return None
        rows = [r for r, _ in self.cells]
        cols = [c for _, c in self.cells]
        return Box(min(rows), min(cols), max(rows), max(cols))


@dataclass
class Workbook:
    sheets: list[Sheet]

    sources: list[dict[str, Any]] = field(default_factory=list)

    def sheet(self, name: str) -> Sheet | None:
        for sheet in self.sheets:
            if sheet.name == name:
                return sheet
        lowered = [s for s in self.sheets if s.name.lower() == name.lower()]
        return lowered[0] if len(lowered) == 1 else None


def _number(text: str) -> float | int:
    try:
        value = float(text)
    except ValueError:
        return 0
    return (
        int(value)
        if value.is_integer() and abs(value) < 2**53 and "." not in text and "E" not in text.upper()
        else value
    )


def read_xlsx(data: bytes) -> Workbook:
    pkg = Package(data)
    main = pkg.main_part("xlsx")
    book = pkg.xml(main)
    if book is None:
        raise OfficeReadError("文件里没有工作簿（xl/workbook.xml）")
    rels = pkg.rels(main)
    shared: list[str] = []
    for _, (typ, path) in rels.items():
        if typ == "sharedStrings":
            root = pkg.xml(path)
            if root is not None:
                for si in root.findall("s:si", NS):
                    parts = [t.text or "" for t in si.findall("s:t", NS)]
                    parts += [
                        t.text or "" for r in si.findall("s:r", NS) for t in r.findall("s:t", NS)
                    ]
                    shared.append("".join(parts))
    sheets: list[Sheet] = []
    for node in book.findall("s:sheets/s:sheet", NS):
        rel = rels.get(node.get(_R_ID, ""))
        if rel is None:
            continue
        sheet = Sheet(
            name=node.get("name", ""),
            path=rel[1],
            hidden=node.get("state", "") in ("hidden", "veryHidden"),
        )
        _read_sheet(pkg, sheet, shared)
        sheets.append(sheet)
    from shuzi_assistant import office_sources

    return Workbook(sheets, office_sources.read(data))


def _read_sheet(pkg: Package, sheet: Sheet, shared: list[str]) -> None:
    root = pkg.xml(sheet.path)
    if root is None:
        return
    shared_formulas: dict[str, tuple[str, tuple[int, int]]] = {}
    for row in root.iterfind("s:sheetData/s:row", NS):
        for c in row.iterfind("s:c", NS):
            at = parse_cell(c.get("r", ""))
            if at is None:
                continue
            if len(sheet.cells) >= MAX_CELLS:
                raise OfficeReadError(f"工作表「{sheet.name}」超过 {MAX_CELLS} 个格子，读不了")
            kind = c.get("t", "n")
            v = c.find("s:v", NS)
            f = c.find("s:f", NS)
            raw = v.text if v is not None and v.text is not None else None
            value: Any = None
            error = None
            if kind == "s" and raw is not None:
                index = int(raw) if raw.isdigit() else -1
                value = shared[index] if 0 <= index < len(shared) else ""
            elif kind == "inlineStr":
                value = _text(c.find("s:is", NS))
            elif kind == "b" and raw is not None:
                value = raw == "1"
            elif kind == "e":
                error = raw
            elif kind == "str":
                value = raw or ""
            elif raw is not None:
                value = _number(raw)
            formula = None
            if f is not None:
                if f.text:
                    formula = "=" + f.text
                    if f.get("t") == "shared" and f.get("si") is not None:
                        shared_formulas[f.get("si", "")] = (f.text, at)
                elif f.get("t") == "shared" and f.get("si") in shared_formulas:
                    origin_text, origin = shared_formulas[f.get("si", "")]
                    formula = "=" + _shift_formula(
                        origin_text, at[0] - origin[0], at[1] - origin[1]
                    )
            if value is None and formula is None and error is None:
                continue
            sheet.cells[at] = Cell(value, formula, error)
    for merge in root.iterfind("s:mergeCells/s:mergeCell", NS):
        if merge.get("ref"):
            sheet.merged.append(merge.get("ref", ""))
    for node in root.iterfind("s:drawing", NS):
        rel = pkg.rels(sheet.path).get(node.get(_R_ID, ""))
        if rel:
            sheet.charts += sum(1 for typ, _ in pkg.rels(rel[1]).values() if typ == "chart")


_REF = re.compile(r"(?<![A-Za-z_\d!.])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\d(A-Za-z_])")


def _shift_formula(text: str, dr: int, dc: int) -> str:

    def move(m: re.Match[str]) -> str:
        col = m.group(2) if m.group(1) else col_letters(col_index(m.group(2)) + dc)
        row = m.group(4) if m.group(3) else str(int(m.group(4)) + dr)
        return f"{m.group(1)}{col}{m.group(3)}{row}"

    return _REF.sub(move, text)


@dataclass
class Paragraph:
    n: int
    text: str
    style: str
    heading: int | None
    table: int | None = None


@dataclass
class Table:
    n: int
    rows: list[list[str]]
    first: int
    last: int


@dataclass
class Document:
    paragraphs: list[Paragraph]
    tables: list[Table]
    comments: int


_HEADING = re.compile(r"^(?:heading|标题)\s*(\d)$", re.IGNORECASE)


def read_docx(data: bytes) -> Document:
    pkg = Package(data)
    main = pkg.main_part("docx")
    root = pkg.xml(main)
    if root is None:
        raise OfficeReadError("文件里没有正文（word/document.xml）")
    styles: dict[str, tuple[str, int | None]] = {}
    rels = pkg.rels(main)
    for _, (typ, path) in rels.items():
        if typ == "styles":
            sroot = pkg.xml(path)
            for style in sroot.findall("w:style", NS) if sroot is not None else []:
                sid = style.get(f"{{{NS['w']}}}styleId", "")
                name = style.find("w:name", NS)
                label = name.get(f"{{{NS['w']}}}val", sid) if name is not None else sid
                outline = style.find("w:pPr/w:outlineLvl", NS)
                level = None
                m = _HEADING.match(label)
                if m:
                    level = int(m.group(1))
                elif outline is not None and (outline.get(f"{{{NS['w']}}}val", "") or "").isdigit():
                    level = int(outline.get(f"{{{NS['w']}}}val", "0")) + 1
                if label.lower() == "title":
                    level = None
                styles[sid] = (label, level)
    body = root.find("w:body", NS)
    doc = Document([], [], 0)
    if body is not None:
        _walk_body(body, doc, styles, None)
    for _, (typ, path) in rels.items():
        if typ == "comments":
            croot = pkg.xml(path)
            doc.comments = len(croot.findall("w:comment", NS)) if croot is not None else 0
    return doc


def _para_text(p: ET.Element) -> str:
    out: list[str] = []
    w = NS["w"]
    for node in p.iter():
        tag = node.tag
        if tag == f"{{{w}}}t":
            out.append(node.text or "")
        elif tag == f"{{{w}}}tab":
            out.append("\t")
        elif tag in (f"{{{w}}}br", f"{{{w}}}cr"):
            out.append("\n")
        elif tag == f"{{{w}}}txbxContent":
            break
    return "".join(out)


def _walk_body(
    node: ET.Element,
    doc: Document,
    styles: dict[str, tuple[str, int | None]],
    table: int | None,
) -> None:
    w = NS["w"]
    for child in node:
        tag = child.tag
        if tag == f"{{{w}}}p":
            sid_node = child.find("w:pPr/w:pStyle", NS)
            sid = sid_node.get(f"{{{w}}}val", "") if sid_node is not None else ""
            label, level = styles.get(sid, (sid or "Normal", None))
            if level is None:
                m = _HEADING.match(sid)
                level = int(m.group(1)) if m else None
            doc.paragraphs.append(
                Paragraph(len(doc.paragraphs) + 1, _para_text(child), label, level, table)
            )
        elif tag == f"{{{w}}}tbl":
            number = len(doc.tables) + 1
            first = len(doc.paragraphs) + 1
            rows: list[list[str]] = []
            for tr in child.findall("w:tr", NS):
                row: list[str] = []
                for tc in tr.findall("w:tc", NS):
                    before = len(doc.paragraphs)
                    _walk_body(tc, doc, styles, number)
                    row.append("\n".join(p.text for p in doc.paragraphs[before:]))
                rows.append(row)
            doc.tables.append(Table(number, rows, first, len(doc.paragraphs)))
        elif tag in (f"{{{w}}}sdt",):
            content = child.find("w:sdtContent", NS)
            if content is not None:
                _walk_body(content, doc, styles, table)
        elif tag in (f"{{{w}}}customXml", f"{{{w}}}smartTag"):
            _walk_body(child, doc, styles, table)


@dataclass
class SlideElement:
    id: str
    kind: str
    name: str
    text: str
    left: float
    top: float
    width: float
    height: float
    cells: list[list[str]] | None = None


@dataclass
class Slide:
    id: str
    page: int
    elements: list[SlideElement]

    layout: str = ""


@dataclass
class Deck:
    slides: list[Slide]
    width: float
    height: float

    layouts: list[str] = field(default_factory=list)


def _slide_number(path: str) -> str | None:
    m = re.search(r"(\d+)\.xml$", path)
    return m.group(1) if m else None


def read_pptx(data: bytes) -> Deck:
    pkg = Package(data)
    main = pkg.main_part("pptx")
    root = pkg.xml(main)
    if root is None:
        raise OfficeReadError("文件里没有演示文稿（ppt/presentation.xml）")
    rels = pkg.rels(main)
    size = root.find("p:sldSz", NS)
    width = int(size.get("cx", "12192000")) / _EMU_PER_PT if size is not None else 960.0
    height = int(size.get("cy", "6858000")) / _EMU_PER_PT if size is not None else 540.0
    slides: list[Slide] = []
    seen: set[str] = set()

    def unique(name: str) -> str:
        out, n = name, 2
        while out in seen:
            out = f"{name}_{n}"
            n += 1
        seen.add(out)
        return out

    for index, node in enumerate(root.findall("p:sldIdLst/p:sldId", NS)):
        rel = rels.get(node.get(_R_ID, ""))
        if rel is None:
            continue
        number = _slide_number(rel[1])
        sid = unique(f"s{number}" if number else f"s-new{index + 1}")
        sroot = pkg.xml(rel[1])
        tree = sroot.find("p:cSld/p:spTree", NS) if sroot is not None else None
        elements = _shapes(tree, sid, sid + "-el", unique) if tree is not None else []
        layout = next(
            (target for kind, target in pkg.rels(rel[1]).values() if kind == "slideLayout"), None
        )
        slides.append(
            Slide(sid, len(slides) + 1, elements, _layout_name(pkg, layout) if layout else "")
        )
    layout_paths = sorted(
        (n for n in pkg.names if re.fullmatch(r"ppt/slideLayouts/slideLayout\d+\.xml", n)),
        key=lambda n: int(_slide_number(n) or 0),
    )
    layouts = [name for name in (_layout_name(pkg, n) for n in layout_paths) if name]
    return Deck(slides, round(width, 2), round(height, 2), layouts)


def _layout_name(pkg: Package, path: str) -> str:
    root = pkg.xml(path)
    node = root.find("p:cSld", NS) if root is not None else None
    return node.get("name", "") if node is not None else ""


_SHAPE_TAGS = {"sp", "pic", "graphicFrame", "grpSp", "cxnSp", "AlternateContent"}


def _shapes(tree: ET.Element, prefix: str, within: str, unique: Any) -> list[SlideElement]:
    a = NS["a"]
    counts: dict[str, int] = {}
    out: list[SlideElement] = []
    for child in tree:
        local = child.tag.rsplit("}", 1)[-1]
        if local not in _SHAPE_TAGS:
            continue
        if local == "AlternateContent":
            fallback = _first(child.find("mc:Fallback", NS), child.find("mc:Choice", NS))
            inner = [
                n
                for n in (fallback if fallback is not None else [])
                if n.tag.rsplit("}", 1)[-1] in _SHAPE_TAGS
            ]
            if not inner:
                continue
            child, local = inner[0], inner[0].tag.rsplit("}", 1)[-1]
        if local == "pic" and child.find(".//a:videoFile", NS) is not None:
            continue
        if local == "pic" and child.find(".//a:audioFile", NS) is not None:
            continue
        c_nv = child.find(".//p:cNvPr", NS)
        source = c_nv.get("id") if c_nv is not None else None
        name = c_nv.get("name", "") if c_nv is not None else ""
        if source:
            n = counts.get(source, 0)
            counts[source] = n + 1
            source = source if n == 0 else f"{source}#{n}"
        eid = unique(
            f"{prefix}-sp{source.replace('#', '_')}" if source else f"{within}-{len(out) + 1}"
        )
        xfrm = _first(
            child.find("p:spPr/a:xfrm", NS),
            child.find("p:xfrm", NS),
            child.find("p:grpSpPr/a:xfrm", NS),
        )
        off = xfrm.find("a:off", NS) if xfrm is not None else None
        ext = xfrm.find("a:ext", NS) if xfrm is not None else None

        def pt(node: ET.Element | None, key: str) -> float:
            try:
                return round(int(node.get(key, "0")) / _EMU_PER_PT, 2) if node is not None else 0.0
            except ValueError:
                return 0.0

        kind, text, cells = "shape", "", None
        if local == "sp":
            body = child.find("p:txBody", NS)
            text = (
                "\n".join(_text_para(par) for par in body.findall("a:p", NS))
                if body is not None
                else ""
            )
        elif local == "cxnSp":
            kind = "line"
        elif local == "pic":
            kind = "image"
        elif local == "graphicFrame":
            tbl = child.find(".//a:tbl", NS)
            if tbl is not None:
                kind = "table"
                cells = [
                    [
                        "\n".join(_text_para(par) for par in tc.findall(".//a:p", NS))
                        for tc in tr.findall("a:tc", NS)
                    ]
                    for tr in tbl.findall("a:tr", NS)
                ]
                text = "\n".join("\t".join(row) for row in cells)
            elif (
                child.find(
                    f".//{{{a}}}graphicData[@uri='http://schemas.openxmlformats.org/drawingml/2006/chart']"
                )
                is not None
            ):
                kind = "chart"
            else:
                kind = "group"
        elif local == "grpSp":
            kind = "group"
            text = "\n".join(e.text for e in _shapes(child, eid, eid, lambda x: x) if e.text)
        out.append(
            SlideElement(
                eid,
                kind,
                name,
                text,
                pt(off, "x"),
                pt(off, "y"),
                pt(ext, "cx"),
                pt(ext, "cy"),
                cells,
            )
        )
    return out


def _first(*nodes: ET.Element | None) -> ET.Element | None:

    for node in nodes:
        if node is not None:
            return node
    return None


def _text_para(par: ET.Element) -> str:
    a = NS["a"]
    out: list[str] = []
    for node in par.iter():
        if node.tag == f"{{{a}}}t":
            out.append(node.text or "")
        elif node.tag == f"{{{a}}}br":
            out.append("\n")
    return "".join(out)
