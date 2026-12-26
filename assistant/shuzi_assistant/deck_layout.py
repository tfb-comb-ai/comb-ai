from __future__ import annotations

import unicodedata
from dataclasses import dataclass, field
from typing import Any

from shuzi_assistant.deck_spec import (
    TENANT_DEFAULT_THEME,
    Bullet,
    BulletsSlide,
    ChartSlide,
    ClosingSlide,
    DeckSpec,
    Finding,
    ImageTextSlide,
    KpiSlide,
    QuoteSlide,
    SectionSlide,
    TableSlide,
    TitleSlide,
    TwoColumnSlide,
    finding,
    is_numeric,
    where,
)

W, H = 960.0, 540.0
MX = 48.0
BODY_TOP, BODY_BOTTOM = 116.0, 484.0
LINE = 1.3
SLACK = 0.94
INSET = 4.0
FONT = "Microsoft YaHei"
MIN_TITLE, MIN_BODY, MIN_SMALL = 20, 14, 10

TITLE_BOX = {
    "TITLE": (72.0, 150.0, 816.0, 132.0),
    "SECTION": (72.0, 196.0, 816.0, 120.0),
    "CONTENT": (MX, 28.0, W - 2 * MX, 76.0),
    "CLOSING": (72.0, 170.0, 816.0, 110.0),
}
MASTERS: dict[str, dict[str, Any]] = {
    "TITLE": {
        "dark": True,
        "title": TITLE_BOX["TITLE"],
        "title_valign": "bottom",
        "logo": (816.0, 40.0),
    },
    "SECTION": {"dark": True, "title": TITLE_BOX["SECTION"], "title_valign": "top"},
    "CONTENT": {
        "dark": False,
        "title": TITLE_BOX["CONTENT"],
        "title_valign": "middle",
        "slide_number": (W - MX - 60.0, 494.0, 60.0, 26.0),
        "logo": (W - MX - 60.0 - 96.0, 496.0),
    },
    "CLOSING": {"dark": True, "title": TITLE_BOX["CLOSING"], "title_valign": "bottom"},
}


@dataclass(frozen=True)
class Theme:
    name: str
    label: str
    bg: str
    text: str
    muted: str
    primary: str
    accent: str
    dark_bg: str
    dark_text: str
    dark_muted: str
    surface: str
    grid: str
    palette: tuple[str, ...]
    up: str
    down: str
    font: str = FONT


THEMES: dict[str, Theme] = {
    "ocean": Theme(
        "ocean",
        "海蓝",
        "FFFFFF",
        "1F2933",
        "52606D",
        "1D4E89",
        "2A9D8F",
        "0F2A4A",
        "FFFFFF",
        "BCCCDC",
        "F0F4F8",
        "D9E2EC",
        ("1D4E89", "2A9D8F", "E9A23B", "6C8EBF", "C8553D", "8E7DBE"),
        "1E7B4F",
        "C0392B",
    ),
    "forest": Theme(
        "forest",
        "松绿",
        "FFFFFF",
        "1F2A24",
        "4F5D55",
        "2D6A4F",
        "C9822B",
        "1B3A2D",
        "FFFFFF",
        "B7CDBF",
        "F1F6F3",
        "DCE6DF",
        ("2D6A4F", "74A57F", "C9822B", "3A7CA5", "B5543C", "8C7A5B"),
        "2D6A4F",
        "B5432F",
    ),
    "graphite": Theme(
        "graphite",
        "石墨",
        "FFFFFF",
        "1F2328",
        "57606A",
        "343A40",
        "D9480F",
        "212529",
        "FFFFFF",
        "ADB5BD",
        "F3F4F6",
        "DEE2E6",
        ("343A40", "D9480F", "6C8EA0", "2F7E8A", "B8962E", "9D5C63"),
        "2B8A3E",
        "C92A2A",
    ),
    "crimson": Theme(
        "crimson",
        "朱红",
        "FFFFFF",
        "2B1D1D",
        "5F5050",
        "A4161A",
        "2F3C7E",
        "6A0F12",
        "FFFFFF",
        "E6C3C4",
        "F7F2F2",
        "EADCDC",
        ("A4161A", "2F3C7E", "D9822B", "6C757D", "3C8D93", "8E5572"),
        "2F7D32",
        "A4161A",
    ),
}


BRAND_COLORS: dict[str, str] = {}
BRAND_LOGO: dict[str, Any] | None = None


def theme_of(name: str | None) -> Theme:
    base = THEMES[name or TENANT_DEFAULT_THEME]
    if not BRAND_COLORS:
        return base
    known = {k: v for k, v in BRAND_COLORS.items() if k in Theme.__dataclass_fields__}
    return Theme(**{**base.__dict__, **known})


