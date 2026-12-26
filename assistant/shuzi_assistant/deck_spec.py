from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Iterable
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from shuzi_assistant import office_ops
from shuzi_assistant.hardcoded import MIN_SIGNIFICANT, _normalize, _significant

MAX_SLIDES = 40
THEMES = ("ocean", "forest", "graphite", "crimson")


TENANT_DEFAULT_THEME = "ocean"
NumberFormat = Literal["integer", "decimal1", "decimal2", "percent", "percent1", "wan", "yi"]
Align = Literal["left", "center", "right"]
Text = Annotated[str, Field(min_length=1, max_length=100)]
Short = Annotated[str, Field(min_length=1, max_length=40)]
Cell = str | float | None


def _no_titles(schema: dict[str, Any]) -> None:

    schema.pop("title", None)
    for prop in schema.get("properties", {}).values():
        prop.pop("title", None)
        if "default" in prop and (prop["default"] is None or prop["default"] is False):
            prop.pop("default")


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra=_no_titles)


class Source(office_ops.Source):
    """`columns`: the query column (member name) for each column, left to right. `header` is
    ignored."""

    model_config = ConfigDict(extra="forbid", json_schema_extra=_no_titles)


class Bullet(_Model):
    text: Text
    sub: list[Text] = Field(default_factory=list, max_length=4, description="Second-level bullets")


Bullets = Annotated[list[Text | Bullet], Field(min_length=1, max_length=6)]


class _Slide(_Model):
    """每页都有：`title` 这一页的结论（一句话），`notes` 讲者备注，`source_note` 页脚的出处说明。"""

    title: str = Field(min_length=1, max_length=60)
    notes: str | None = Field(None, max_length=2000)
    source_note: str | None = Field(None, max_length=120)


class TitleSlide(_Slide):
    kind: Literal["title"]
    subtitle: str | None = Field(None, max_length=80)
    byline: str | None = Field(None, max_length=60, description="Presenter / date")


class SectionSlide(_Slide):
    kind: Literal["section"]
    subtitle: str | None = Field(None, max_length=80)


class BulletsSlide(_Slide):
    kind: Literal["bullets"]
    bullets: Bullets


class Column(_Model):
    heading: str | None = Field(None, max_length=30)
    bullets: Bullets


class TwoColumnSlide(_Slide):
    kind: Literal["two_column"]
    left: Column
    right: Column


class TableSlide(_Slide):
    kind: Literal["table"]
    header: list[Short] = Field(min_length=1, max_length=8)
    rows: list[list[Cell]] = Field(min_length=1, max_length=12)
    align: list[Align] | None = Field(
        None, description="Per column; default: numbers right, text left"
    )
    formats: list[NumberFormat | None] | None = Field(None, description="Number format per column")
    source: Source | None = None

    @model_validator(mode="after")
    def _shape(self) -> TableSlide:
        n = len(self.header)
        for i, row in enumerate(self.rows, 1):
            if len(row) != n:
                raise ValueError(f"rows 第 {i} 行有 {len(row)} 格，header 有 {n} 列")
        for name, value in (("align", self.align), ("formats", self.formats)):
            if value is not None and len(value) != n:
                raise ValueError(f"{name} 要一列一项（{n} 项），写了 {len(value)} 项")
        if self.source is not None and len(self.source.columns) != n:
            raise ValueError(
                f"source.columns 要一列一项（{n} 项），写了 {len(self.source.columns)} 项"
            )
        return self


class Series(_Model):
    name: Short
    values: list[float | None] = Field(min_length=1, max_length=36)
    type: Literal["column", "line"] | None = Field(None, description="combo: column or line")
    secondary_axis: bool = Field(False, description="combo: use the right-hand axis")


