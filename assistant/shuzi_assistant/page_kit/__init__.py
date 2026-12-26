from __future__ import annotations

import difflib
import json
import re
from collections.abc import Sequence
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
FRONTEND_COPY = ROOT.parents[2] / "frontend" / "public" / "page-kit"


STYLE_COLORS = ("bg", "surface", "border", "text", "muted", "accent", "positive", "negative")


_SYSTEM = '-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans CJK SC",sans-serif'
SANS = '"Inter","PingFang SC","Microsoft YaHei",' + _SYSTEM
STYLE_DEFAULTS: dict[str, str] = {
    "radius": "12px",
    "gap": "16px",
    "font": SANS,
    "font-number": '"DIN Alternate","Roboto Mono","Inter",' + _SYSTEM,
    "font-heading": "var(--sz-font)",
    "heading-weight": "650",
    "heading-tracking": "0",
    "border-width": "1px",
    "border-style": "solid",
    "shadow": "none",
    "card-bg": "var(--sz-surface)",
    "backdrop": "none",
    "texture": "none",
    "chart-line": "2",
    "chart-smooth": "0.35",
    "chart-area": "0.2",
    "bar-radius": "4",
    "card-pad-y": "var(--sz-gap)",
    "card-pad-x": "calc(var(--sz-gap) * 1.25)",
    "page-top": "32px",
    "page-x": "clamp(16px, 4vw, 48px)",
    "table-pad-y": "8px",
    "table-pad-x": "12px",
    "table-stripe": "var(--sz-surface)",
}
REQUIRED_VARIABLES = frozenset(
    f"--sz-{name}"
    for name in (*STYLE_COLORS, *STYLE_DEFAULTS, *(f"series-{n}" for n in range(1, 9)))
)


FONTS: dict[str, dict[str, Any]] = {
    "noto-serif-sc": {
        "family": "Noto Serif SC",
        "files": {400: "noto-serif-sc-400.woff2", 700: "noto-serif-sc-700.woff2"},
    },
}


DEFAULT_SOURCES: tuple[str, ...] = (
    "cdn.jsdelivr.net",
    "fastly.jsdelivr.net",
    "unpkg.com",
    "cdnjs.cloudflare.com",
    "registry.npmmirror.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
)


@dataclass(frozen=True)
class Lib:
    name: str
    version: str
    file: str
    kind: str
    global_name: str | None

    internal: bool = False

    @property
    def tag(self) -> str:
        return f'<script src="{self.file}"></script>'


@dataclass(frozen=True)
class Style:
    id: str
    name: str
    description: str
    dark: bool
    motion: str
    tags: tuple[str, ...]
    scenarios: tuple[str, ...]
    style_note: str
    layout_note: str
    guidance: str
    tokens: dict[str, Any]
    css: str
    theme: dict[str, Any]

    @property
    def manifest(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "description": self.description,
            "dark": self.dark,
            "motion": self.motion,
            "tags": list(self.tags),
            "scenarios": list(self.scenarios),
            "swatches": [
                self.tokens["bg"],
                self.tokens["accent"],
                *self.tokens["series"][1:3],
            ],
        }


def _font_faces(font_ids: Sequence[str]) -> str:
    out = []
    for font_id in font_ids:
        font = FONTS[font_id]
        for weight, file in font["files"].items():
            out.append(
                f'@font-face{{font-family:"{font["family"]}";'
                f'src:url("/page-kit/fonts/{file}") format("woff2");'
                f"font-weight:{weight};font-style:normal;font-display:swap}}"
            )
    return "\n".join(out) + ("\n" if out else "")


def _prefix_rules(css: str, prefix: str = ":root ") -> str:

    out: list[str] = []
    i = 0
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    while i < len(css):
        brace = css.find("{", i)
        if brace < 0:
            out.append(css[i:])
            break
        head = css[i:brace].strip()
        depth, j = 1, brace + 1
        while depth and j < len(css):
            depth += {"{": 1, "}": -1}.get(css[j], 0)
            j += 1
        body = css[brace + 1 : j - 1]
        if head.startswith("@keyframes") or head.startswith("@font-face"):
            out.append(f"{head}{{{body}}}")
        elif head.startswith("@"):
            out.append(f"{head}{{{_prefix_rules(body, prefix)}}}")
        else:
            selectors = ",".join(prefix + part.strip() for part in head.split(","))
            out.append(f"{selectors}{{{body.strip()}}}")
        i = j
    return "\n".join(part for part in out if part.strip())


def _style_tokens(raw: dict[str, Any]) -> dict[str, Any]:
    tokens = {**STYLE_DEFAULTS, **raw}
    tokens.setdefault("fonts", [])
    return tokens


def _style_css(tokens: dict[str, Any], dark: bool, page: str, components: str) -> str:
    names = [*STYLE_COLORS, *STYLE_DEFAULTS]
    lines = [f"  --sz-{name}: {tokens[name]};" for name in names]
    lines += [f"  --sz-series-{n}: {color};" for n, color in enumerate(tokens["series"], 1)]
    lines.append(f"  color-scheme: {'dark' if dark else 'light'};")
    css = ":root {\n" + "\n".join(lines) + "\n}\n" + _font_faces(tokens["fonts"])
    if page.strip():
        css += page.strip() + "\n"
    if components.strip():
        css += _prefix_rules(components) + "\n"
    return css