def luminance(hex6: str) -> float:
    def channel(c: int) -> float:
        v = c / 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4

    r, g, b = (int(hex6[i : i + 2], 16) for i in (0, 2, 4))
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def contrast(a: str, b: str) -> float:
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def contrast_findings(theme: Theme) -> list[Finding]:

    pairs = [
        ("正文", theme.text, theme.bg, 4.5),
        ("次要文字", theme.muted, theme.bg, 4.5),
        ("卡片里的正文", theme.text, theme.surface, 4.5),
        ("标题", theme.primary, theme.bg, 3.0),
        ("表头", "FFFFFF", theme.primary, 4.5),
        ("封面文字", theme.dark_text, theme.dark_bg, 4.5),
        ("封面次要文字", theme.dark_muted, theme.dark_bg, 4.5),
    ]
    out = []
    for label, fg, bg, need in pairs:
        ratio = contrast(fg, bg)
        if ratio < need:
            out.append(
                finding(
                    "low_contrast",
                    f"主题「{theme.name}」的{label}（{fg} 在 {bg} 上）对比度 {ratio:.1f}，低于 "
                    f"{need}：换一个主题",
                    field="theme",
                    error=True,
                )
            )
    return out


_NARROW = set(" .,:;'!|()[]{}ilIjtf`\"")
_WIDE = set("mwMW@%")


def char_em(ch: str) -> float:

    if unicodedata.east_asian_width(ch) in ("W", "F"):
        return 1.0
    if ch in _NARROW:
        return 0.3
    if ch in _WIDE:
        return 0.85
    if ch.isupper():
        return 0.65
    return 0.55


BOLD_LATIN = 1.08


def text_em(text: str, bold: bool = False) -> float:
    if not bold:
        return sum(char_em(c) for c in text)
    return sum(e if e == 1.0 else e * BOLD_LATIN for e in map(char_em, text))


def _tokens(text: str) -> list[str]:

    out: list[str] = []
    word = ""
    for ch in text:
        if char_em(ch) == 1.0 or ch == " ":
            if word:
                out.append(word)
                word = ""
            out.append(ch)
        else:
            word += ch
    if word:
        out.append(word)
    return out


def wrap(text: str, size: float, width: float, bold: bool = False) -> int:

    room = width * SLACK / size
    if room <= 1:
        return 10_000
    total = 0
    for line in text.split("\n"):
        lines, used = 1, 0.0
        for token in _tokens(line):
            em = text_em(token, bold)
            if used + em <= room:
                used += em
            elif token == " ":
                continue
            elif em > room:
                for ch in token:
                    em = text_em(ch, bold)
                    if used + em > room:
                        lines, used = lines + 1, 0.0
                    used += em
            else:
                lines, used = lines + 1, em
        total += lines
    return total


@dataclass
class Para:
    text: str
    level: int = 0
    bullet: bool = False
    bold: bool = False
    color: str | None = None
    align: str = "left"
    rel: float = 1.0


@dataclass
class Fit:
    size: int | None
    lines: int = 0
    need: float = 0.0


BULLET_INDENT = 0.9


def _para_height(p: Para, size: float, width: float) -> tuple[float, int]:
    s = max(size * p.rel, 1)
    indent = (BULLET_INDENT * s * (p.level + 1)) if p.bullet else 0
    n = wrap(p.text, s, width - indent, p.bold)
    return n * s * LINE, n


def space_after(p: Para, size: float) -> float:
    return round(size * (0.5 if p.level == 0 else 0.25))


def fit(paras: list[Para], w: float, h: float, biggest: int, smallest: int) -> Fit:

    inner_w, inner_h = w - 2 * INSET, h - 2 * INSET
    need = 0.0
    for size in range(biggest, smallest - 1, -1):
        total, lines = 0.0, 0
        for i, p in enumerate(paras):
            height, n = _para_height(p, size, inner_w)
            total += height + (space_after(p, size) if i < len(paras) - 1 else 0)
            lines += n
        if total <= inner_h:
            return Fit(size, lines, total)
        need = total
    return Fit(None, 0, need)


def chars_per_line(size: float, width: float) -> int:
    return max(1, int((width - 2 * INSET) * SLACK / size))


FORMAT_CODES = {
    "integer": "#,##0",
    "decimal1": "#,##0.0",
    "decimal2": "#,##0.00",
    "percent": "0%",
    "percent1": "0.0%",
    "wan": '#,##0.0"万"',
    "yi": '#,##0.00"亿"',
}
SCALE = {"wan": 1e4, "yi": 1e8}