class ChartSlide(_Slide):
    kind: Literal["chart"]
    chart_type: Literal["bar", "column", "line", "pie", "doughnut", "area", "combo"]
    categories: list[Annotated[str, Field(min_length=1, max_length=30)]] = Field(
        min_length=1, max_length=36
    )
    series: list[Series] = Field(min_length=1, max_length=6)
    x_title: str | None = Field(None, max_length=30)
    y_title: str | None = Field(None, max_length=30)
    number_format: NumberFormat | None = None
    stacked: bool = False
    caption: str | None = Field(None, max_length=160, description="Short takeaway beside the chart")
    source: Source = Field(description="columns = [category column, one column per series…]")

    @model_validator(mode="after")
    def _shape(self) -> ChartSlide:
        n = len(self.categories)
        if self.chart_type != "line" and n > 12:
            raise ValueError(
                f"{self.chart_type} 图最多 12 个分类（写了 {n} 个）：只留前几名，或换成折线图"
            )
        for s in self.series:
            if len(s.values) != n:
                raise ValueError(f"系列「{s.name}」有 {len(s.values)} 个值，categories 有 {n} 个")
        if self.chart_type in ("pie", "doughnut") and len(self.series) != 1:
            raise ValueError(f"{self.chart_type} 图只能有一条系列")
        if self.chart_type == "combo":
            if len(self.series) < 2 or not {s.type for s in self.series} >= {"column", "line"}:
                raise ValueError("combo 图至少两条系列，type 里柱（column）和线（line）各至少一条")
            if any(s.secondary_axis and s.type != "line" for s in self.series) or (
                len({s.secondary_axis for s in self.series if s.type == "line"}) > 1
            ):
                raise ValueError(
                    "combo 图的第二根数值轴只给线（line），而且几条线要么都用、要么都不用"
                )
        elif any(s.type or s.secondary_axis for s in self.series):
            raise ValueError("series 的 type / secondary_axis 只有 combo 图用")
        if len(self.source.columns) != 1 + len(self.series):
            raise ValueError(
                f"source.columns 写 1 + {len(self.series)} 项：分类那一列，再按顺序每条系列一列"
            )
        return self


class Kpi(_Model):
    label: Annotated[str, Field(min_length=1, max_length=16)]
    value: float
    format: NumberFormat | None = None
    unit: str | None = Field(None, max_length=6, description="Unit after the number, e.g. 元")
    delta: float | None = Field(None, description="Change (the query's YoY / MoM column)")
    delta_format: NumberFormat | None = None
    delta_label: str | None = Field(None, max_length=10, description="e.g. 同比 / 环比")
    source: Source = Field(description="columns = [value column] or [value column, change column]")

    @model_validator(mode="after")
    def _shape(self) -> Kpi:
        want = 1 if self.delta is None else 2
        if len(self.source.columns) != want:
            raise ValueError(
                f"指标「{self.label}」的 source.columns 写 {want} 项（数那一列"
                + ("、增减那一列）" if want == 2 else "）")
            )
        return self


class KpiSlide(_Slide):
    kind: Literal["kpi"]
    items: list[Kpi] = Field(min_length=2, max_length=4)


class Image(_Model):
    attachment_id: str = Field(
        min_length=1, max_length=64, description="Image attachment id from the conversation"
    )


class ImageTextSlide(_Slide):
    kind: Literal["image_text"]
    image: Image
    bullets: Bullets
    image_side: Literal["left", "right"] = "left"


class QuoteSlide(_Slide):
    kind: Literal["quote"]
    quote: str = Field(min_length=1, max_length=200)
    author: str | None = Field(None, max_length=40)


class ClosingSlide(_Slide):
    kind: Literal["closing"]
    lines: list[Text] = Field(
        default_factory=list, max_length=3, description="Next steps / contact"
    )


Slide = Annotated[
    TitleSlide
    | SectionSlide
    | BulletsSlide
    | TwoColumnSlide
    | TableSlide
    | ChartSlide
    | KpiSlide
    | ImageTextSlide
    | QuoteSlide
    | ClosingSlide,
    Field(discriminator="kind"),
]


_NOT_XML = re.compile("[^\t\n\r\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]")


def xml_safe(value: Any) -> Any:
    if isinstance(value, str):
        return _NOT_XML.sub(
            "", value.replace("\x0b", "\n").replace("\x0c", "\n").replace("\x07", " ")
        )
    if isinstance(value, list):
        return [xml_safe(v) for v in value]
    if isinstance(value, dict):
        return {k: xml_safe(v) for k, v in value.items()}
    return value


