from __future__ import annotations

import json
import re
from typing import Any

import anyio

from shuzi_assistant import office_doc as od
from shuzi_assistant import office_sources
from shuzi_assistant.office_ops import split_range

BUDGET = 9_000
TEXT_CUT = 500
PREVIEW_ROWS = 5


def _size(value: Any) -> int:
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def _cut(text: str, limit: int = TEXT_CUT) -> str:
    return text if len(text) <= limit else f"{text[:limit]}…（共 {len(text)} 字）"


def _row_values(sheet: od.Sheet, r: int, c0: int, c1: int) -> list[Any]:
    out: list[Any] = []
    for c in range(c0, c1 + 1):
        cell = sheet.cells.get((r, c))
        if cell is None:
            out.append(None)
        elif cell.error is not None:
            out.append(cell.error)
        else:
            out.append(cell.value)
    return out


_STRINGS = re.compile(r'"(?:[^"]|"")*"')
_EXTERNAL = re.compile(r"\[\d+\]")


def not_computable_in_browser(formula: str) -> bool:
    return bool(_EXTERNAL.search(_STRINGS.sub('""', formula)))


def read_xlsx_overview(book: od.Workbook) -> dict[str, Any]:
    sheets: list[dict[str, Any]] = []
    for sheet in book.sheets:
        bounds = sheet.bounds()
        entry: dict[str, Any] = {"name": sheet.name}
        if sheet.hidden:
            entry["hidden"] = True
        if bounds is None:
            entry["used"] = None
        else:
            entry["used"] = bounds.a1()
            entry["rows"], entry["columns"] = bounds.r1 + 1, bounds.c1 + 1
            formulas = sum(1 for cell in sheet.cells.values() if cell.formula)
            if formulas:
                entry["formulas"] = formulas
            entry["head"] = [
                _row_values(sheet, r, 0, bounds.c1)
                for r in range(0, min(bounds.r1 + 1, PREVIEW_ROWS))
            ]
            if bounds.r1 + 1 > PREVIEW_ROWS:
                entry["head_note"] = (
                    f"head 只是前 {PREVIEW_ROWS} 行（共 {bounds.r1 + 1} 行），其余用 range 读"
                )
        sourced = office_sources.describe(book.sources, sheet.name)
        if sourced:
            entry["sources"] = sourced
        if sheet.merged:
            entry["merged"] = sheet.merged[:20]
        if sheet.charts:
            entry["charts"] = sheet.charts
        sheets.append(entry)
    out: dict[str, Any] = {"sheets": sheets}

    if _size(out) > BUDGET:
        for entry in sheets[1:]:
            entry.pop("head", None)
    if _size(out) > BUDGET:
        for entry in sheets:
            entry.pop("head", None)
    return out


def read_xlsx_range(book: od.Workbook, sheet_name: str, box: od.Box, offset: int) -> dict[str, Any]:

    sheet = book.sheet(sheet_name)
    if sheet is None:
        raise od.OfficeReadError(
            f"没有工作表「{sheet_name}」，有的是：{'、'.join(s.name for s in book.sheets)}"
        )
    start = max(box.r0, offset - 1) if offset else box.r0
    values: list[list[Any]] = []
    formulas: dict[str, str] = {}
    uncached = 0
    not_computable: list[str] = []
    r = start
    while r <= box.r1:
        row = _row_values(sheet, r, box.c0, box.c1)
        row_formulas = {}
        for c in range(box.c0, box.c1 + 1):
            cell = sheet.cells.get((r, c))
            if cell is not None and cell.formula:
                row_formulas[od.cell_ref(r, c)] = cell.formula
                if cell.value is None and cell.error is None:
                    uncached += 1
                if not_computable_in_browser(cell.formula):
                    not_computable.append(od.cell_ref(r, c))
        if values and _size(values) + _size(row) + _size(formulas) + _size(row_formulas) > BUDGET:
            break
        values.append(row)
        formulas.update(row_formulas)
        r += 1
    out: dict[str, Any] = {
        "sheet": sheet.name,
        "range": od.Box(start, box.c0, r - 1, box.c1).a1() if values else box.a1(),
        "start_row": start + 1,
        "values": values,
    }
    if formulas:
        out["formulas"] = formulas

        out["values_are"] = "file_results"
    if not_computable:
        out["not_computable"] = not_computable[:50]
    notes = []
    if uncached:
        notes.append(f"{uncached} 个公式格子文件里没有存结果（显示为 null）")
    if not_computable:
        notes.append(
            f"{len(not_computable)} 个公式引用了外部工作簿，"
            "值是文件保存时的结果，在线编辑时不会跟着刷新"
        )
    if notes:
        out["note"] = "；".join(notes)
    if r <= box.r1:
        out["next_offset"] = r + 1
    return out