def scaled(value: float, divisor: float) -> float:

    return float(f"{value / divisor:.6g}")


def format_number(value: Any, style: str | None) -> str:

    if value is None:
        return ""
    if isinstance(value, str | bool):
        return str(value)
    v = float(value)
    if style is None:
        if float(v).is_integer() and abs(v) < 1e15:
            return f"{int(v):,}"
        return f"{v:,.2f}".rstrip("0").rstrip(".")
    if style == "integer":
        return f"{v:,.0f}"
    if style == "decimal1":
        return f"{v:,.1f}"
    if style == "decimal2":
        return f"{v:,.2f}"
    if style == "percent":
        return f"{v * 100:,.0f}%"
    if style == "percent1":
        return f"{v * 100:,.1f}%"
    if style == "wan":
        return f"{v / 1e4:,.1f}万"
    if style == "yi":
        return f"{v / 1e8:,.2f}亿"
    return str(value)


@dataclass
class Page:
    master: str
    items: list[dict[str, Any]] = field(default_factory=list)
    notes: str | None = None
    section: str | None = None


@dataclass
class Layout:
    theme: Theme
    pages: list[Page]
    findings: list[Finding]
    images: dict[str, str] = field(default_factory=dict)

    scaled: list[dict[str, Any]] = field(default_factory=list)

    def plan(self, spec: DeckSpec) -> dict[str, Any]:

        t = self.theme
        return {
            "version": 1,
            "meta": {"title": spec.title, "subject": spec.subtitle or "", "author": "梳子 AI 助手"},
            "theme": {
                "name": t.name,
                "font": t.font,
                "colors": {
                    k: getattr(t, k)
                    for k in (
                        "bg",
                        "text",
                        "muted",
                        "primary",
                        "accent",
                        "dark_bg",
                        "dark_text",
                        "dark_muted",
                        "surface",
                        "grid",
                        "up",
                        "down",
                    )
                },
                "palette": list(t.palette),
                "logo": BRAND_LOGO,
            },
            "masters": MASTERS,
            "images": self.images,
            "slides": [
                {"master": p.master, "notes": p.notes, "section": p.section, "items": p.items}
                for p in self.pages
            ],
        }


def _paragraphs(paras: list[Para], size: int, default_color: str) -> list[dict[str, Any]]:
    return [
        {
            "text": p.text,
            "size": max(int(round(size * p.rel)), 1),
            "bullet": p.bullet,
            "level": p.level,
            "bold": p.bold,
            "color": p.color or default_color,
            "align": p.align,
            "space_after": space_after(p, size),
        }
        for p in paras
    ]


def text_item(
    paras: list[Para],
    box: tuple[float, float, float, float],
    size: int,
    color: str,
    *,
    valign: str = "top",
    placeholder: str | None = None,
    role: str = "body",
) -> dict[str, Any]:
    x, y, w, h = box
    return {
        "type": "text",
        "role": role,
        "x": x,
        "y": y,
        "w": w,
        "h": h,
        "valign": valign,
        "inset": INSET,
        "placeholder": placeholder,
        "paragraphs": _paragraphs(paras, size, color),
    }