class DeckSpec(_Model):
    title: str = Field(min_length=1, max_length=60, description="File title")
    subtitle: str | None = Field(None, max_length=80)
    theme: Literal["ocean", "forest", "graphite", "crimson"] | None = Field(
        None, description="Omitted = tenant default"
    )
    slides: list[Slide] = Field(min_length=1, max_length=MAX_SLIDES)

    @model_validator(mode="before")
    @classmethod
    def _xml_safe(cls, data: Any) -> Any:
        return xml_safe(data)


class Finding(_Model):
    """一条检查结果。`severity`：error = 挡住交付（大模型照着改了再调），warning = 照样交付、
    告诉用户。"""

    code: str
    severity: Literal["error", "warning"]
    slide: int | None = None
    field: str | None = None
    message: str


def finding(
    code: str, message: str, *, slide: int | None = None, field: str | None = None, error: bool
) -> Finding:
    return Finding(
        code=code,
        severity="error" if error else "warning",
        slide=slide,
        field=field,
        message=message,
    )


def where(n: int, slide: Any) -> str:
    return f"第 {n} 页（{slide.kind}）"


_DATA_NUMBER = re.compile(
    r"(?<![\w.])[-+]?[¥$€£]?\s*\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?\s*(?:%|万|亿|千)?"
)

_WHOLE_NUMBER = re.compile(
    r"^[-+]?[¥$€£]?\s*[\d,]*\d(?:\.\d+)?(?:[eE][-+]?\d+)?\s*(?:%|万|亿|千)?"
    r"\s*(?:元|美元|个|人|单|件|台|次|户|家)?$"
)

NOT_DATA = (
    re.compile(
        r"(?<![\d.])(?:19|20)\d{2}\s*[-/.年]\s*(?:0?[1-9]|1[0-2])"
        r"(?:\s*[-/.月]\s*(?:0?[1-9]|[12]\d|3[01])\s*日?)?\s*月?(?![\d.])"
    ),
    re.compile(r"\d{1,2}\s*月\s*\d{1,2}\s*[日号]"),
    re.compile(r"\d{1,2}\s*月份?"),
    re.compile(r"\d{1,2}:\d{2}"),
    re.compile(r"第\s*\d+"),
    re.compile(r"(?<![A-Za-z])[QqHh][1-4](?!\d)"),
    re.compile(r"(?<![\d.,])(?:19|20)\d{2}(?:\s*年)?(?![\d.,%万亿])"),
)


def _without_exempt(text: str) -> str:
    out = unicodedata.normalize("NFKC", text)
    for pattern in NOT_DATA:
        out = pattern.sub(" ", out)
    return out


def _bare(token: str) -> str:

    return re.sub(r"[^\d.,eE+-]", "", token).strip("+")


def data_numbers(text: str) -> list[str]:

    found = []
    for m in _DATA_NUMBER.finditer(_without_exempt(text)):
        token = m.group().strip()
        bare = _bare(token)
        mantissa = re.split(r"[eE]", bare)[0]
        if "e" in bare.lower() or _significant(_normalize(mantissa)) >= MIN_SIGNIFICANT:
            found.append(token)
    return found


def is_numeric(value: Cell) -> bool:

    if isinstance(value, bool) or value is None:
        return False
    if isinstance(value, int | float):
        return True
    return bool(_WHOLE_NUMBER.match(normalize_text(value).strip()))