def _merge(base: dict[str, Any], extra: dict[str, Any]) -> dict[str, Any]:
    out = dict(base)
    for key, value in extra.items():
        out[key] = (
            _merge(out[key], value)
            if isinstance(value, dict) and isinstance(out.get(key), dict)
            else value
        )
    return out


def _echarts_theme(t: dict[str, Any]) -> dict[str, Any]:

    radius = int(float(t["bar-radius"]))
    smooth = float(t["chart-smooth"])
    axis = {
        "axisLine": {"lineStyle": {"color": t["border"]}},
        "axisTick": {"show": False},
        "axisLabel": {"color": t["muted"]},
        "splitLine": {"lineStyle": {"color": t["border"], "type": "dashed", "opacity": 0.6}},
    }
    return {
        "color": list(t["series"]),
        "backgroundColor": "transparent",
        "textStyle": {"color": t["text"], "fontFamily": t["font"]},
        "title": {"textStyle": {"color": t["text"]}, "subtextStyle": {"color": t["muted"]}},
        "legend": {
            "textStyle": {"color": t["muted"]},
            "icon": "roundRect",
            "itemWidth": 10,
            "itemHeight": 10,
        },
        "tooltip": {
            "backgroundColor": t["surface"],
            "borderColor": t["border"],
            "textStyle": {"color": t["text"]},
            "axisPointer": {"lineStyle": {"color": t["muted"]}},
        },
        "grid": {"left": 8, "right": 16, "top": 36, "bottom": 8, "containLabel": True},
        "categoryAxis": axis,
        "valueAxis": axis,
        "timeAxis": axis,
        "line": {
            "smooth": smooth if smooth > 0 else False,
            "symbol": "circle",
            "symbolSize": 6,
            "showSymbol": False,
            "lineStyle": {"width": float(t["chart-line"])},
        },
        "bar": {"itemStyle": {"borderRadius": [radius, radius, 0, 0]}, "barMaxWidth": 28},
        "pie": {
            "itemStyle": {"borderColor": t["surface"], "borderWidth": 2},
            "label": {"color": t["text"]},
        },
    }


def read_style(folder: Path) -> Style:
    manifest = _json(folder / "manifest.json")
    tokens = _style_tokens(_json(folder / "tokens.json"))
    if len(tokens["series"]) != 8:
        raise ValueError(f"风格 {folder.name} 的系列色要 8 个")
    unknown = [f for f in tokens["fonts"] if f not in FONTS]
    if unknown:
        raise ValueError(f"风格 {folder.name} 用了平台没有托管的字体：{unknown}")

    def text(name: str) -> str:
        path = folder / name
        return path.read_text(encoding="utf-8") if path.exists() else ""

    theme = _echarts_theme(tokens)
    if (folder / "theme.json").exists():
        theme = _merge(theme, _json(folder / "theme.json"))
    return Style(
        id=manifest["id"],
        name=manifest["name"],
        description=manifest["description"],
        dark=manifest["dark"],
        motion=manifest["motion"],
        tags=tuple(manifest["tags"]),
        scenarios=tuple(manifest["scenarios"]),
        style_note=manifest["style_note"],
        layout_note=manifest["layout_note"],
        guidance=manifest["guidance"],
        tokens=tokens,
        css=_style_css(tokens, manifest["dark"], text("page.css"), text("components.css")),
        theme=theme,
    )


@dataclass(frozen=True)
class Template:
    id: str
    kind: str
    name: str
    description: str
    libs: tuple[str, ...]
    styles: str | tuple[str, ...]
    query: dict[str, Any]
    html: str

    method: str = ""
    steps: tuple[str, ...] = ()
    components: tuple[str, ...] = ()

    @property
    def manifest(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "name": self.name,
            "description": self.description,
            "libs": list(self.libs),
            "styles": self.styles if isinstance(self.styles, str) else list(self.styles),
            "query": self.query,
        }


PROP_TYPES = frozenset({"string", "number", "boolean", "enum", "field", "fields", "list"})


@dataclass(frozen=True)
class Component:
    id: str
    version: int
    name: str
    description: str
    libs: tuple[str, ...]
    props: tuple[dict[str, Any], ...]
    query: dict[str, Any]
    runtime: str

    css: str = ""

    example: str = ""

    shared: int = 0

    needs: tuple[tuple[str, ...], ...] = ()

    @property
    def key(self) -> str:
        return f"{self.id}@{self.version}"

    @property
    def manifest(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "version": self.version,
            "name": self.name,
            "description": self.description,
            "libs": list(self.libs),
            "props": list(self.props),
            "query": self.query,
        } | ({"needs": [list(group) for group in self.needs]} if self.needs else {})


def check_props(key: str, props: Sequence[Any]) -> None:

    for prop in props:
        if not isinstance(prop, dict):
            raise ValueError(f"组件 {key} 的参数表里每一项要是对象（name、type、description……）")
        if prop.get("type") not in PROP_TYPES:
            raise ValueError(
                f"组件 {key} 的参数 {prop.get('name')!r} 类型是 {prop.get('type')!r}，"
                f"只认 {sorted(PROP_TYPES)}"
            )
        if prop["type"] == "enum" and not prop.get("enum"):
            raise ValueError(f"组件 {key} 的参数 {prop.get('name')!r} 是 enum 却没有列出取值")
        _check_bounds(key, prop)


