from __future__ import annotations

import io
import json
import re
import zipfile
from datetime import datetime, timezone
from typing import Any
from xml.sax.saxutils import escape

from shuzi_assistant.office_doc import PART_LIMIT, OfficeReadError, Package
from shuzi_assistant.office_ops import split_range

PROPERTY = "shuzi.sources"
MAX_SOURCES = 30
CUSTOM = "docProps/custom.xml"
_NS = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"
_VT = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"
_FMTID = "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties"
_CT = "application/vnd.openxmlformats-officedocument.custom-properties+xml"
_S = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_CELL = re.compile(r"^\$?([A-Za-z]{1,3})\$?(\d+)$")


def read(data: bytes) -> list[dict[str, Any]]:

    try:
        root = Package(data).xml(CUSTOM)
    except OfficeReadError:
        return []
    if root is None:
        return []
    for prop in root.iter(f"{{{_NS}}}property"):
        if prop.get("name") == PROPERTY:
            try:
                value = json.loads("".join(prop.itertext()))
            except ValueError:
                return []
            if not isinstance(value, list):
                return []
            keys = ("sheet", "range", "query_id", "at")
            return [
                s
                for s in value
                if isinstance(s, dict) and all(isinstance(s.get(k), str) for k in keys)
            ]
    return []


def _col(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + ord(ch) - 64
    return n


def _letters(n: int) -> str:
    out = ""
    while n:
        n, r = divmod(n - 1, 26)
        out = chr(65 + r) + out
    return out


def _sheet_names(data: bytes) -> tuple[list[str], int]:

    book = Package(data).xml("xl/workbook.xml")
    if book is None:
        raise KeyError("xl/workbook.xml")
    names = [s.get("name", "") for s in book.iter(f"{{{_S}}}sheet")]
    view = book.find(f"{{{_S}}}bookViews/{{{_S}}}workbookView")
    active = int(view.get("activeTab", "0")) if view is not None else 0
    return names, active if 0 <= active < len(names) else 0


def from_changes(
    changes: list[dict[str, Any]], requests: dict[str, Any], base: bytes
) -> list[dict[str, Any]]:

    try:
        names, active = _sheet_names(base)
    except (KeyError, ValueError):
        return []
    current = names[active] if names else None
    at = datetime.now(timezone.utc).isoformat()
    out: list[dict[str, Any]] = []
    for change in changes:
        params = change.get("params") or {}
        command = change.get("command")
        if command == "sheet.activate" and isinstance(params.get("sheet"), str):
            current = params["sheet"]
        elif command == "home.insertSheet" and isinstance(params.get("name"), str):
            current = params["name"]
        source = change.get("source")
        if command != "range.setValues" or not isinstance(source, dict):
            continue
        request = requests.get(str(source.get("query_id")))
        values = params.get("values")
        sheet, cells = split_range(str(params.get("range") or "A1"))
        m = _CELL.match(cells.split(":")[0])
        if not m or not isinstance(values, list) or not values or (sheet or current) is None:
            continue
        rows = len(values)
        cols = max(len(r) for r in values if isinstance(r, list)) if values else 0
        c0, r0 = _col(m.group(1)), int(m.group(2))
        out.append(
            {
                "sheet": sheet or current,
                "range": f"{_letters(c0)}{r0}:{_letters(c0 + max(cols, 1) - 1)}{r0 + rows - 1}",
                "query_id": str(source.get("query_id")),
                "columns": [str(c) for c in source.get("columns") or []],
                "header": bool(source.get("header")),
                "request": request if isinstance(request, dict) else None,
                "at": at,
            }
        )
    return out


def write(data: bytes, added: list[dict[str, Any]]) -> bytes:

    if not added:
        return data
    merged = {f"{s['sheet']}!{s['range']}": s for s in read(data)}
    for s in added:
        merged.pop(f"{s['sheet']}!{s['range']}", None)
        merged[f"{s['sheet']}!{s['range']}"] = s
    value = escape(json.dumps(list(merged.values())[-MAX_SOURCES:], ensure_ascii=False))
    src = zipfile.ZipFile(io.BytesIO(data))
    if any(i.file_size > PART_LIMIT for i in src.infolist()):
        return data
    parts = {i.filename: src.read(i) for i in src.infolist()}

    def prop_xml(pid: int) -> str:
        return (
            f'<property fmtid="{_FMTID}" pid="{pid}" name="{PROPERTY}">'
            f"<vt:lpwstr>{value}</vt:lpwstr></property>"
        )

    if CUSTOM in parts:
        old = r"<property\b[^>]*\bname=\"" + re.escape(PROPERTY) + r"\".*?</property>"
        text = re.sub(old, "", parts[CUSTOM].decode("utf-8"), flags=re.S)
        pids = [int(p) for p in re.findall(r'\bpid="(\d+)"', text)] or [1]
        if "xmlns:vt=" not in text:
            text = text.replace("<Properties", f'<Properties xmlns:vt="{_VT}"', 1)
        prop = prop_xml(max(pids) + 1)
        parts[CUSTOM] = text.replace("</Properties>", prop + "</Properties>").encode()
    else:
        parts[CUSTOM] = (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
            f'<Properties xmlns="{_NS}" xmlns:vt="{_VT}">{prop_xml(2)}</Properties>'
        ).encode()
        rels = parts.get("_rels/.rels", b"").decode("utf-8")
        if _REL not in rels:
            ids = set(re.findall(r'\bId="([^"]+)"', rels))
            n = len(ids) + 1
            while f"rId{n}" in ids:
                n += 1
            rel = f'<Relationship Id="rId{n}" Type="{_REL}" Target="{CUSTOM}"/>'
            rels = rels.replace("</Relationships>", rel + "</Relationships>")
            parts["_rels/.rels"] = rels.encode()
        types = parts["[Content_Types].xml"].decode("utf-8")
        if f'PartName="/{CUSTOM}"' not in types:
            node = f'<Override PartName="/{CUSTOM}" ContentType="{_CT}"/>'
            parts["[Content_Types].xml"] = types.replace("</Types>", node + "</Types>").encode()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for info in src.infolist():
            z.writestr(info.filename, parts.pop(info.filename))
        for name, body in parts.items():
            z.writestr(name, body)
    return out.getvalue()


def describe(sources: list[dict[str, Any]], sheet: str) -> list[dict[str, Any]]:

    out = []
    for s in sources:
        if s.get("sheet") != sheet:
            continue
        req: dict[str, Any] = s.get("request") or {}
        inner = req.get("query")
        query: dict[str, Any] = inner if isinstance(inner, dict) else req
        item: dict[str, Any] = {"range": s["range"], "written_at": s["at"]}
        if req.get("model_id"):
            item["model_id"] = req["model_id"]
        if req.get("view"):
            item["view"] = req["view"]
        for key in ("measures", "dimensions", "timeDimensions", "filters"):
            if query.get(key):
                item[key] = query[key]
        if s.get("columns"):
            item["columns"] = s["columns"]
        out.append(item)
    return out