_SPACES = re.compile(r"[\s\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]+")
_NUM = r"(?:[1-9]\d{0,2}(?:[, ]\d{3})+|[1-9]\d*|0)(?:\.\d+)?"
MEASURE_SIGNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("货币符号或百分号", re.compile(r"[¥$€£%‰]|\d\s*(?:元|美元|人民币)")),
    ("万 / 亿 / 千这类单位", re.compile(r"\d\s*(?:千万|百万|万|亿|千)")),
    (
        "中文数字写的数",
        re.compile(
            r"[零一二三四五六七八九十两][零一二三四五六七八九十两百千]*\s*(?:千万|百万|万|亿)"
        ),
    ),
    ("小数", re.compile(r"(?<![\d.])\d+\.\d+(?![\d.])")),
    ("千分位", re.compile(r"(?<![\d.])[1-9]\d{0,2}(?:[, ]\d{3})+(?![\d])")),
    ("科学计数", re.compile(r"\d[eE][-+]?\d")),
    ("约数", re.compile(r"(?:约|大约|近|将近|超过|超|逾|不到)\s*\d")),
    ("数的范围", re.compile(rf"(?<![\d.])(?:{_NUM})\s*(?:-|~|～|至|到)\s*(?:{_NUM})(?![\d.])")),
)
_HEADER_UNIT = re.compile(r"[¥$€£%‰]|元|万|亿|千|百万")
ID_HEADER = re.compile(
    r"序号|编号|排名|名次|代码|编码|工号|单号|ID|电话|手机|邮编|邮政编码|年份|^年$|日期|月份|^月$|季度|期间|"
    r"版本|version",
    re.I,
)
_PLAIN = re.compile(rf"[-+]?(?:{_NUM}|0\d+)")
_YEAR = re.compile(r"((?:19|20)\d{2})\s*年?")
_DATE = re.compile(r"((?:19|20)\d{2})\s*[-/.年]\s*(\d{1,2})(?:\s*[-/.月]\s*(\d{1,2})\s*日?|\s*月)?")
_MONTH_DAY = re.compile(r"(\d{1,2})\s*月(?:\s*(\d{1,2})\s*[日号])?")
_QUARTER = re.compile(r"(?:(?:19|20)\d{2}\s*年?\s*)?(?:[QqHh][1-4]|第\s*[1-4一二三四]\s*季度)")


def normalize_text(text: str) -> str:

    return _SPACES.sub(" ", unicodedata.normalize("NFKC", text))


def _cell_text(value: Cell) -> str:
    if value is None:
        return ""
    if isinstance(value, int | float) and not isinstance(value, bool):
        return (
            format(Decimal(repr(value)).normalize(), "f")
            if isinstance(value, float)
            else str(value)
        )
    return normalize_text(str(value)).strip()


def _is_calendar(text: str, year_ok: bool) -> bool:

    if m := _YEAR.fullmatch(text):
        return year_ok and 1900 <= int(m.group(1)) <= 2100
    if m := _DATE.fullmatch(text):
        try:
            date(int(m.group(1)), int(m.group(2)), int(m.group(3) or 1))
        except ValueError:
            return False
        return True
    if m := _MONTH_DAY.fullmatch(text):
        try:
            date(2000, int(m.group(1)), int(m.group(2) or 1))
        except ValueError:
            return False
        return True
    return bool(_QUARTER.fullmatch(text))


def data_columns(header: list[str], rows: list[list[Cell]]) -> list[tuple[int, str]]:

    out: list[tuple[int, str]] = []
    for j, name in enumerate(header):
        head = normalize_text(name)
        cells = [c for c in (_cell_text(r[j]) for r in rows if j < len(r)) if c]
        if not cells or ID_HEADER.search(head):
            continue
        all_years = all(
            (m := _YEAR.fullmatch(c)) is not None and 1900 <= int(m.group(1)) <= 2100 for c in cells
        )
        if all(_is_calendar(c, all_years or "年" in head) for c in cells):
            continue
        why = next(
            (label for c in cells for label, pattern in MEASURE_SIGNS if pattern.search(c)), None
        )
        if (
            why is None
            and _HEADER_UNIT.search(head)
            and any(ch.isdigit() for c in cells for ch in c)
        ):
            why = "表头带单位"
        if why is None and sum(bool(_PLAIN.fullmatch(c)) for c in cells) * 2 > len(cells):
            why = "大多数格子是数"
        if why is not None:
            out.append((j, why))
    return out


