from __future__ import annotations

import json
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

from shuzi_assistant import office_doc as od
from shuzi_assistant.hardcoded import _CELL as _CELL_NUMBER
from shuzi_assistant.hardcoded import MIN_SIGNIFICANT, YEARS, _normalize, _significant

MAX_CHANGES = 30
MAX_ROWS, MAX_COLS = 1_048_576, 16_384
MAX_TEXT = 20_000
_QUOTED = re.compile(r"^'((?:[^']|'')+)'!(.+)$")
_PLAIN_DECIMAL = re.compile(r"^-?(?:0|[1-9]\d*)(?:\.\d+)?$")


class _Op(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Source(BaseModel):
    """这块区域的数据来自哪次查询：`cube_query` 结果里的 `query_id`。
    `columns` 是区域**从左到右每一列**对应的查询列（成员名），个数和区域的列数一样；
    `header` = 区域第一行是表头（文字，刷新时不动），不是表头写 false。
    用户以后点「刷新」会按他自己的权限重跑这次查询、按 columns 写回同一块——所以两者要和区域对得上。
    """

    model_config = ConfigDict(extra="forbid")

    query_id: str = Field(min_length=1, max_length=100)
    columns: list[str] = Field(min_length=1, max_length=50)
    header: bool = False


class MdReplaceText(_Op):
    op: Literal["replace_text"]
    line: int = Field(ge=1)
    old: str = Field(min_length=1, max_length=2000)
    new: str = Field(max_length=MAX_TEXT)


class MdReplaceLines(_Op):
    """第 start–end 行整段换成 text（可以多行；空字符串 = 删掉这几行）。"""

    op: Literal["replace_lines"]
    start: int = Field(ge=1)
    end: int = Field(ge=1)
    text: str = Field(max_length=MAX_TEXT)


class MdInsertLines(_Op):
    """在第 after 行后面插入 text（可以多行；0 = 最前面）。"""

    op: Literal["insert_lines"]
    after: int = Field(ge=0)
    text: str = Field(min_length=1, max_length=MAX_TEXT)


MdChange = Annotated[MdReplaceText | MdReplaceLines | MdInsertLines, Field(discriminator="op")]

MD_ADAPTER: TypeAdapter[Any] = TypeAdapter(list[MdChange])
OPS = {"md": ["replace_text", "replace_lines", "insert_lines"]}


class OfficeProposalError(ValueError): ...


def _loose(value: Any) -> Any:

    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return value
    return [value] if isinstance(value, dict) else value


@dataclass
class Checked:
    changes: list[dict[str, Any]]
    notes: list[str] = field(default_factory=list)

    sources: list[str] = field(default_factory=list)


def split_range(text: str) -> tuple[str | None, str]:

    text = text.strip()
    m = _QUOTED.match(text)
    if m:
        return m.group(1).replace("''", "'"), m.group(2)
    if "!" in text:
        sheet, _, cells = text.rpartition("!")
        return sheet, cells
    return None, text


class _Sheets:
    def __init__(self, book: od.Workbook) -> None:
        self.names = [s.name for s in book.sheets]

    def resolve(self, name: str | None, notes: list[str], where: str) -> str:
        if name is None:
            if len(self.names) == 1:
                notes.append(f"{where}：没写工作表，按唯一的那张「{self.names[0]}」")
                return self.names[0]
            raise OfficeProposalError(
                f"{where}：区域要写成 工作表!A1:B2（这个文件有 {len(self.names)} 张表："
                f"{'、'.join(self.names)}）"
            )
        if name in self.names:
            return name
        lowered = [n for n in self.names if n.lower() == name.lower()]
        if len(lowered) == 1:
            notes.append(f"{where}：工作表「{name}」按「{lowered[0]}」认")
            return lowered[0]
        raise OfficeProposalError(f"{where}：没有工作表「{name}」，有的是：{'、'.join(self.names)}")


def _quote(sheet: str) -> str:
    return f"'{sheet.replace(chr(39), chr(39) * 2)}'" if re.search(r"[^\w一-鿿]", sheet) else sheet


def _box(cells: str, where: str, notes: list[str]) -> od.Box:
    box = od.parse_box(cells)
    if box is None:
        raise OfficeProposalError(f"{where}：区域「{cells}」不是 A1 / A1:C3 的写法")
    if cells != cells.upper():
        notes.append(f"{where}：区域「{cells}」按「{cells.upper()}」认")
    if box.r1 >= MAX_ROWS or box.c1 >= MAX_COLS:
        raise OfficeProposalError(f"{where}：区域超出了工作表（最多 {MAX_ROWS} 行、XFD 列）")
    return box


def _check_md(changes: list[Any], text: str) -> list[dict[str, Any]]:
    lines = text.split("\n")
    total = len(lines)
    out: list[dict[str, Any]] = []
    spans: list[tuple[float, float, int]] = []
    for i, change in enumerate(changes, 1):
        where = f"第 {i} 条（{change.op}）"
        missing = f"（这份文件有 {total} 行，行号按 office_read 读到的那一版）"
        if isinstance(change, MdReplaceText):
            if change.line > total:
                raise OfficeProposalError(f"{where}：没有第 {change.line} 行{missing}")
            line = lines[change.line - 1]
            count = line.count(change.old)
            if count == 0:
                raise OfficeProposalError(
                    f"{where}：第 {change.line} 行里找不到「{change.old[:40]}」；"
                    f"这一行现在是：{line[:120]}"
                )
            if count > 1:
                raise OfficeProposalError(
                    f"{where}：「{change.old[:40]}」在第 {change.line} 行出现了 {count} 次，"
                    "带上前后文使它唯一"
                )
            span: tuple[float, float] = (change.line, change.line)
        elif isinstance(change, MdReplaceLines):
            if change.end < change.start:
                raise OfficeProposalError(f"{where}：end（{change.end}）不能小于 start")
            if change.end > total:
                raise OfficeProposalError(f"{where}：没有第 {change.end} 行{missing}")
            span = (change.start, change.end)
        else:
            if change.after > total:
                raise OfficeProposalError(f"{where}：after 最大是 {total}{missing}，0 = 最前面")
            span = (change.after + 0.5, change.after + 0.5)
        for a, b, j in spans:
            if span[0] <= b and a <= span[1]:
                raise OfficeProposalError(
                    f"{where}：和第 {j} 条改的行重叠；行号都按读到的那一版，同一处合成一条"
                )
        spans.append((span[0], span[1], i))
        out.append(change.model_dump(exclude_none=True))
    return out


def check(fmt: str, raw_changes: Any, parsed: str) -> Checked:

    if fmt != "md":
        raise OfficeProposalError(f"{fmt} 文件的改动写成官方命令（office_commands 查）")
    raw = _loose(raw_changes)
    if not isinstance(raw, list) or not raw:
        raise OfficeProposalError("changes 要是 1–30 条改法的数组")
    if len(raw) > MAX_CHANGES:
        raise OfficeProposalError(f"一次最多 {MAX_CHANGES} 条改法（这次 {len(raw)} 条），请拆开")
    allowed = OPS["md"]
    for i, item in enumerate(raw, 1):
        if not isinstance(item, dict):
            raise OfficeProposalError(f"第 {i} 条要是对象（带 op）")
        if item.get("op") not in allowed:
            raise OfficeProposalError(
                f"第 {i} 条：Markdown 文件不认识的改法「{item.get('op')}」；"
                f"能用的有：{'、'.join(allowed)}"
            )
    try:
        changes = MD_ADAPTER.validate_python(raw)
    except ValidationError as error:
        first = error.errors()[0]
        loc = first["loc"]
        index = int(loc[0]) + 1 if loc and isinstance(loc[0], int) else 0
        path = ".".join(str(p) for p in loc[2:]) or "（整条）"
        raise OfficeProposalError(f"第 {index} 条的 {path} 不对：{first['msg']}") from None
    return Checked(_check_md(changes, parsed))


def _query_columns(request: dict[str, Any]) -> tuple[set[str], list[tuple[str, str | None]]]:

    inner = request.get("query")
    query: dict[str, Any] = inner if isinstance(inner, dict) else request
    measures = {str(m) for m in query.get("measures") or [] if isinstance(m, str)}
    dims: list[tuple[str, str | None]] = [
        (str(d), None) for d in query.get("dimensions") or [] if isinstance(d, str)
    ]
    for t in query.get("timeDimensions") or []:
        if isinstance(t, dict) and t.get("granularity") and t.get("dimension"):
            dims.append((str(t["dimension"]), str(t["granularity"])))
    return measures, dims


def _check_source_columns(
    changes: list[dict[str, Any]], requests: dict[str, dict[str, Any]]
) -> None:

    for i, change in enumerate(changes, 1):
        source = change.get("source") if change.get("op") == "set_values" else None
        if not isinstance(source, dict):
            continue
        request = requests.get(str(source.get("query_id")))
        if request is None:
            continue
        measures, dims = _query_columns(request)
        columns = [str(c) for c in source.get("columns") or []]
        names = measures | {d for d, _ in dims} | {f"{d}.{g}" for d, g in dims if g}
        stray = [c for c in columns if c not in names]
        where = f"第 {i} 条（set_values）"
        if stray:
            raise OfficeProposalError(
                f"{where}：source.columns 里的 {'、'.join(stray[:3])} 不是这次查询的列；"
                f"这次查询有：{'、'.join(sorted(names))}"
            )
        missing = [
            f"{d}.{g}" if g else d
            for d, g in dims
            if d not in columns and (g is None or f"{d}.{g}" not in columns)
        ]
        if missing:
            raise OfficeProposalError(
                f"{where}：带来源的区域要包含这次查询的每个维度（缺 {'、'.join(missing)}）："
                "刷新时整块按查询结果的顺序重写，只写度量的话，刷新后数会和旁边的行名对不上。"
                "把维度列也写进这块区域（覆盖原来那一列），或者不带 source"
            )


def numbers_in(changes: list[dict[str, Any]]) -> list[str]:

    found: list[str] = []
    for change in changes:
        if change.get("op") != "set_values" or "source" not in change:
            continue
        for row in change["values"]:
            for value in row:
                if isinstance(value, bool) or not isinstance(value, int | float):
                    continue
                found.append(repr(value) if isinstance(value, float) else str(value))
    return found


def unsourced_query_numbers(
    changes: list[dict[str, Any]], cells: Iterable[str]
) -> dict[str, list[str]]:

    known: set[str] = set()
    for cell in cells:
        text = str(cell).replace(",", "").strip()
        if _CELL_NUMBER.fullmatch(text) and _significant(_normalize(text)) >= MIN_SIGNIFICANT:
            known.add(_normalize(text))
    found: dict[str, list[str]] = {}
    if not known:
        return found
    for change in changes:
        if change.get("op") != "set_values" or change.get("source") is not None:
            continue
        for row in change.get("values") or []:
            for value in row:
                if isinstance(value, bool):
                    continue
                if isinstance(value, int):
                    text = str(value)
                    if value in YEARS:
                        continue
                elif isinstance(value, float):
                    text = repr(value)
                elif isinstance(value, str) and _PLAIN_DECIMAL.match(value.strip()):
                    text = value.strip()
                else:
                    continue
                normalized = _normalize(text)
                if _significant(normalized) < MIN_SIGNIFICANT or normalized not in known:
                    continue
                hits = found.setdefault(str(change["range"]), [])
                if text not in hits:
                    hits.append(text)
    return found


VIEW_ACTIONS = ("select", "scroll_to")


_SEARCH_MAX = 40


def _search_prefix(text: str) -> str:

    out = []
    for ch in text:
        if ch in "\t\n\r\u00ad\u200b" or (ord(ch) < 32):
            break
        out.append(ch)
        if len(out) >= _SEARCH_MAX:
            break
    return "".join(out).strip()


def check_view(
    fmt: str,
    parsed: od.Workbook | od.Document | od.Deck,
    action: str,
    *,
    range_: str | None = None,
    paragraph: int | None = None,
    slide: str | None = None,
    element: str | None = None,
) -> dict[str, Any]:

    if action not in VIEW_ACTIONS:
        raise OfficeProposalError(
            f"action 只能是 {' / '.join(VIEW_ACTIONS)}"
            "（隐藏行列、筛选会写进文件，要用 office_propose）"
        )
    notes: list[str] = []
    if fmt == "xlsx":
        assert isinstance(parsed, od.Workbook)
        if not range_:
            raise OfficeProposalError("表格要给 range（工作表!A1:C3）")
        sheet_name, cells = split_range(range_)
        sheet = _Sheets(parsed).resolve(sheet_name, notes, "range")
        box = _box(cells, "range", notes)
        return {"range": f"{_quote(sheet)}!{box.a1()}"}
    if fmt == "docx":
        assert isinstance(parsed, od.Document)
        total = len(parsed.paragraphs)
        if paragraph is None or not 1 <= paragraph <= total:
            raise OfficeProposalError(f"文档要给 paragraph（1–{total}，office_read 读到的段落号）")
        found: dict[str, Any] = {"paragraph": paragraph}
        probe = _search_prefix(parsed.paragraphs[paragraph - 1].text)
        if probe:
            found["text"] = probe
            found["occurrence"] = sum(
                p.text.count(probe) for p in parsed.paragraphs[: paragraph - 1]
            )
        return found
    assert isinstance(parsed, od.Deck)
    ids = {s.id: {e.id for e in s.elements} for s in parsed.slides}
    if slide not in ids:
        raise OfficeProposalError(
            f"演示要给 slide（office_read 给的页编号：{'、'.join(list(ids)[:20])}）"
        )
    page = next(s.page for s in parsed.slides if s.id == slide)
    target: dict[str, Any] = {"slide": slide, "page": page}
    if element:
        if element not in ids[slide]:
            listed = "、".join(sorted(ids[slide])[:20]) or "（这页没有元素）"
            raise OfficeProposalError(f"页 {slide} 上没有元素「{element}」，有的是：{listed}")
        target["element"] = element
    return target