class _Builder:
    def __init__(self, spec: DeckSpec, images: dict[str, tuple[str, int, int]]) -> None:
        self.spec = spec
        self.theme = theme_of(spec.theme)
        self.images = images
        self.used_images: dict[str, str] = {}
        self.scaled: list[dict[str, Any]] = []
        self.findings: list[Finding] = contrast_findings(self.theme)
        self.pages: list[Page] = []
        self.sections = 0

    def overflow(
        self, n: int, slide: Any, field: str, what: str, f: Fit, smallest: int, w: float, h: float
    ) -> None:
        per = chars_per_line(smallest, w)
        rows = max(1, int((h - 2 * INSET) // (smallest * LINE)))
        self.findings.append(
            finding(
                "overflow",
                f"{where(n, slide)}的{what}放不下：按最小字号 {smallest}pt 也要约 {f.need:.0f} "
                "磅高，"
                f"框只有 {h - 2 * INSET:.0f} 磅（一行约 {per} 个字、最多 {rows} 行）。删减文字、"
                "拆成两页，"
                "或换一种版式",
                slide=n,
                field=field,
                error=True,
            )
        )

    def fitted(
        self,
        n: int,
        slide: Any,
        field: str,
        what: str,
        paras: list[Para],
        box: tuple[float, float, float, float],
        biggest: int,
        smallest: int,
    ) -> int:
        f = fit(paras, box[2], box[3], biggest, smallest)
        if f.size is None:
            self.overflow(n, slide, field, what, f, smallest, box[2], box[3])
            return smallest
        return f.size

    def title(self, page: Page, n: int, slide: Any, dark: bool = False) -> None:
        t = self.theme
        box = TITLE_BOX["CONTENT"]
        paras = [Para(slide.title, bold=True)]
        size = self.fitted(n, slide, f"slides[{n - 1}].title", "标题", paras, box, 28, MIN_TITLE)
        if wrap(slide.title, size, box[2] - 2 * INSET, True) > 1:
            self.findings.append(
                finding(
                    "long_title",
                    f"{where(n, slide)}的标题要两行：标题写一句结论，最好一行（约 "
                    f"{chars_per_line(28, box[2])} 字以内）",
                    slide=n,
                    field=f"slides[{n - 1}].title",
                    error=False,
                )
            )
        page.items.append(
            text_item(
                paras,
                box,
                size,
                t.dark_text if dark else t.primary,
                valign="middle",
                placeholder="title",
                role="title",
            )
        )

    def footer(self, page: Page, slide: Any, dark: bool) -> None:
        if slide.source_note:
            paras = [Para(slide.source_note)]
            box = (MX, 494.0, 780.0, 26.0)
            f = fit(paras, box[2], box[3], 10, 8)
            page.items.append(
                text_item(
                    paras,
                    box,
                    f.size or 8,
                    self.theme.dark_muted if dark else self.theme.muted,
                    valign="middle",
                    role="footer",
                )
            )

    def bullet_paras(self, bullets: list[Any]) -> list[Para]:
        out: list[Para] = []
        for b in bullets:
            item = b if isinstance(b, Bullet) else Bullet(text=b)
            out.append(Para(item.text, bullet=True))
            out.extend(
                Para(s, level=1, bullet=True, rel=0.86, color=self.theme.muted) for s in item.sub
            )
        return out

    def build(self) -> Layout:
        for n, slide in enumerate(self.spec.slides, 1):
            page = getattr(self, f"_{slide.kind}")(n, slide)
            page.notes = slide.notes
            self.pages.append(page)

        if any(p.section for p in self.pages) and self.pages[0].section is None:
            self.pages[0].section = self.spec.title
        self._checks()
        return Layout(self.theme, self.pages, self.findings, self.used_images, self.scaled)

    def _title(self, n: int, slide: TitleSlide) -> Page:
        t = self.theme
        page = Page("TITLE")
        box = TITLE_BOX["TITLE"]
        paras = [Para(slide.title, bold=True)]
        size = self.fitted(n, slide, f"slides[{n - 1}].title", "标题", paras, box, 40, 28)
        page.items.append(
            text_item(
                paras, box, size, t.dark_text, valign="bottom", placeholder="title", role="title"
            )
        )
        y = 300.0
        if slide.subtitle:
            sub = [Para(slide.subtitle)]
            sbox = (72.0, y, 816.0, 64.0)
            s = self.fitted(n, slide, f"slides[{n - 1}].subtitle", "副标题", sub, sbox, 22, 16)
            page.items.append(text_item(sub, sbox, s, t.dark_muted, role="subtitle"))
            y += 72
        if slide.byline:
            by = [Para(slide.byline)]
            bbox = (72.0, max(y, 380.0), 816.0, 30.0)
            s = self.fitted(n, slide, f"slides[{n - 1}].byline", "署名", by, bbox, 16, 12)
            page.items.append(text_item(by, bbox, s, t.dark_muted, role="byline"))
        page.items.append(
            {
                "type": "shape",
                "shape": "rect",
                "x": 72.0,
                "y": 132.0,
                "w": 56.0,
                "h": 6.0,
                "fill": t.accent,
            }
        )
        self.footer(page, slide, True)
        return page

    def _section(self, n: int, slide: SectionSlide) -> Page:
        t = self.theme
        self.sections += 1
        page = Page("SECTION", section=slide.title)
        label = [Para(f"第 {self.sections} 部分")]
        page.items.append(text_item(label, (72.0, 160.0, 816.0, 34.0), 18, t.accent, role="label"))
        box = TITLE_BOX["SECTION"]
        paras = [Para(slide.title, bold=True)]
        size = self.fitted(n, slide, f"slides[{n - 1}].title", "标题", paras, box, 36, 24)
        page.items.append(
            text_item(paras, box, size, t.dark_text, placeholder="title", role="title")
        )
        if slide.subtitle:
            sub = [Para(slide.subtitle)]
            used = wrap(slide.title, size, box[2] - 2 * INSET, True) * size * LINE + 2 * INSET
            sbox = (72.0, box[1] + used + 20, 816.0, 64.0)
            s = self.fitted(n, slide, f"slides[{n - 1}].subtitle", "副标题", sub, sbox, 20, 14)
            page.items.append(text_item(sub, sbox, s, t.dark_muted, role="subtitle"))
        self.footer(page, slide, True)
        return page

    def _bullets(self, n: int, slide: BulletsSlide) -> Page:
        page = Page("CONTENT")
        self.title(page, n, slide)
        paras = self.bullet_paras(slide.bullets)
        box = (MX, BODY_TOP, W - 2 * MX, BODY_BOTTOM - BODY_TOP)
        size = self.fitted(n, slide, f"slides[{n - 1}].bullets", "要点", paras, box, 24, MIN_BODY)
        page.items.append(text_item(paras, box, size, self.theme.text))
        self.footer(page, slide, False)
        return page

    def _column(self, page: Page, n: int, slide: Any, side: str, col: Any, x: float) -> None:
        t = self.theme
        w, top, h = 420.0, BODY_TOP, BODY_BOTTOM - BODY_TOP
        page.items.append(
            {
                "type": "shape",
                "shape": "roundRect",
                "x": x,
                "y": top,
                "w": w,
                "h": h,
                "fill": t.surface,
                "radius": 8.0,
            }
        )
        y = top + 16
        if col.heading:
            hp = [Para(col.heading, bold=True)]
            hbox = (x + 20, y, w - 40, 40.0)
            s = self.fitted(n, slide, f"slides[{n - 1}].{side}.heading", "小标题", hp, hbox, 22, 16)
            page.items.append(text_item(hp, hbox, s, t.primary, role="heading"))
            y += 48
        paras = self.bullet_paras(col.bullets)
        box = (x + 20, y, w - 40, top + h - 16 - y)
        size = self.fitted(
            n, slide, f"slides[{n - 1}].{side}.bullets", "要点", paras, box, 20, MIN_BODY
        )
        page.items.append(text_item(paras, box, size, t.text))

    def _two_column(self, n: int, slide: TwoColumnSlide) -> Page:
        page = Page("CONTENT")
        self.title(page, n, slide)
        self._column(page, n, slide, "left", slide.left, MX)
        self._column(page, n, slide, "right", slide.right, W - MX - 420.0)
        self.footer(page, slide, False)
        return page

    def _table(self, n: int, slide: TableSlide) -> Page:
        t = self.theme
        page = Page("CONTENT")
        self.title(page, n, slide)
        ncol = len(slide.header)
        formats = slide.formats or [None] * ncol
        numeric = [
            all(is_numeric(r[j]) or r[j] is None for r in slide.rows)
            and any(r[j] is not None for r in slide.rows)
            for j in range(ncol)
        ]
        align = slide.align or ["right" if numeric[j] else "left" for j in range(ncol)]
        body = [[format_number(v, formats[j]) for j, v in enumerate(row)] for row in slide.rows]
        grid = [list(slide.header), *body]
        width = W - 2 * MX
        margin = 6.0

        want = [
            max(text_em(grid[r][j]) for r in range(len(grid))) * 14 + 2 * margin + 4
            for j in range(ncol)
        ]
        total = sum(want)
        col_w = [max(64.0, width * x / total) for x in want]
        scale = width / sum(col_w)
        col_w = [c * scale for c in col_w]
        avail = BODY_BOTTOM - BODY_TOP
        chosen, heights, need = None, [], 0.0
        for size in range(18, MIN_SMALL - 1, -1):
            heights = [
                max(wrap(grid[r][j] or " ", size, col_w[j] - 2 * margin) for j in range(ncol))
                * size
                * LINE
                + 2 * margin
                for r in range(len(grid))
            ]
            if sum(heights) <= avail:
                chosen = size
                break
            need = sum(heights)
        if chosen is None:
            chosen = MIN_SMALL
            self.findings.append(
                finding(
                    "overflow",
                    f"{where(n, slide)}的表放不下：按最小字号 {MIN_SMALL}pt 也要约 {need:.0f} "
                    "磅高，"
                    f"只有 {avail:.0f} 磅。少放几行 / 几列（只留关键的），或拆成两页",
                    slide=n,
                    field=f"slides[{n - 1}].rows",
                    error=True,
                )
            )
        rows = []
        for r, line in enumerate(grid):
            cells = []
            for j, text in enumerate(line):
                head = r == 0
                cells.append(
                    {
                        "text": text,
                        "bold": head,
                        "color": "FFFFFF" if head else t.text,
                        "fill": t.primary if head else (t.surface if r % 2 == 0 else t.bg),
                        "align": align[j],
                    }
                )
            rows.append(cells)
        page.items.append(
            {
                "type": "table",
                "x": MX,
                "y": BODY_TOP,
                "w": width,
                "col_w": col_w,
                "row_h": heights,
                "size": chosen,
                "margin": margin,
                "border": t.grid,
                "rows": rows,
            }
        )
        if len(slide.rows) > 8 and chosen <= 11:
            self.findings.append(
                finding(
                    "dense_table",
                    f"{where(n, slide)}的表有 {len(slide.rows)} 行、字号只有 {chosen}pt："
                    "投影时看不清，考虑只留前几行",
                    slide=n,
                    error=False,
                )
            )
        self.footer(page, slide, False)
        return page

    def _chart(self, n: int, slide: ChartSlide) -> Page:
        t = self.theme
        page = Page("CONTENT")
        self.title(page, n, slide)
        top, h = BODY_TOP, BODY_BOTTOM - BODY_TOP
        width = W - 2 * MX
        if slide.caption:
            cw = 252.0
            width = W - 2 * MX - cw - 24
            cx = MX + width + 24
            page.items.append(
                {
                    "type": "shape",
                    "shape": "roundRect",
                    "x": cx,
                    "y": top,
                    "w": cw,
                    "h": h,
                    "fill": t.surface,
                    "radius": 8.0,
                }
            )
            paras = [Para(slide.caption)]
            box = (cx + 16, top + 16, cw - 32, h - 32)
            size = self.fitted(
                n, slide, f"slides[{n - 1}].caption", "解读", paras, box, 20, MIN_BODY
            )
            page.items.append(text_item(paras, box, size, t.text, valign="middle", role="caption"))
        scale = SCALE.get(slide.number_format or "", 1.0)
        if scale != 1.0:
            self.scaled.append(
                {
                    "slide": n,
                    "query_id": slide.source.query_id,
                    "number_format": slide.number_format,
                    "divisor": int(scale),
                }
            )

        series = [
            {
                "name": s.name,
                "values": [
                    None if v is None else (v if s.secondary_axis else scaled(v, scale))
                    for v in s.values
                ]
                if scale != 1.0
                else list(s.values),
                "type": s.type,
                "secondary": s.secondary_axis,
            }
            for s in slide.series
        ]
        page.items.append(
            {
                "type": "chart",
                "chart_type": slide.chart_type,
                "x": MX,
                "y": top,
                "w": width,
                "h": h,
                "categories": list(slide.categories),
                "series": series,
                "x_title": slide.x_title,
                "y_title": slide.y_title,
                "format_code": FORMAT_CODES.get(slide.number_format or "", "#,##0.##"),
                "secondary_format_code": "#,##0",
                "stacked": slide.stacked,
                "show_values": len(slide.categories) * len(slide.series) <= 24,
                "legend": len(slide.series) > 1 or slide.chart_type in ("pie", "doughnut"),
            }
        )
        self._chart_lint(n, slide, width)
        self.footer(page, slide, False)
        return page

    def _chart_lint(self, n: int, slide: ChartSlide, width: float) -> None:
        if slide.chart_type in ("pie", "doughnut"):
            values = slide.series[0].values
            if any(v is not None and v < 0 for v in values):
                self.findings.append(
                    finding(
                        "bad_chart",
                        f"{where(n, slide)}：{slide.chart_type} 图不能有负数，换成柱状图",
                        slide=n,
                        field=f"slides[{n - 1}].series",
                        error=True,
                    )
                )
            if len(values) > 6:
                self.findings.append(
                    finding(
                        "busy_chart",
                        f"{where(n, slide)}的{slide.chart_type}图有 {len(values)} 块：超过 6 "
                        "块难以分辨，"
                        "只留前几名、其余合成“其他”（要来自查询），或换成条形图",
                        slide=n,
                        error=False,
                    )
                )
        if slide.chart_type in ("column", "line", "area", "combo"):
            slot = width / max(len(slide.categories), 1)
            longest = max(text_em(c) for c in slide.categories) * 12
            if longest > slot * 2:
                self.findings.append(
                    finding(
                        "crowded_axis",
                        f"{where(n, slide)}的横轴标签太长、分类太多，会挤在一起或斜着排："
                        "缩短分类名，"
                        "或换成条形图（bar，标签横着放）",
                        slide=n,
                        error=False,
                    )
                )

    def _kpi(self, n: int, slide: KpiSlide) -> Page:
        t = self.theme
        page = Page("CONTENT")
        self.title(page, n, slide)
        k = len(slide.items)
        gap = 24.0
        cw = (W - 2 * MX - gap * (k - 1)) / k
        top, ch = 156.0, 220.0
        sizes = []
        for i, item in enumerate(slide.items):
            value = format_number(item.value, item.format) + (item.unit or "")
            need = text_em(value, bold=True)
            size = min(54, int((cw - 40) * SLACK / need)) if need else 54
            if size < 24:
                self.findings.append(
                    finding(
                        "overflow",
                        f"{where(n, slide)}的第 {i + 1} 个指标「{item.label}」的数（{value}）太长，"
                        "卡片里放不下："
                        "用 format 换成万 / 亿，或少放一个指标",
                        slide=n,
                        field=f"slides[{n - 1}].items[{i}].value",
                        error=True,
                    )
                )
                size = 24
            sizes.append(size)
        value_size = min(sizes)
        for i, item in enumerate(slide.items):
            x = MX + i * (cw + gap)
            page.items.append(
                {
                    "type": "shape",
                    "shape": "roundRect",
                    "x": x,
                    "y": top,
                    "w": cw,
                    "h": ch,
                    "fill": t.surface,
                    "radius": 10.0,
                }
            )
            page.items.append(
                {
                    "type": "shape",
                    "shape": "rect",
                    "x": x + 20,
                    "y": top + 22,
                    "w": 32.0,
                    "h": 4.0,
                    "fill": t.accent,
                }
            )
            label = [Para(item.label)]
            lbox = (x + 16, top + 34, cw - 32, 34.0)
            ls = self.fitted(
                n, slide, f"slides[{n - 1}].items[{i}].label", "指标名", label, lbox, 18, 12
            )
            page.items.append(text_item(label, lbox, ls, t.muted, role="label"))
            value = format_number(item.value, item.format) + (item.unit or "")
            vbox = (x + 16, top + 78, cw - 32, value_size * LINE + 2 * INSET)
            page.items.append(
                text_item([Para(value, bold=True)], vbox, value_size, t.primary, role="value")
            )
            if item.delta is not None:
                up = item.delta >= 0
                text = ("▲ " if up else "▼ ") + format_number(abs(item.delta), item.delta_format)
                if item.delta_label:
                    text += f" {item.delta_label}"
                dbox = (x + 16, top + 78 + value_size * LINE + 2 * INSET + 8, cw - 32, 36.0)
                dp = [Para(text, color=t.up if up else t.down)]
                ds = self.fitted(
                    n, slide, f"slides[{n - 1}].items[{i}].delta", "增减", dp, dbox, 18, 12
                )
                page.items.append(text_item(dp, dbox, ds, t.text, role="delta"))
        self.footer(page, slide, False)
        return page

    def _image_text(self, n: int, slide: ImageTextSlide) -> Page:
        t = self.theme
        page = Page("CONTENT")
        self.title(page, n, slide)
        top, h, half = BODY_TOP, BODY_BOTTOM - BODY_TOP, 420.0
        ix = MX if slide.image_side == "left" else W - MX - half
        tx = W - MX - half if slide.image_side == "left" else MX
        found = self.images.get(slide.image.attachment_id)
        if found is None:
            self.findings.append(
                finding(
                    "bad_image",
                    f"{where(n, slide)}：没有图片附件「{slide.image.attachment_id}」。"
                    "只能用用户上传到这个对话的"
                    "图片附件（PNG / JPEG），写它的附件编号",
                    slide=n,
                    field=f"slides[{n - 1}].image.attachment_id",
                    error=True,
                )
            )
        else:
            data, iw, ih = found
            ratio = min(half / iw, h / ih)
            w2, h2 = iw * ratio, ih * ratio
            self.used_images[slide.image.attachment_id] = data
            page.items.append(
                {
                    "type": "image",
                    "image": slide.image.attachment_id,
                    "x": ix + (half - w2) / 2,
                    "y": top + (h - h2) / 2,
                    "w": w2,
                    "h": h2,
                }
            )
        paras = self.bullet_paras(slide.bullets)
        box = (tx, top, half, h)
        size = self.fitted(n, slide, f"slides[{n - 1}].bullets", "要点", paras, box, 22, MIN_BODY)
        page.items.append(text_item(paras, box, size, t.text))
        self.footer(page, slide, False)
        return page

    def _quote(self, n: int, slide: QuoteSlide) -> Page:
        t = self.theme
        page = Page("CONTENT")
        self.title(page, n, slide)
        page.items.append(
            text_item(
                [Para("“", bold=True)], (MX + 24, 124.0, 80.0, 100.0), 88, t.accent, role="mark"
            )
        )
        paras = [Para(slide.quote)]
        box = (MX + 96, 150.0, 720.0, 230.0)
        size = self.fitted(n, slide, f"slides[{n - 1}].quote", "引言", paras, box, 30, 18)
        page.items.append(text_item(paras, box, size, t.text, role="quote"))
        if slide.author:
            ap = [Para(f"—— {slide.author}", align="right")]
            page.items.append(
                text_item(ap, (MX + 96, 392.0, 720.0, 32.0), 16, t.muted, role="author")
            )
        self.footer(page, slide, False)
        return page

    def _closing(self, n: int, slide: ClosingSlide) -> Page:
        t = self.theme
        page = Page("CLOSING")
        box = TITLE_BOX["CLOSING"]
        paras = [Para(slide.title, bold=True)]
        size = self.fitted(n, slide, f"slides[{n - 1}].title", "标题", paras, box, 40, 28)
        page.items.append(
            text_item(
                paras, box, size, t.dark_text, valign="bottom", placeholder="title", role="title"
            )
        )
        if slide.lines:
            lp = [Para(line) for line in slide.lines]
            lbox = (72.0, 300.0, 816.0, 150.0)
            s = self.fitted(n, slide, f"slides[{n - 1}].lines", "文字", lp, lbox, 20, 14)
            page.items.append(text_item(lp, lbox, s, t.dark_muted, role="lines"))
        page.items.append(
            {
                "type": "shape",
                "shape": "rect",
                "x": 72.0,
                "y": 152.0,
                "w": 56.0,
                "h": 6.0,
                "fill": t.accent,
            }
        )
        self.footer(page, slide, True)
        return page

    def _checks(self) -> None:
        seen: dict[str, int] = {}
        for n, slide in enumerate(self.spec.slides, 1):
            key = slide.title.strip()
            if key in seen and slide.kind not in ("closing",):
                self.findings.append(
                    finding(
                        "duplicate_title",
                        f"第 {n} 页和第 {seen[key]} 页的标题一样（「{key}」）："
                        "每页标题写这一页自己的结论",
                        slide=n,
                        field=f"slides[{n - 1}].title",
                        error=False,
                    )
                )
            seen.setdefault(key, n)
            for name, value in _strings(slide):
                if not value.strip():
                    self.findings.append(
                        finding(
                            "empty_text",
                            f"{where(n, slide)}的 {name} 是空白：删掉这一项，或写上内容",
                            slide=n,
                            field=f"slides[{n - 1}].{name}",
                            error=True,
                        )
                    )
            words = sum(len(v) for _, v in _strings(slide))
            if isinstance(slide, BulletsSlide | TwoColumnSlide) and words > 280:
                self.findings.append(
                    finding(
                        "dense_text",
                        f"{where(n, slide)}有 {words} 个字：一页讲一件事，字多了投影时没人读得完，"
                        "删减或拆页",
                        slide=n,
                        error=False,
                    )
                )
        if len(self.spec.slides) >= 3 and not any(
            s.kind in ("chart", "kpi", "table", "image_text") for s in self.spec.slides
        ):
            self.findings.append(
                finding(
                    "no_visuals",
                    "整份都是文字页：经营类汇报至少放一页图、表或指标卡（数要来自查询）",
                    error=False,
                )
            )


def _strings(slide: Any) -> list[tuple[str, str]]:
    out = [("title", slide.title)]
    for name in ("subtitle", "byline", "caption", "quote", "author", "notes", "source_note"):
        value = getattr(slide, name, None)
        if isinstance(value, str):
            out.append((name, value))
    for name in ("bullets",):
        for i, b in enumerate(getattr(slide, name, None) or []):
            text = b if isinstance(b, str) else b.text
            out.append((f"bullets[{i}]", text))
            if isinstance(b, Bullet):
                out.extend((f"bullets[{i}].sub", s) for s in b.sub)
    if isinstance(slide, TwoColumnSlide):
        for side in ("left", "right"):
            col = getattr(slide, side)
            for i, b in enumerate(col.bullets):
                out.append((f"{side}.bullets[{i}]", b if isinstance(b, str) else b.text))
    if isinstance(slide, ClosingSlide):
        out.extend((f"lines[{i}]", line) for i, line in enumerate(slide.lines))
    return out


def layout(spec: DeckSpec, images: dict[str, tuple[str, int, int]] | None = None) -> Layout:

    return _Builder(spec, images or {}).build()


def blocking(findings: list[Finding]) -> list[Finding]:
    return [f for f in findings if f.severity == "error"]