def _query_rows(text: str | None) -> tuple[list[str], list[list[Any]]] | None:

    try:
        body = json.loads(text or "")
    except ValueError:
        return None
    if not isinstance(body, dict):
        return None
    columns, rows = body.get("columns"), body.get("rows")
    if isinstance(columns, list) and isinstance(rows, list):
        return [str(c) for c in columns], [r for r in rows if isinstance(r, list)]
    data = body.get("data")
    if isinstance(data, list) and data and all(isinstance(r, dict) for r in data):
        keys = list(dict.fromkeys(k for r in data for k in r))
        return keys, [[r.get(k) for k in keys] for r in data]
    return None


def _norm(value: Any) -> str:
    from shuzi_assistant.craft_catalog import _norm as norm

    return norm(value)


def _blocks(spec: DeckSpec) -> Iterable[tuple[int, str, Source, list[list[Any]], str]]:

    for n, slide in enumerate(spec.slides, 1):
        at = f"slides[{n - 1}]"
        if isinstance(slide, TableSlide) and slide.source is not None:
            yield n, f"{at}.rows", slide.source, [list(r) for r in slide.rows], "行"
        elif isinstance(slide, ChartSlide):
            rows = [
                [c, *(s.values[i] for s in slide.series)] for i, c in enumerate(slide.categories)
            ]
            yield n, f"{at}.series", slide.source, rows, "个分类"
        elif isinstance(slide, KpiSlide):
            for k, item in enumerate(slide.items):
                row = [item.value] if item.delta is None else [item.value, item.delta]
                yield n, f"{at}.items[{k}]", item.source, [row], "个指标"


def check_sources(
    spec: DeckSpec,
    runs: dict[str, dict[str, Any]],
    texts: dict[str, str] | None,
    cells: set[str] | None,
) -> list[Finding]:

    out: list[Finding] = []
    for n, slide in enumerate(spec.slides, 1):
        if not isinstance(slide, TableSlide) or slide.source is not None:
            continue
        found = data_columns(slide.header, slide.rows)
        if found:
            named = "、".join(f"「{slide.header[j]}」（{why}）" for j, why in found[:4])
            out.append(
                finding(
                    "missing_source",
                    f"{where(n, slide)}的 {named} 列是数据，但这张表没带 source。"
                    "（编号、序号、日期这类列的表头写明，如“序号”“日期”，就不算数据。）"
                    "表里的数来自语义模型：先 "
                    "cube_query 查，"
                    "照抄查到的原值，带 source: {query_id, columns}（columns "
                    "是从左到右每一列对应的查询列）。"
                    "绝不编示意数据；查不到就说查不到",
                    slide=n,
                    field=f"slides[{n - 1}].source",
                    error=True,
                )
            )
    seen = {_normalize(c) for c in cells} if cells is not None else None
    for n, field, source, rows, unit in _blocks(spec):
        slide = spec.slides[n - 1]
        head = where(n, slide)
        request = runs.get(source.query_id)
        if request is None:
            have = "、".join(list(runs)[:5]) or "（本会话还没有查询）"
            out.append(
                finding(
                    "unknown_query",
                    f"{head}：source.query_id「{source.query_id}」不是本会话 cube_query 的查询；"
                    f"有的：{have}",
                    slide=n,
                    field=f"{field}.source.query_id" if unit == "个指标" else field,
                    error=True,
                )
            )
            continue
        measures, dims = office_ops._query_columns(request)
        names = measures | {d for d, _ in dims} | {f"{d}.{g}" for d, g in dims if g}
        stray = [c for c in source.columns if c not in names]
        if stray:
            out.append(
                finding(
                    "bad_source_columns",
                    f"{head}：source.columns 里的 {'、'.join(stray[:3])} 不是这次查询的列；"
                    f"这次查询有：{'、'.join(sorted(names))}",
                    slide=n,
                    field=field,
                    error=True,
                )
            )
            continue
        problem = _row_problem(rows, source, (texts or {}).get(source.query_id), dims, unit)
        if problem:
            out.append(
                finding("row_mismatch", f"{head}{problem}", slide=n, field=field, error=True)
            )
            continue
        if seen is not None:
            numbers = [
                repr(v) if isinstance(v, float) else str(v)
                for row in rows
                for v in row
                if isinstance(v, int | float) and not isinstance(v, bool)
            ]
            unseen = [
                x
                for x in numbers
                if _significant(_normalize(x)) >= MIN_SIGNIFICANT and _normalize(x) not in seen
            ]
            if unseen:
                out.append(
                    finding(
                        "number_not_queried",
                        f"{head}：带 source 写进去的这些数不在本会话的查询结果里："
                        f"{'、'.join(unseen[:5])}。"
                        "写进去的要是 cube_query 查到的原值（不四舍五入、不换算）；"
                        "要显示成万 / 亿 / 百分比用 number_format（或 formats），不要自己换算",
                        slide=n,
                        field=field,
                        error=True,
                    )
                )
    return out