def _real(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _check_bounds(key: str, prop: dict[str, Any]) -> None:

    where = f"组件 {key} 的参数 {prop.get('name')!r}"
    kind = prop["type"]
    numeric = [name for name in ("min", "max", "step") if name in prop]
    if numeric and kind != "number":
        raise ValueError(f"{where} 不是数值，不能写 {'、'.join(numeric)}")
    for name in numeric:
        if not _real(prop[name]):
            raise ValueError(f"{where} 的 {name} 要是数字")
    if "min" in prop and "max" in prop and prop["min"] > prop["max"]:
        raise ValueError(f"{where} 的 min 比 max 大")
    if "step" in prop and prop["step"] <= 0:
        raise ValueError(f"{where} 的 step 要大于 0")
    textual = [name for name in ("maxLength", "pattern") if name in prop]
    if textual and kind not in ("string", "list"):
        raise ValueError(f"{where} 不是文字，不能写 {'、'.join(textual)}")
    if "maxLength" in prop and not (
        isinstance(prop["maxLength"], int)
        and not isinstance(prop["maxLength"], bool)
        and prop["maxLength"] > 0
    ):
        raise ValueError(f"{where} 的 maxLength 要是正整数")
    if "pattern" in prop:
        try:
            re.compile(prop["pattern"])
        except (re.error, TypeError) as error:
            raise ValueError(f"{where} 的 pattern 不是合法的正则：{error}") from None
    default = prop.get("default")
    if default in (None, "") or (kind == "list" and default == []):
        return
    problem = bound_problem(prop, default if kind != "list" else ",".join(default))
    if problem:
        raise ValueError(f"{where} 的默认值不合它自己的边界：{problem}")


def _plain(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else str(value)


def bound_problem(prop: dict[str, Any], raw: Any) -> str | None:

    kind = prop["type"]
    if kind == "number":
        try:
            value = float(raw)
        except (TypeError, ValueError):
            return None
        low, high, step = prop.get("min"), prop.get("max"), prop.get("step")
        if low is not None and high is not None and not low <= value <= high:
            return f"超出范围：要在 {_plain(low)}–{_plain(high)} 之间"
        if low is not None and value < low:
            return f"超出范围：要不小于 {_plain(low)}"
        if high is not None and value > high:
            return f"超出范围：要不大于 {_plain(high)}"
        if step:
            ticks = (value - (low or 0)) / step
            if abs(ticks - round(ticks)) > 1e-9:
                return "要是整数" if step == 1 else f"要按 {_plain(step)} 的步长取值"
        return None
    if kind not in ("string", "list"):
        return None
    text = str(raw)
    items = [part.strip() for part in text.split(",") if part.strip()] if kind == "list" else [text]
    limit = prop.get("maxLength")
    pattern = prop.get("pattern")
    for item in items:
        if limit and len(item) > limit:
            what = "每一项" if kind == "list" else ""
            return f"太长（{len(item)} 字）：{what}最多 {limit} 字"
        if pattern and not re.fullmatch(pattern, item):
            hint = prop.get("patternHint") or prop.get("description") or ""
            return f"写法不对（{item}）：{hint}" if kind == "list" else f"写法不对：{hint}"
    return None


def read_component(root: Path, key: str) -> Component:

    component_id, _, version = key.partition("@")
    if not version.isdigit():
        raise ValueError(f"组件要写成“编号@版本”：{key}")
    folder = root / component_id / f"v{version}"
    manifest = _json(folder / "manifest.json")
    if manifest.get("id") != component_id:
        raise ValueError(f"组件 {key} 的清单里 id 是 {manifest.get('id')!r}，应当是 {component_id}")
    props = manifest.get("props")
    if not isinstance(props, list):
        raise ValueError(f"组件 {key} 的清单缺 props（参数表）")

    common = manifest.get("common")
    shared: list[dict[str, Any]] = []
    if common:
        shared = _json(root / "common" / f"{common}.json")
        own = {prop.get("name") for prop in props}
        clash = sorted(prop["name"] for prop in shared if prop["name"] in own)
        if clash:
            raise ValueError(f"组件 {key} 的参数和公共参数重名：{'、'.join(clash)}")
        props = [*props, *shared]
    check_props(key, props)
    needs = manifest.get("needs") or []
    names = {prop["name"] for prop in props}
    for group in needs:
        if not isinstance(group, list) or not group or not set(group) <= names:
            raise ValueError(f"组件 {key} 的 needs 要是参数名的分组，且每个名字都在参数表里")
    return Component(
        id=component_id,
        version=int(version),
        name=manifest["name"],
        description=manifest["description"],
        libs=tuple(manifest["libs"]),
        props=tuple(props),
        query=manifest["query"],
        runtime=(folder / "runtime.js").read_text(encoding="utf-8"),
        css="".join(
            path.read_text(encoding="utf-8")
            for path in sorted(folder.glob("*.css"), key=lambda p: p.name == "style.css")
        ),
        example=(folder / "example.html").read_text(encoding="utf-8").strip(),
        shared=len(shared),
        needs=tuple(tuple(group) for group in needs),
    )


@dataclass(frozen=True)
class Category:
    id: str
    name: str
    components: tuple[str, ...]


@dataclass(frozen=True)
class Kit:
    libs: tuple[Lib, ...]
    styles: tuple[Style, ...]
    templates: tuple[Template, ...]
    base_css: str
    components: tuple[Component, ...] = ()

    core_js: str = ""

    card_props: tuple[dict[str, Any], ...] = ()
    categories: tuple[Category, ...] = ()

    featured: tuple[str, ...] = ()

    def style(self, style_id: str | None) -> Style:

        return next((s for s in self.styles if s.id == style_id), self.styles[0])


def _json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


@cache
def load_kit() -> Kit:
    index = _json(ROOT / "index.json")
    libs = tuple(
        Lib(
            item["name"],
            item["version"],
            item["file"],
            item["kind"],
            item.get("global"),
            item.get("internal", False),
        )
        for item in _json(ROOT / "libs.json")
    )
    styles = [read_style(ROOT / "styles" / style_id) for style_id in index["styles"]]
    templates = []
    for template_id in index["templates"]:
        folder = ROOT / "templates" / template_id
        manifest = _json(folder / "manifest.json")
        only = manifest["styles"]
        templates.append(
            Template(
                id=manifest["id"],
                kind=manifest["kind"],
                name=manifest["name"],
                description=manifest["description"],
                libs=tuple(manifest["libs"]),
                styles=only if isinstance(only, str) else tuple(only),
                query=manifest["query"],
                html=(folder / "template.html").read_text(encoding="utf-8"),
                method=manifest.get("method", ""),
                steps=tuple(manifest.get("steps", ())),
                components=tuple(manifest.get("components", ())),
            )
        )
    components = tuple(
        read_component(ROOT / "components", key) for key in index.get("components", [])
    )
    card_props = _json(ROOT / "components" / "common" / "card.json")
    check_props("card", card_props)
    categories = tuple(
        Category(item["id"], item["name"], tuple(item["components"]))
        for item in index.get("categories", [])
    )
    featured = tuple(index.get("featured", []))
    check_categories(categories, [c.id for c in components], featured)
    return Kit(
        libs,
        tuple(styles),
        tuple(templates),
        (ROOT / "styles" / "base.css").read_text(encoding="utf-8"),
        components,
        (ROOT / "components" / "core.js").read_text(encoding="utf-8"),
        tuple(card_props),
        categories,
        featured,
    )


MINE = Category("mine", "我的组件", ())
TEAM = Category("team", "团队组件", ())


def check_categories(
    categories: Sequence[Category], component_ids: Sequence[str], featured: Sequence[str] = ()
) -> None:

    ids = set(component_ids)
    seen: dict[str, str] = {}
    names = [c.name for c in categories] + [MINE.name, TEAM.name]
    keys = [c.id for c in categories] + [MINE.id, TEAM.id]
    if len(set(names)) != len(names) or len(set(keys)) != len(keys):
        raise ValueError("组件类别的编号 / 名字有重复")
    for category in categories:
        if not category.components:
            raise ValueError(f"组件类别 {category.id} 是空的")
        for component_id in category.components:
            if component_id not in ids:
                raise ValueError(f"组件类别 {category.id} 里的 {component_id} 不是内置组件")
            if component_id in seen:
                raise ValueError(
                    f"组件 {component_id} 同时在类别 {seen[component_id]} 和 {category.id} 里"
                )
            seen[component_id] = category.id
    missing = sorted(ids - set(seen))
    if missing:
        raise ValueError(
            f"这些组件没有类别（登记进 index.json 的 categories）：{'、'.join(missing)}"
        )
    stray = sorted(set(featured) - ids)
    if stray:
        raise ValueError(f"常用组件里有不存在的：{'、'.join(stray)}")


STYLE_IDS: tuple[str, ...] = tuple(_json(ROOT / "index.json")["styles"])
DEFAULT_STYLE = STYLE_IDS[0]

ANALYSIS_IDS: tuple[str, ...] = tuple(t.id for t in load_kit().templates if t.kind == "analysis")


def frontend_files() -> dict[str, str]:

    kit = load_kit()
    files = {
        "index.json": json.dumps(
            {
                "styles": [s.manifest for s in kit.styles],
                "templates": [t.manifest for t in kit.templates],
                "components": [c.manifest for c in kit.components],
                "card": list(kit.card_props),
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n"
    }
    for style in kit.styles:
        files[f"styles/{style.id}.css"] = kit.base_css + style.css
        theme = json.dumps(style.theme, ensure_ascii=False, separators=(",", ":"))
        files[f"styles/{style.id}.js"] = f"window.__shuziTheme={theme};\n"

    card = json.dumps(list(kit.card_props), ensure_ascii=False, separators=(",", ":"))
    files["components/core.js"] = f'{kit.core_js}shuzi.components.schema("card",{card});\n'

    files["components/core.css"] = "".join(component.css for component in kit.components)
    for component in kit.components:
        props = json.dumps(list(component.props), ensure_ascii=False, separators=(",", ":"))
        files[f"components/{component.key}.js"] = (
            f'shuzi.components.schema("{component.key}",{props});\n{component.runtime}'
        )
    return files


def export(*, check: bool, dest: Path = FRONTEND_COPY) -> list[str]:

    wanted = frontend_files()
    have = (
        {
            str(p.relative_to(dest)): p
            for p in dest.rglob("*")
            if p.is_file() and not str(p.relative_to(dest)).startswith("fonts/")
        }
        if dest.exists()
        else {}
    )
    stale = sorted(
        [
            name
            for name, text in wanted.items()
            if name not in have or have[name].read_text(encoding="utf-8") != text
        ]
        + [name for name in have if name not in wanted]
    )
    if check:
        return stale
    for name in have.keys() - wanted.keys():
        have[name].unlink()
    for name, text in wanted.items():
        path = dest / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return stale


KIT_LIMIT = 12_000


PROPS_LIMIT = 20_000

RULES = (
    '整页从页面骨架（templates 里的 columns）起步：根元素写 <html data-style="风格编号">，'
    '图卡放在 <main class="sz-page"> 里的 .sz-grid 里（12 栏，sz-col-1 … sz-col-12 占几栏），'
    '筛选放在它上面的 <div class="sz-filters"> 里；页脚（数据说明、更新时间）写在 .sz-grid 后面的 '
    '<footer class="sz-footer"> 里。',
    "没有明确设计时图卡优先用组件（按 categories 分成指标、趋势与对比、构成与分布、排行与明细表、"
    "分析专用、筛选、布局与说明几类）："
    "一个带属性的标签，画图、取数、加载中 / 空 / 出错都归平台，用组件时**不要为它们写画图脚本**。"
    "组件只是默认效果：用户给了自己的设计（设计稿、品牌规范、明确的版式）而组件做不出来时，照用户的写，可以手写。"
    "先在 common_components（常用组件）里挑；要的图不在里面，按 categories 调 "
    'page_kit(category="类别名") 看那一类的全部组件；挑好后调 page_kit(component="编号,编号") '
    "取参数表和例子，照例子写。",
    '查询写在 <head> 里的 <script type="application/json" id="sz-queries">：'
    '{ 查询名: { "source": "model", "request": cube_query 的参数 } }，'
    '组件用 data-query="查询名" 绑它；'
    "几张图卡可以绑同一个查询（只取一次数）。字段参数写查询里的成员全名（视图.成员），多个用逗号分隔。"
    "排序、取前几名、同比、变化率写在查询里；分箱、分位数、透视合计、指标卡公式组件能在浏览器里算，"
    "但只在查询结果完整（没被截断）时出数。",
    '筛选：请求里筛选的 values、时间维度的 dateRange 可以写成 {"$param": "名字"}，'
    "由 filter@1 / date-range@1（data-param）或图表的点图联动（data-filter-param）写这个参数；"
    "没选时这条筛选不带。被点的那张图自己的查询不要引用它写的参数。",
    '每个组件标签都要 data-card="页面内唯一的编号" 和 data-card-title="标题"。',
    "组件没有的图、或照用户的设计手写：<section data-card data-card-title> 里放它的 <script>，"
    '取数 shuzi.query(请求, {card: "编号"})，画图 shuzi.chart(元素) 再 setOption'
    "（不要自己 echarts.init）；"
    '写法参考 page_kit(template="compare-bar")。颜色、字体、圆角、间距只用 --sz-* 变量和 .sz-* 类，'
    "不要写死色值——否则换风格时这一块不会跟着变。",
    "显示成文字的数字用 shuzi.format.amount / shuzi.format.percent；不要把查到的数值写死在页面里。",
    "组件要的库宿主会自己加；手写的部分用到哪个库就把 libs[].tag 原样贴进 <head>。"
    "此外只能引用管理员允许的来源的脚本 / 样式 / 字体；图片只能内联（data:），页面不能往外发请求。",
)


_ALIASES = {
    "pie": "donut",
    "ring": "donut",
    "doughnut": "donut",
    "share": "donut",
    "line": "trend",
    "area": "trend",
    "timeseries": "trend",
    "column": "bar",
    "rank": "bar",
    "ranking": "bar",
    "mixed": "combo",
    "dual-axis": "combo",
    "metric": "kpi",
    "stat": "kpi",
    "card": "kpi",
    "number": "kpi",
    "metrics": "kpi-group",
    "grid": "table",
    "datatable": "table",
    "detail": "table",
    "select": "filter",
    "dropdown": "filter",
    "search": "filter",
    "date": "date-range",
    "daterange": "date-range",
    "period": "date-range",
    "text": "note",
    "markdown": "note",
    "insight": "note",
    "callout": "note",
    "section": "panel",
    "container": "panel",
    "bridge": "waterfall",
    "bubble": "scatter",
    "heat": "heatmap",
    "matrix": "heatmap",
    "tree": "treemap",
    "box": "boxplot",
    "pivot-table": "pivot",
    "crosstab": "pivot",
    "cross-table": "pivot",
    "stacked": "stack100",
    "percent-stack": "stack100",
    "facet": "small-multiples",
    "trellis": "small-multiples",
    "range": "number-range",
    "slider": "number-range",
    "switch": "toggle",
    "checkbox": "toggle",
    "accordion": "collapse",
    "tab": "tabs",
    "events": "timeline",
    "calendar-heatmap": "calendar",
    "gauge": "progress",
    "goal": "progress",
    "flow": "sankey",
    "distribution": "histogram",
    "spider": "radar",
    "before-after": "dumbbell",
}


def closest_component(name: str, ids: Sequence[str]) -> str | None:

    word = re.sub(r"[-_ ]?charts?$", "", name.strip().lower())
    if _ALIASES.get(word) in ids:
        return _ALIASES[word]
    near = difflib.get_close_matches(word, list(ids), n=1, cutoff=0.5)
    return near[0] if near else None


def _components_for_model(wanted: str, custom: Sequence[Component] = ()) -> dict[str, Any]:

    kit = load_kit()
    everything = [*kit.components, *custom]
    latest: dict[str, Component] = {}
    for item in everything:
        if item.id not in latest or item.version > latest[item.id].version:
            latest[item.id] = item
    by_key = {item.key: item for item in everything}
    chosen: list[Component] = []
    for name in dict.fromkeys(part.strip() for part in wanted.split(",") if part.strip()):
        found = by_key.get(name) or (latest.get(name) if "@" not in name else None)
        if found is None:
            component_id = name.partition("@")[0]
            if component_id in latest:
                have = "、".join(k for k in by_key if k.startswith(f"{component_id}@"))
                raise ValueError(f"没有 {name} 这个版本。可用的是 {have}")
            near = closest_component(component_id, list(latest))
            hint = f"你要的多半是 {near}；" if near else ""
            raise ValueError(
                f"没有叫「{name}」的组件。{hint}可用的有：{'、'.join(by_key)}。"
                "组件没有的图手写（见 rules）"
            )
        chosen.append(found)
    out: dict[str, Any] = {"components": []}
    charts = [item for item in chosen if item.shared]
    if charts:
        first = charts[0]
        out["chart_props"] = [_brief(p) for p in first.props[len(first.props) - first.shared :]]
        out["chart_props_note"] = (
            "chart 为 true 的组件都有这些参数（都写成 data-名字），各组件里不再重复"
        )

    for position, item in enumerate(chosen):
        room = PROPS_LIMIT - 120 * (len(chosen) - position - 1)
        entry: dict[str, Any] = {
            "key": item.key,
            "name": item.name,
            "description": item.description,
            "query": item.query,
            "chart": bool(item.shared),
            "props": [_brief(p) for p in item.props[: len(item.props) - item.shared]],
            "more": f'例子放不下了，要用时单独调 page_kit(component="{item.key}")',
        }
        out["components"].append(entry)
        if len(json.dumps(out, ensure_ascii=False)) > room:
            out["components"][-1] = {
                "key": item.key,
                "name": item.name,
                "more": f'一次要的太多，这个放不下了：单独调 page_kit(component="{item.key}")',
            }
    for entry, item in zip(out["components"], chosen, strict=True):
        if "props" not in entry:
            continue
        with_example = {k: v for k, v in entry.items() if k != "more"} | {"example": item.example}
        grown = len(json.dumps(with_example, ensure_ascii=False)) - len(
            json.dumps(entry, ensure_ascii=False)
        )
        if len(json.dumps(out, ensure_ascii=False)) + grown <= KIT_LIMIT:
            del entry["more"]
            entry["example"] = item.example
    return out


def _brief(prop: dict[str, Any]) -> dict[str, Any]:

    return {
        key: value
        for key, value in prop.items()
        if key not in ("label", "pattern", "patternHint") and value not in (None, "", False)
    }


def _brief_component(item: Component) -> dict[str, Any]:

    brief: dict[str, Any] = {
        "key": item.key,
        "name": f"{item.name}：{re.split(r'[。；：]', item.description)[0][:48]}",
    }
    if item.shared:
        brief["chart"] = True

    return brief | {
        "props": ",".join(
            p["name"] + ("*" if p.get("required") else "")
            for p in item.props[: len(item.props) - item.shared]
            if p["name"] != "description"
        ),
    }


def _latest_versions(items: Sequence[Component]) -> list[Component]:
    latest: dict[str, Component] = {}
    for item in items:
        if item.id not in latest or item.version > latest[item.id].version:
            latest[item.id] = item
    return sorted(latest.values(), key=lambda c: c.id)


def _style_for_model(style: Style, *, detailed: bool) -> dict[str, Any]:

    names = ",".join(sorted(v.removeprefix("--sz-") for v in REQUIRED_VARIABLES))
    out: dict[str, Any] = {"id": style.id, "variables": f"--sz-{{{names}}}"}
    if detailed:
        out.update(
            name=style.name,
            dark=style.dark,
            style_note=style.style_note,
            layout_note=style.layout_note,
            guidance=style.guidance,
        )
    return out


DIRECTORY_LIMIT = 8_000


_CATEGORY_WORDS = {
    "metric": (
        "metric",
        "metrics",
        "indicator",
        "indicators",
        "stat",
        "stats",
        "number",
        "numbers",
    ),
    "trend": ("trend", "trends", "comparison", "compare", "time", "timeseries"),
    "composition": ("composition", "distribution", "share", "structure", "part", "parts"),
    "table": ("table", "tables", "rank", "ranking", "list", "detail", "details"),
    "analysis": ("analysis", "analytics", "analytic", "special", "specialized"),
    "filter": ("filter", "filters", "control", "controls"),
    "layout": ("layout", "text", "notes", "container", "containers", "description"),
    "mine": ("mine", "my", "custom", "personal", "own"),
    "team": ("team", "shared"),
}
_CJK_RUN = re.compile(r"[\u4e00-\u9fff]+")
_WORD_RUN = re.compile(r"[a-z0-9]+")


def _norm(text: str) -> str:

    out = re.sub(r"[\s与和及&/_\-·.（）()「」\"'“”]+|\band\b", "", text.strip().lower())
    return re.sub(r"(类别|类|组件|图表)$", "", out)


def _category_of(
    asked: str, categories: Sequence[Category], owner: dict[str, str]
) -> tuple[Category, str | None]:

    by_id = {c.id: c for c in categories}
    raw = asked.strip()
    for c in categories:
        if raw in (c.id, c.name):
            return c, None
    word = _norm(raw)
    for c in categories:
        if word in (_norm(c.id), _norm(c.name)):
            return c, f"「{raw}」按类别「{c.name}」处理"

    component_id = raw.lower().partition("@")[0].strip()
    meant = component_id if component_id in owner else closest_alias(component_id, owner)
    if meant is not None and owner[meant] in by_id:
        c = by_id[owner[meant]]
        return c, (
            f"「{raw}」是组件名，它在「{c.name}」类，下面列的是这一类；"
            f'要它的参数表用 page_kit(component="{meant}")'
        )

    words = _WORD_RUN.findall(raw.lower())
    pieces = _CJK_RUN.findall(raw)
    scores: dict[str, int] = {}
    for c in categories:
        name = _norm(c.name)
        score = sum(w in _CATEGORY_WORDS.get(c.id, ()) or w == c.id for w in words)
        score += sum(len(p) >= 2 and (p in name or _norm(p) in name) for p in pieces)
        if score:
            scores[c.id] = score
    if scores:
        best = max(scores.values())
        top = [cid for cid, score in scores.items() if score == best]
        if len(top) == 1:
            c = by_id[top[0]]
            return c, f"「{raw}」按类别「{c.name}」处理"
        names = "、".join(by_id[cid].name for cid in top)
        raise ValueError(
            f"「{raw}」对得上不止一个类别（{names}），写其中一个的名字。{_category_choices(categories)}"
        )
    raise ValueError(f"没有叫「{raw}」的组件类别。{_category_choices(categories)}")


def closest_alias(name: str, owner: dict[str, str]) -> str | None:

    word = re.sub(r"[-_ ]?charts?$", "", name)
    meant = _ALIASES.get(word)
    return meant if meant in owner else None


def _category_choices(categories: Sequence[Category]) -> str:
    listed = "、".join(f"{c.name}（{c.id}）" for c in categories)
    return f'可选的类别：{listed}。要某个组件的参数表用 page_kit(component="编号")'


def _fit_components(items: Sequence[Component], room: int) -> list[dict[str, Any]]:

    full = [_brief_component(item) for item in items]
    if len(json.dumps(full, ensure_ascii=False)) <= room:
        return full
    short: list[dict[str, Any]] = [{"key": item.key, "name": item.name} for item in items]
    while len(json.dumps(short, ensure_ascii=False)) > room - 80 and len(short) > 1:
        short.pop()
    if len(short) < len(items):
        short.append(
            {
                "more": f"这一类还有 {len(items) - len(short)} 个放不下，"
                "按编号直接取：page_kit(component=…)"
            }
        )
    return short


def _categories_for_model(
    wanted: str,
    categories: Sequence[Category],
    members: dict[str, list[Component]],
    owner: dict[str, str],
) -> dict[str, Any]:

    chosen: list[Category] = []
    notes: list[str] = []
    for part in re.split(r"[,，;；、]", wanted):
        if not part.strip():
            continue
        found, note = _category_of(part, categories, owner)
        if found not in chosen:
            chosen.append(found)
        if note:
            notes.append(note)
    if not chosen:
        raise ValueError(f"category 是空的。{_category_choices(categories)}")
    out: dict[str, Any] = {
        "next": '挑好组件后调 page_kit(component="编号,编号") 取参数表和例子，照例子写',
    }
    if notes:
        out["notes"] = notes
    charts = [item for c in chosen for item in members[c.id] if item.shared]
    if charts:
        first = charts[0]
        out["chart_props"] = [p["name"] for p in first.props[len(first.props) - first.shared :]]
    out["categories"] = []
    for position, c in enumerate(chosen):
        room = KIT_LIMIT - len(json.dumps(out, ensure_ascii=False)) - 600 * (len(chosen) - position)
        out["categories"].append(
            {"id": c.id, "name": c.name, "components": _fit_components(members[c.id], room)}
        )
    return out


def kit_for_model(
    style: str | None = None,
    template: str | None = None,
    component: str | None = None,
    category: str | None = None,
    *,
    mine: Sequence[Component] = (),
    team: Sequence[Component] = (),
) -> dict[str, Any]:

    kit = load_kit()
    if style is not None and style not in STYLE_IDS:
        known = "、".join(f"{s.id}（{s.name}）" for s in kit.styles)
        raise ValueError(f"没有编号是「{style}」的风格。可用的有：{known}")
    if component:
        return _components_for_model(component, [*team, *mine])
    by_component = {c.id: c for c in kit.components}
    members: dict[str, list[Component]] = {
        c.id: [by_component[i] for i in c.components] for c in kit.categories
    }
    categories = list(kit.categories)
    owner = {i: c.id for c in kit.categories for i in c.components}
    for extra, items in ((MINE, mine), (TEAM, team)):
        if items:
            categories.append(extra)
            members[extra.id] = _latest_versions(items)
            owner.update({item.id: extra.id for item in members[extra.id]})
    if category:
        return _categories_for_model(category, categories, members, owner)
    by_id = {t.id: t for t in kit.templates}
    if template is not None and template not in by_id:
        raise ValueError(
            f"没有编号是「{template}」的模板。可用的有：{'、'.join(by_id)}。"
            '标准图卡不用模板，用组件：page_kit(component="编号")'
        )
    chosen = kit.style(style)
    out: dict[str, Any] = {
        "libs": [
            {"name": lib.name, "version": lib.version, "tag": lib.tag, "global": lib.global_name}
            for lib in kit.libs
            if not lib.internal
        ],
        "styles": "｜".join(f"{s.id} {s.name}" for s in kit.styles),
        "style": _style_for_model(chosen, detailed=style is not None),
        "rules": list(RULES),
        "templates": [
            {
                "id": item.id,
                "kind": item.kind,
                "name": item.name,
                "description": item.description,
                "libs": list(item.libs),
                "query": item.query,
                "html": item.html,
                **(
                    {
                        "method": item.method,
                        "steps": list(item.steps),
                        "components": list(item.components),
                    }
                    if item.kind == "analysis"
                    else {}
                ),
            }
            for item in kit.templates
            if (item.id == template if template else item.kind == "page")
        ],
    }
    if template is None:
        out["analysis"] = [
            {"id": item.id, "name": item.name, "description": item.description}
            for item in kit.templates
            if item.kind == "analysis"
        ]
        shared = next((c for c in kit.components if c.shared), None)
        if shared:
            out["chart_props"] = [
                p["name"] for p in shared.props[len(shared.props) - shared.shared :]
            ]

        out["categories"] = [
            f"{c.name}（{c.id}，{len(members[c.id])} 个）："
            + "、".join(item.id for item in members[c.id][:4])
            + ("…" if len(members[c.id]) > 4 else "")
            for c in categories
        ]
        out["common_components"] = [
            _brief_component(by_component[i]) for i in kit.featured if i in by_component
        ]
        out["components_note"] = (
            '这里只列常用组件。要的图不在里面：page_kit(category="类别名") 列出那一类的全部组件'
            '（几类用逗号分隔）；挑好后 page_kit(component="编号,编号") 取参数表和例子'
        )
    return out


_LOADING_TAG = re.compile(
    r"<(script|link|img|iframe|frame|source|video|audio|embed|object|track|input)\b([^>]*)>",
    re.IGNORECASE,
)
_ADDRESS_ATTR = re.compile(
    r"""(?:^|\s)(src|href|data|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""",
    re.IGNORECASE,
)
_CSS_URL = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)""", re.IGNORECASE)
_CSS_IMPORT = re.compile(r"""@import\s+(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)
_FONT_FILE = re.compile(r"\.(woff2?|ttf|otf)([?#].*)?$", re.IGNORECASE)

_CODE_TAGS = frozenset({"script", "link"})


def _hosted(address: str) -> bool:
    return address.startswith(("/page-libs/", "/page-kit/"))


def _inline(address: str) -> bool:
    return address.lower().startswith(("data:", "blob:")) or address.startswith("#")


def _trusted(address: str, sources: Sequence[str]) -> bool:
    return any(address.startswith(f"https://{host}/") for host in sources)


def external_problems(html: str, sources: Sequence[str]) -> list[str]:

    bad: list[str] = []
    for tag in _LOADING_TAG.finditer(html):
        name = tag.group(1).lower()
        for attr in _ADDRESS_ATTR.finditer(tag.group(2)):
            address = next(v for v in attr.group(2, 3, 4) if v is not None).strip()
            if not address or _inline(address):
                continue
            if name in _CODE_TAGS and (_hosted(address) or _trusted(address, sources)):
                continue
            bad.append(address)
    for match in _CSS_URL.finditer(html):
        address = next(v for v in match.groups() if v is not None).strip()
        font = _FONT_FILE.search(address) and (_hosted(address) or _trusted(address, sources))
        if address and not _inline(address) and not font:
            bad.append(address)
    for match in _CSS_IMPORT.finditer(html):
        address = next(v for v in match.groups() if v is not None).strip()
        if not (_hosted(address) or _trusted(address, sources)):
            bad.append(address)
    allowed = "、".join(sources) if sources else "（管理员没有配置，现在没有可信来源）"
    return [
        f"不能引用 {address}：页面只能用 page_kit 列出的库，"
        f"或这些来源的脚本 / 样式 / 字体：{allowed}（图片只能用 data: 内联）"
        for address in dict.fromkeys(bad)
    ]


_ROOT = re.compile(r"<html\b[^>]*>", re.IGNORECASE)
_STYLE_ATTR = re.compile(r"""\s*\bdata-style\s*=\s*(?:"([^"]*)"|'([^']*)')""", re.IGNORECASE)


def style_of(html: str) -> str | None:

    root = _ROOT.search(html)
    declared = _STYLE_ATTR.search(root.group(0)) if root else None
    return (declared.group(1) or declared.group(2) or None) if declared else None


def set_style(html: str, style: str) -> str:

    root = _ROOT.search(html)
    if root is None:
        return f'<html data-style="{style}">{html}'
    tag = root.group(0)
    bare = _STYLE_ATTR.sub("", tag, count=1)
    replaced = f'{bare[:-1].rstrip()} data-style="{style}">'
    if _STYLE_ATTR.search(tag):
        replaced = _STYLE_ATTR.sub(f' data-style="{style}"', tag, count=1)
    return html[: root.start()] + replaced + html[root.end() :]