def read_docx(doc: od.Document, offset: int) -> dict[str, Any]:
    start = max(1, offset or 1)
    paragraphs: list[dict[str, Any]] = []
    n = start
    for para in doc.paragraphs[start - 1 :]:
        item: dict[str, Any] = {"n": para.n, "text": _cut(para.text)}
        if para.style and para.style.lower() not in ("normal", "正文"):
            item["style"] = para.style
        if para.heading:
            item["heading"] = para.heading
        if para.table:
            item["table"] = para.table
        if paragraphs and _size(paragraphs) + _size(item) > BUDGET - 1500:
            break
        paragraphs.append(item)
        n = para.n + 1
    tables = [
        {
            "n": t.n,
            "paragraphs": f"{t.first}-{t.last}",
            "rows": len(t.rows),
            "columns": max((len(r) for r in t.rows), default=0),
        }
        for t in doc.tables
    ]
    out: dict[str, Any] = {"paragraph_count": len(doc.paragraphs), "paragraphs": paragraphs}
    if tables:
        out["tables"] = tables[:30]
    if doc.comments:
        out["comments"] = doc.comments
    if n <= len(doc.paragraphs):
        out["next_offset"] = n
    return out


def _element(e: od.SlideElement, full: bool) -> dict[str, Any]:
    item: dict[str, Any] = {
        "id": e.id,
        "kind": e.kind,
        "box": [e.left, e.top, e.width, e.height],
    }
    if e.name:
        item["name"] = e.name
    if e.text:
        item["text"] = _cut(e.text, 2000 if full else 200)
    if full and e.cells:
        item["cells"] = e.cells
    return item


def read_pptx(deck: od.Deck, slide: str | None, offset: int) -> dict[str, Any]:
    if slide is not None:
        found = next((s for s in deck.slides if s.id == slide), None)
        if found is None and slide.strip().isdigit():
            found = next((s for s in deck.slides if s.page == int(slide)), None)
        if found is None:
            raise od.OfficeReadError(
                f"没有页「{slide}」，有的是：{'、'.join(s.id for s in deck.slides)}"
            )
        return {
            "size": [deck.width, deck.height],
            "slide": {
                "id": found.id,
                "page": found.page,
                "elements": [_element(e, True) for e in found.elements],
            },
        }
    start = max(1, offset or 1)
    slides: list[dict[str, Any]] = []
    page = start
    for s in deck.slides[start - 1 :]:
        item = {"id": s.id, "page": s.page, "elements": [_element(e, False) for e in s.elements]}
        if s.layout:
            item["layout"] = s.layout
        if slides and _size(slides) + _size(item) > BUDGET:
            break
        slides.append(item)
        page = s.page + 1
    out: dict[str, Any] = {
        "size": [deck.width, deck.height],
        "slide_count": len(deck.slides),
        "slides": slides,
    }
    if deck.layouts:
        out["layouts"] = deck.layouts[:40]
    if page <= len(deck.slides):
        out["next_offset"] = page
    return out


def read_markdown(text: str, offset: int) -> dict[str, Any]:

    lines = text.split("\n")
    out: list[dict[str, Any]] = []
    used = 0
    i = max(offset, 0)
    while i < len(lines):
        line = _cut(lines[i])
        size = len(line) + 16
        if out and used + size > BUDGET:
            break
        out.append({"n": i + 1, "text": line})
        used += size
        i += 1
    result: dict[str, Any] = {"lines": out, "total_lines": len(lines)}
    if i < len(lines):
        result["next_offset"] = i
    return result


Parsed = od.Workbook | od.Document | od.Deck | str


def parse(fmt: str, data: bytes) -> Parsed:

    if fmt == "md":
        return data.decode("utf-8", errors="replace")
    if fmt == "xlsx":
        return od.read_xlsx(data)
    if fmt == "docx":
        return od.read_docx(data)
    return od.read_pptx(data)


_parse_limiter = anyio.CapacityLimiter(2)


async def parse_in_thread(fmt: str, data: bytes) -> Parsed:

    return await anyio.to_thread.run_sync(parse, fmt, data, limiter=_parse_limiter)


def read_part(
    doc: Parsed,
    range_: str | None,
    slide: str | None,
    offset: int,
) -> dict[str, Any]:

    if isinstance(doc, str):
        return read_markdown(doc, offset)
    if isinstance(doc, od.Workbook):
        if range_ is None:
            return read_xlsx_overview(doc)
        notes: list[str] = []
        sheet_name, cells = split_range(range_)
        if sheet_name is None:
            if len(doc.sheets) != 1:
                raise od.OfficeReadError(
                    f"range 要写成 工作表!A1:C3（有：{'、'.join(s.name for s in doc.sheets)}）"
                )
            sheet_name = doc.sheets[0].name
        sheet = doc.sheet(sheet_name)
        if sheet is not None and sheet.name != sheet_name:
            notes.append(f"工作表「{sheet_name}」按「{sheet.name}」认")
        box = od.parse_box(cells)
        if box is None:
            raise od.OfficeReadError(f"range「{range_}」不是 A1:C3 的写法")
        if cells != cells.upper():
            notes.append(f"区域「{cells}」按「{cells.upper()}」认")
        out = read_xlsx_range(doc, sheet.name if sheet else sheet_name, box, offset)
        return {**out, "notes": notes} if notes else out
    if isinstance(doc, od.Document):
        return read_docx(doc, offset)
    return read_pptx(doc, slide, offset)