def _row_problem(
    rows: list[list[Any]],
    source: Source,
    text: str | None,
    dims: list[tuple[str, str | None]],
    unit: str,
) -> str | None:

    table = _query_rows(text)
    columns = source.columns
    if table is None or not all(c in table[0] for c in columns):
        return None
    times = {d for d, g in dims if g} | {f"{d}.{g}" for d, g in dims if g}
    index = [table[0].index(c) for c in columns]
    known = {tuple(_norm(row[j] if j < len(row) else None) for j in index) for row in table[1]}
    mask = [c not in times for c in columns]
    for n, row in enumerate(rows, 1):
        cells = [_norm(v) for v in row]
        hit = any(
            all(not m or a == b for a, b, m in zip(cells, k, mask, strict=True)) for k in known
        )
        if not hit:
            shown = "、".join("" if v is None else str(v) for v in row)[:120]
            return (
                f"的第 {n} {unit}（{shown}）和查询 {source.query_id} 的任何一行都对不上"
                f"（按 source.columns：{'、'.join(columns)}）。"
                "同一行的维度和度量要照抄查询结果的同一行"
                "（可以换顺序、少写几行，但不能挪行、串列、改值）"
            )
    return None


def text_numbers(spec: DeckSpec, cells: set[str] | None) -> list[Finding]:

    if cells is None:
        return []
    seen = {_normalize(c) for c in cells}
    out: list[Finding] = []
    for n, slide in enumerate(spec.slides, 1):
        found: list[str] = []
        for text in _texts(slide):
            for m in data_numbers(text):
                bare = _bare(m)
                try:
                    value = _normalize(format(Decimal(bare.replace(",", "")), "f"))
                except InvalidOperation:
                    value = _normalize(bare)
                if value not in seen and m not in found:
                    found.append(m)
        if found:
            out.append(
                finding(
                    "unverified_text_number",
                    f"{where(n, slide)}的文字里有 {'、'.join(found[:3])}，"
                    "本会话的查询结果里没有这个数："
                    "确认它来自查询（换算过的要说明），或改成定性的说法",
                    slide=n,
                    error=False,
                )
            )
    return out


def _texts(slide: Any) -> list[str]:
    out = [slide.title]
    if slide.source_note:
        out.append(slide.source_note)
    if isinstance(slide, ChartSlide):
        out.extend(slide.categories)
    if isinstance(slide, KpiSlide):
        out.extend(x for item in slide.items for x in (item.label, item.unit or ""))
    if isinstance(slide, TableSlide):
        out.extend(slide.header)
    for name in ("subtitle", "caption", "quote"):
        if isinstance(getattr(slide, name, None), str):
            out.append(getattr(slide, name))
    groups = []
    if isinstance(slide, BulletsSlide | ImageTextSlide):
        groups.append(slide.bullets)
    if isinstance(slide, TwoColumnSlide):
        groups.extend([slide.left.bullets, slide.right.bullets])
    for bullets in groups:
        for b in bullets:
            if isinstance(b, str):
                out.append(b)
            else:
                out.extend([b.text, *b.sub])
    if isinstance(slide, ClosingSlide):
        out.extend(slide.lines)
    return out
