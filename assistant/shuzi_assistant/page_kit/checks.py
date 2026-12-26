from __future__ import annotations

import html as html_lib
import json
import re
from collections.abc import Iterable
from html.parser import HTMLParser
from typing import Any

from shuzi_assistant.page_kit import (
    REQUIRED_VARIABLES,
    Component,
    bound_problem,
    closest_component,
    load_kit,
)
from shuzi_assistant.page_kit.formula import FormulaError, fields, parse

_TAG = re.compile(
    r"<([a-zA-Z][\w-]*)((?:\s+[^\s\"'>/=]+(?:\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s\"'>]+))?)*)\s*/?>"
)
_ATTR = re.compile(r"\s+([^\s\"'>/=]+)(?:\s*=\s*(?:\"([^\"]*)\"|'([^']*)'|([^\s\"'>]+)))?")

_RAW = re.compile(r"<(script|style)\b[^>]*>.*?</\1\s*>", re.IGNORECASE | re.DOTALL)
_QUERIES = re.compile(
    r"<script\b[^>]*\bid\s*=\s*[\"']sz-queries[\"'][^>]*>(.*?)</script\s*>",
    re.IGNORECASE | re.DOTALL,
)

_WRAPPED_PARAM = re.compile(
    r'("(values|dateRange)"\s*:\s*)\[\s*(\{\s*"\$param"\s*:\s*("[^"\\]*")\s*\})\s*\]'
)


def _attrs(text: str) -> dict[str, str]:

    return {
        m[1].lower(): html_lib.unescape(next((v for v in m.groups()[1:] if v is not None), ""))
        for m in _ATTR.finditer(text)
    }


def _set(tag: str, name: str, value: str) -> str:

    return re.sub(
        rf"({re.escape(name)}\s*=\s*)(\"[^\"]*\"|'[^']*'|[^\s\"'>]+)",
        lambda m: f'{m[1]}"{value}"',
        tag,
        count=1,
    )


def _tags(html: str) -> list[tuple[re.Match[str], dict[str, str]]]:

    masked = _RAW.sub(lambda m: " " * len(m[0]), html)
    return [(m, _attrs(m[2])) for m in _TAG.finditer(masked)]


_DEFINITION = re.compile(
    r"<script\b([^>]*\bdata-sz-component\s*=\s*\"[^\"]*\"[^>]*)>(.*?)</script\s*>",
    re.IGNORECASE | re.DOTALL,
)
_SCHEMA_CALL = re.compile(r'^shuzi\.components\.schema\("([^"]+)",')


def embedded_components(html: str) -> list[Component]:

    out: list[Component] = []
    for match in _DEFINITION.finditer(html):
        attrs = _attrs(" " + match[1])
        key = attrs.get("data-sz-component", "")
        call = _SCHEMA_CALL.match(match[2])
        component_id, _, version = key.partition("@")
        if not call or call[1] != key or not version.isdigit():
            continue
        try:
            props, end = json.JSONDecoder().raw_decode(match[2], call.end())
        except ValueError:
            continue
        if not isinstance(props, list):
            continue
        out.append(
            Component(
                id=component_id,
                version=int(version),
                name=html_lib.unescape(attrs.get("data-name", "")) or key,
                description="",
                libs=tuple(x for x in attrs.get("data-libs", "").split(",") if x),
                props=tuple(p for p in props if isinstance(p, dict)),
                query={},
                runtime=match[2][end:].lstrip(");\n"),
            )
        )
    return out


def _versions(html: str = "", custom: Iterable[Component] = ()) -> dict[str, dict[int, Component]]:

    out: dict[str, dict[int, Component]] = {}
    for component in [*load_kit().components, *embedded_components(html), *custom]:
        out.setdefault(component.id, {})[component.version] = component
    return out


def normalize_components(html: str, custom: Iterable[Component] = ()) -> tuple[str, list[str]]:

    known = _versions(html, custom)
    notes: list[str] = []
    declared = _QUERIES.search(html)
    if declared:
        for _, key, _, param in _WRAPPED_PARAM.findall(declared[1]):
            notes.append(
                f'{key} 要直接写成 {{"$param": {param}}}，外面不套数组（已去掉多的那一层）'
            )
        unwrapped = _WRAPPED_PARAM.sub(r"\1\3", declared[1])
        html = html[: declared.start(1)] + unwrapped + html[declared.end(1) :]
    pieces: list[str] = []
    last = 0
    for match, attrs in _tags(html):
        key = attrs.get("data-sz")
        if key is None:
            continue
        tag = match[0]
        component_id, _, version = key.partition("@")
        if not version and component_id in known:
            latest = max(known[component_id])
            tag = _set(tag, "data-sz", f"{component_id}@{latest}")
            notes.append(f"组件 {component_id} 没写版本，已补成 {component_id}@{latest}")
            version = str(latest)
        component = known.get(component_id, {}).get(int(version)) if version.isdigit() else None
        for prop in component.props if component else ():
            if prop["type"] not in ("fields", "list"):
                continue
            name = f"data-{prop['name']}"
            raw = attrs.get(name, "").strip()
            if not raw.startswith("["):
                continue
            try:
                items = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(items, list) or not all(isinstance(i, str) for i in items):
                continue
            joined = ",".join(items)
            tag = _set(tag, name, joined)
            notes.append(f"{name} 要写成逗号分隔（已从 JSON 数组改成 {joined}）")
        if tag != match[0]:
            pieces.append(html[last : match.start()] + tag)
            last = match.end()
    return ("".join(pieces) + html[last:], notes) if pieces else (html, notes)


def _put(tag: str, name: str, value: str | None) -> str:

    found = re.search(
        rf"\s+{re.escape(name)}(?![\w-])(?:\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s\"'>]+))?", tag
    )
    if not value:
        return tag[: found.start()] + tag[found.end() :] if found else tag
    written = f' {name}="{html_lib.escape(value, quote=True)}"'
    if found:
        return tag[: found.start()] + written + tag[found.end() :]
    end = len(tag) - (2 if tag.endswith("/>") else 1)
    return tag[:end].rstrip() + written + tag[end:]


_COL = re.compile(r"sz-col-\d{1,2}")


def set_card_props(
    html: str,
    card: str,
    changes: dict[str, str | None],
    custom: Iterable[Component] = (),
) -> tuple[str, str, list[str]]:

    known = _versions(html, custom)
    for match, attrs in _tags(html):
        if attrs.get("data-card") != card:
            continue
        key = attrs.get("data-sz")
        if not key:
            raise ValueError(f"图卡 {card} 不是组件（是手写的），它的内容请让助手改")
        component_id, _, version = key.partition("@")
        component = known.get(component_id, {}).get(int(version)) if version.isdigit() else None
        if component is None:
            raise ValueError(f"平台没有 {key} 这个组件，改不了它的参数")
        labels = {
            prop["name"]: prop.get("label") or prop["name"]
            for prop in [*component.props, *load_kit().card_props]
        }
        tag = match[0]
        changed: list[str] = []
        for name, value in changes.items():
            before = tag
            if name == "col":
                if value and not (value.isdigit() and 1 <= int(value) <= 12):
                    raise ValueError("宽度要写 1–12（占十二栏里的几栏）")
                classes = [c for c in attrs.get("class", "").split() if not _COL.fullmatch(c)]
                tag = _put(
                    tag, "class", " ".join([*classes, f"sz-col-{int(value)}"] if value else classes)
                )
                label = "宽度"
            elif name == "card-title":
                tag, label = _put(tag, "data-card-title", value), "标题"
            elif name in labels:
                tag, label = _put(tag, f"data-{name}", value), labels[name]
            else:
                raise ValueError(f"{key} 没有 {name} 这个参数。它的参数：{'、'.join(labels)}")
            if tag != before:
                changed.append(label)
        title = attrs.get("data-card-title") or card
        return html[: match.start()] + tag + html[match.end() :], title, changed
    raise ValueError(f"页面里没有编号是 {card} 的图卡")


def _params(node: Any) -> list[str]:
    if isinstance(node, dict):
        if isinstance(node.get("$param"), str):
            return [node["$param"]]
        return [name for value in node.values() for name in _params(value)]
    if isinstance(node, list):
        return [name for value in node for name in _params(value)]
    return []


def _unreplaced(request: dict[str, Any]) -> list[str]:

    def rest(node: Any, key: str) -> Any:
        if not isinstance(node, dict):
            return node
        for group in ("and", "or"):
            if isinstance(node.get(group), list):
                return {**node, group: [rest(child, key) for child in node[group]]}
        value = node.get(key)
        replaced = isinstance(value, dict) and isinstance(value.get("$param"), str)
        return {k: v for k, v in node.items() if k != key} if replaced else node

    query = request.get("query")
    if isinstance(query, dict):
        query = dict(query)
        for name, key in (("filters", "values"), ("timeDimensions", "dateRange")):
            if isinstance(query.get(name), list):
                query[name] = [rest(item, key) for item in query[name]]
    return _params({**request, "query": query})


def _members(request: dict[str, Any]) -> list[str]:

    query: dict[str, Any] = request["query"] if isinstance(request.get("query"), dict) else {}
    out = [
        m for key in ("measures", "dimensions") for m in query.get(key) or [] if isinstance(m, str)
    ]
    for time in query.get("timeDimensions") or []:
        if isinstance(time, dict) and isinstance(time.get("dimension"), str):
            out.append(time["dimension"])
            if time.get("granularity"):
                out.append(f"{time['dimension']}.{time['granularity']}")

    overlay: dict[str, Any] = request["overlay"] if isinstance(request.get("overlay"), dict) else {}
    view = request.get("view")
    for group in ("measures", "bins", "calculations"):
        for item in overlay.get(group) or []:
            if isinstance(item, dict) and isinstance(item.get("name"), str) and view:
                out.append(f"{view}.{item['name']}")
    post: dict[str, Any] = request["post"] if isinstance(request.get("post"), dict) else {}
    for item in post.get("calculations") or []:
        if isinstance(item, dict) and isinstance(item.get("name"), str):
            out.append(item["name"])
    return out


def _closest(word: str, options: list[str]) -> str:
    near = closest_component(word, options)
    return f"你要的多半是 {near}；" if near else ""


_RANGE_UNITS = {
    "quarter": (r"\d{4}Q[1-4]", "2026Q3"),
    "month": (r"\d{4}-(?:0[1-9]|1[0-2])", "2026-10"),
    "date": (r"\d{4}-\d{2}-\d{2}", "2026-10-31"),
    "hour": (r"\d{4}-\d{2}-\d{2}T\d{2}", "2026-10-31T09"),
    "datetime": (r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", "2026-10-31T09:30"),
}


def _range_problems(where: str, attrs: dict[str, str]) -> list[str]:

    precision = attrs.get("data-precision") or "date"
    if precision not in _RANGE_UNITS:
        return []
    unit, sample = _RANGE_UNITS[precision]
    out = []
    if attrs.get("data-end-param") and not attrs.get("data-max"):
        out.append(
            f"{where} 写了 data-end-param 却没写 data-max：选“不限”时期末参数取 max 那一期，"
            "没有 max 就是空的，引用它的存量卡片（余额、出租率）会把所有期加起来。"
            f"补上 data-max（如 {sample}）"
        )
    for name, pair in (("data-range", True), ("data-min", False), ("data-max", False)):
        value = attrs.get(name)
        if not value:
            continue
        if not re.fullmatch(f"(?:{unit})~(?:{unit})" if pair else unit, value):
            example = f"{sample}~{sample}" if pair else sample
            out.append(
                f'{where} 的 {name}="{value}" 和精度 {precision} 的写法对不上：'
                f"要写成 {example} 这样"
            )
    return out


_SCRIPT = re.compile(r"<script\b([^>]*)>(.*?)</script\s*>", re.IGNORECASE | re.DOTALL)

_VAR_USE = re.compile(r"var\(\s*(--sz-[\w-]+)\s*([,)])")

_PARAM_KEY = re.compile(r"""(?:["']\$param["']|(?<![\w$])\$param)\s*:""")
_VAR_DEF = re.compile(r"(--sz-[\w-]+)\s*:")
_ECHARTS_USE = re.compile(r"\bshuzi\.chart\s*\(|\becharts\s*\.\s*init\s*\(")

_JS_TYPES = {
    *("", "module", "text/jscript", "text/livescript"),
    *(
        f"{a}/{x}{b}script"
        for a in ("text", "application")
        for x in ("", "x-")
        for b in ("java", "ecma")
    ),
    *(f"text/javascript1.{n}" for n in range(6)),
}


def _closed(html: str, start: int, end: int) -> bool:

    name = re.match(r"<([a-zA-Z][\w-]*)", html[start:])
    if not name:
        return False
    tag = re.compile(rf"<(/?){name[1]}\b[^>]*>", re.IGNORECASE)
    depth = 0
    for m in tag.finditer(_RAW.sub(lambda r: " " * len(r[0]), html[start:end])):
        depth += -1 if m[1] else 1
        if depth == 0:
            return True
    return False


def _card_of(html: str, cards: list[tuple[int, str]], at: int) -> str | None:

    inside = (c for start, c in reversed(cards) if start < at and not _closed(html, start, at))
    return next(inside, None)


def handwritten_cards(html: str) -> list[dict[str, str]]:

    tags = [(m.start(), a) for m, a in _tags(html) if a.get("data-card") and "data-sz" not in a]
    cards = [(start, a["data-card"]) for start, a in tags]
    with_script = {_card_of(html, cards, m.start()) for m in _SCRIPT.finditer(html)}
    return [a for _, a in tags if a["data-card"] in with_script]


class _HandwrittenPage(HTMLParser):
    def __init__(self, html: str) -> None:
        super().__init__()
        self.runs = False
        self.echarts = False
        self.scripts: list[tuple[str, str]] = []
        self.places: list[str] = []
        self._open: list[tuple[str, str]] = []
        self._empty = ""
        self._reading = False
        self.feed(html)
        self.close()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        a = {name: value or "" for name, value in attrs}
        card = self._open[-1][1] if self._open else ""
        if "data-sz" in a:
            self.echarts = self.echarts or any(
                c.key == a["data-sz"] and "echarts" in c.libs for c in load_kit().components
            )
            card = ""
        elif a.get("data-card"):
            card = a["data-card"]
        self._open.append((tag, card))
        self._empty = ""
        if any(name in ("textarea", "template") for name, _ in self._open):
            return
        self.runs = self.runs or any(name.startswith("on") for name in a)
        if tag == "script":
            self._reading = a.get("type", "").strip().lower() in _JS_TYPES
            if self._reading:
                self.runs = True
                self.echarts = self.echarts or "echarts" in a.get("src", "").lower()
        elif tag == "canvas" and card:
            self.places.append(card)
        elif "sz-chart" in a.get("class", "").split():
            self._empty = card

    def handle_data(self, data: str) -> None:
        if self._reading:
            self.scripts.append((self._open[-1][1], data))
        elif data.strip():
            self._empty = ""

    def handle_endtag(self, tag: str) -> None:
        self._reading = False
        if self._empty:
            self.places.append(self._empty)
            self._empty = ""
        for i in range(len(self._open) - 1, -1, -1):
            if self._open[i][0] == tag:
                del self._open[i:]
                break


def handwritten_hints(html: str) -> list[str]:

    page = _HandwrittenPage(html)
    out: list[str] = []
    used = dict.fromkeys(card for card, code in page.scripts if _ECHARTS_USE.search(code))
    if used and not page.echarts:
        where = "、".join(f"图卡 {card} 的脚本" if card else "图卡外的脚本" for card in used)
        tag = next(lib.tag for lib in load_kit().libs if lib.name == "echarts")
        out.append(
            f"{where}里有 shuzi.chart / echarts.init，没看到加载 ECharts 的标签："
            f"如果确实在画图、又没有用别的方式加载它，就在 <head> 里加上 {tag}；"
            "只是说明文字、注释，或已经动态加载的，不用改"
        )
    if page.places and not page.runs:
        where = "、".join(dict.fromkeys(page.places))
        out.append(
            f"图卡 {where} 里有空的画图位置，整页没看到会执行的脚本："
            "如果确实要在这里画图，就加上画它的 <script> 或改用组件；只是示例或留白的，不用改"
        )
    return out


def handwritten_problems(html: str) -> list[str]:

    out: list[str] = []
    cards = [(m.start(), a["data-card"]) for m, a in _tags(html) if a.get("data-card")]
    for match in _SCRIPT.finditer(html):
        attrs = _attrs(" " + match[1])
        if attrs.get("type", "").lower() == "application/json" or "data-sz-component" in attrs:
            continue
        if not _PARAM_KEY.search(match[2]):
            continue
        card = _card_of(html, cards, match.start())
        where = f"图卡 {card} 的脚本" if card else "页面里的脚本"
        out.append(
            f'{where}里写了 {{"$param": …}}：占位参数只在 <script type="application/json" '
            'id="sz-queries"> 声明的查询里由组件替换，手写的 shuzi.query 会原样发出去，'
            "接口判“请求参数不合法”、图卡空白。把查询声明进 sz-queries 用组件画，"
            "或在脚本里把取值直接写进 values"
        )
    defined = REQUIRED_VARIABLES | set(_VAR_DEF.findall(html))
    missing = sorted(
        {name for name, end in _VAR_USE.findall(html) if end == ")" and name not in defined}
    )
    if missing:
        out.append(
            f"页面用了风格里没有的变量 {'、'.join(missing)}：取不到值，颜色 / 尺寸整个失效"
            f"（柱子透明、文字没颜色）。风格提供的有：{'、'.join(sorted(REQUIRED_VARIABLES))}；"
            "或者写成 var(--sz-…, #RRGGBB) 带一个兜底值"
        )
    return out


def component_problems(html: str, custom: Iterable[Component] = ()) -> list[str]:

    tags = _tags(html)
    hosts = [(m, a) for m, a in tags if "data-sz" in a]
    handwritten = handwritten_problems(html)
    if not hosts:
        return handwritten
    declared = _QUERIES.search(html)
    queries: dict[str, Any] = {}
    if declared:
        try:
            parsed = json.loads(declared[1])
            if not isinstance(parsed, dict):
                raise ValueError("要写成 { 查询名: {source, request} }")
            queries = parsed
        except ValueError as error:
            return [
                f'<script type="application/json" id="sz-queries"> 里不是合法的 JSON（{error}）。'
                '它要是一个对象：{ 查询名: { "source": "model", "request": cube_query 的参数 } }'
            ]
    problems: list[str] = list(handwritten)
    for name, declaration in queries.items():
        if not isinstance(declaration, dict) or not isinstance(declaration.get("request"), dict):
            problems.append(
                f"sz-queries 里的查询 {name} 缺 request（cube_query 的参数：model_id、view、query）"
            )
        elif declaration.get("source", "model") != "model":
            problems.append(f"sz-queries 里的查询 {name} 的 source 只能是 model")

    known = _versions(html, custom)
    all_ids = sorted(known)
    seen: dict[str, int] = {}
    for _, attrs in tags:
        if attrs.get("data-card"):
            seen[attrs["data-card"]] = seen.get(attrs["data-card"], 0) + 1
    for card, count in seen.items():
        if count > 1:
            problems.append(f'data-card="{card}" 出现了 {count} 次：图卡编号在页面里要唯一')

    writers: set[str] = set()
    written: list[tuple[str, str, str, str]] = []
    uses: list[tuple[str, dict[str, str], Component]] = []
    for _, attrs in hosts:
        key = attrs["data-sz"]
        where = f"图卡 {attrs.get('data-card') or key}"
        component_id, _, version = key.partition("@")
        if component_id not in known:
            problems.append(
                f"没有叫 {component_id} 的组件（{where}）。{_closest(component_id, all_ids)}"
                f"可用的有：{'、'.join(all_ids)}。组件没有的图，用自由 HTML 加 shuzi.chart 自己画"
            )
            continue
        if not version.isdigit() or int(version) not in known[component_id]:
            have = "、".join(f"{component_id}@{v}" for v in sorted(known[component_id]))
            problems.append(f"没有 {key} 这个版本（{where}）。可用的是 {have}")
            continue
        component = known[component_id][int(version)]
        if not attrs.get("data-card"):
            problems.append(
                f"{key} 缺 data-card：每个组件都要有页面内唯一的图卡编号，"
                f'如 data-card="{component_id}_1"'
            )
        params = [f"data-{p['name']}" for p in [*component.props, *load_kit().card_props]]
        unknown = [
            n
            for n in attrs
            if n.startswith("data-")
            and not n.startswith("data-sz")
            and n not in ("data-card", "data-card-title", *params)
        ]
        if unknown:
            problems.append(
                f"{where}（{key}）没有 {'、'.join(unknown)} 这个参数，写了也不起作用。"
                f"它的参数：{'、'.join(params)}"
            )
        for prop in [*component.props, *load_kit().card_props]:
            name = f"data-{prop['name']}"
            raw = attrs.get(name, "").strip()
            if not raw:
                if prop.get("required"):
                    problems.append(
                        f"{where}（{key}）缺必填的 {name}：{prop.get('description', '')}"
                    )
                continue
            if prop["type"] == "enum" and raw not in prop["enum"]:
                problems.append(
                    f'{where} 的 {name}="{raw}" 不认识，只能是 {" / ".join(prop["enum"])}'
                )
            elif prop["type"] == "boolean" and raw not in ("true", "false"):
                problems.append(f'{where} 的 {name} 只能是 "true" 或 "false"')
            elif prop["type"] == "number":
                try:
                    float(raw)
                except ValueError:
                    problems.append(f'{where} 的 {name}="{raw}" 要是数字')
            bound = bound_problem(prop, raw)
            if bound:
                shown = raw if len(raw) <= 40 else raw[:40] + "…"
                problems.append(f'{where} 的 {name}="{shown}" {bound}')
        groups = component.needs
        if groups and not any(all(attrs.get(f"data-{n}", "").strip() for n in g) for g in groups):
            ways = " 或 ".join(" + ".join(f"data-{n}" for n in group) for group in groups)
            problems.append(f"{where}（{key}）要写全其中一种：{ways}")
        for prop in component.props:
            raw = attrs.get(f"data-{prop['name']}", "").strip()
            if prop.get("formula") and raw:
                try:
                    parse(raw)
                except FormulaError as error:
                    problems.append(
                        f"{where} 的 data-{prop['name']} 写错了：{error}。"
                        "例：sum(orders.gmv) / sum(orders.count)"
                    )
        from_query = attrs.get("data-query") and attrs.get("data-field")
        choosing = component_id == "filter" and attrs.get("data-mode") != "search"
        if choosing and not attrs.get("data-options") and not from_query:
            problems.append(
                f"{where}（筛选）没有选项：要么写死 data-options（逗号分隔），"
                "要么用 data-query + data-field 取一个查询里某个维度的取值"
            )
        if component_id == "date-range":
            problems.extend(_range_problems(where, attrs))
        for name in (
            "data-param",
            "data-filter-param",
            "data-param-min",
            "data-param-max",
            "data-end-param",
        ):
            if attrs.get(name):
                writers.add(attrs[name])
                written.append((where, name, attrs[name], component_id))
        uses.append((where, attrs, component))

    def declared_request(where: str, name: str) -> dict[str, Any] | None:
        declaration = queries.get(name)
        if isinstance(declaration, dict) and isinstance(declaration.get("request"), dict):
            found: dict[str, Any] = declaration["request"]
            return found
        if name not in queries:
            have = "、".join(queries) or "（还没有任何查询）"
            problems.append(
                f"{where} 用的查询 {name} 没有在 "
                '<script type="application/json" id="sz-queries"> '
                f"里声明。已声明的：{have}"
            )
        return None

    def missing(where: str, attr: str, member: str, query: str, members: list[str]) -> None:
        problems.append(
            f"{where} 的 {attr} 写了 {member}，查询 {query} 里没有它。"
            f"这个查询有：{'、'.join(members) or '（空）'}。"
            "要么改字段，要么把它加进查询"
        )

    for where, attrs, component in uses:
        name = attrs.get("data-query", "")
        if not name:
            continue
        request = declared_request(where, name)
        if request is None:
            continue
        members = _members(request)
        for prop in component.props:
            raw = attrs.get(f"data-{prop['name']}", "").strip()
            if not raw:
                continue
            attr = f"data-{prop['name']}"
            if prop["type"] in ("field", "fields"):
                target, target_members = name, members
                if prop.get("of"):
                    target = attrs.get(f"data-{prop['of']}", "").strip()
                    other = declared_request(where, target) if target else None
                    if other is None:
                        continue
                    target_members = _members(other)
                for member in [m.strip() for m in raw.split(",") if m.strip()]:
                    if member not in target_members:
                        missing(where, attr, member, target, target_members)
            elif prop["type"] == "list" and prop.get("keyed"):
                for item in [m.strip() for m in raw.split(",") if m.strip()]:
                    member = item.partition("=")[0].strip()
                    if member and member not in members:
                        missing(where, attr, member, name, members)
            elif prop.get("formula"):
                try:
                    used = fields(parse(raw))
                except FormulaError:
                    continue
                for member in dict.fromkeys(used):
                    if member not in members:
                        missing(where, attr, member, name, members)
        detail = attrs.get("data-detail-query", "").strip()
        if detail:
            other = declared_request(where, detail)
            same = (
                all(other.get(k) == request.get(k) for k in ("model_id", "view")) if other else True
            )
            if not same:
                problems.append(
                    f"{where} 的明细查询 {detail} 和它自己的查询 {name} 不是同一个视图："
                    "点图时要拿被点的类目去筛明细，两份查询要是同一个模型的同一个视图"
                )
        mine = attrs.get("data-filter-param")
        if mine and mine in _params(request):
            problems.append(
                f'{where} 写了 data-filter-param="{mine}"，'
                f"而它自己的查询 {name} 又引用了这个参数："
                "点一下之后它自己就只剩被点的那一项。点图联动的那张图，自己的查询不要用这个参数筛选"
            )

    read = {
        param
        for declaration in queries.values()
        if isinstance(declaration, dict)
        for param in _params(declaration.get("request"))
    }
    for where, attr, param, writer in written:
        if param in read:
            continue
        if attr == "data-filter-param":
            problems.append(
                f'{where} 写了 data-filter-param="{param}"，但没有任何查询引用 '
                f'{{"$param": "{param}"}}：点了它别的图卡也不会变。在要跟着筛的查询里加一条筛选'
                f'（"filters": [{{"member": "视图.维度", "operator": "equals", '
                f'"values": {{"$param": "{param}"}}}}]），或者去掉 data-filter-param'
            )
        else:
            operator = {"data-param-min": "gte", "data-param-max": "lte"}.get(attr, "equals")
            how = (
                f'在时间维度上写 "dateRange": {{"$param": "{param}"}}'
                if writer == "date-range"
                else f'"filters": [{{"member": "视图.维度", "operator": "{operator}", '
                f'"values": {{"$param": "{param}"}}}}]'
            )
            problems.append(
                f'{where} 写参数 {param}（{attr}），但没有任何查询引用 {{"$param": "{param}"}}：'
                f"用户选了也筛不到任何图卡。在要跟着筛的查询里引用它：{how}"
            )

    for name, declaration in queries.items():
        if not isinstance(declaration, dict):
            continue
        request = declaration.get("request")
        for param in dict.fromkeys(_unreplaced(request) if isinstance(request, dict) else ()):
            problems.append(
                f'查询 {name} 里有一处 {{"$param": "{param}"}} 写的位置页面不会替换，会原样发出去、'
                "接口判“请求参数不合法”。参数只能是筛选的 values 或时间维度的 dateRange 的整个值："
                f'"values": {{"$param": "{param}"}}，不能放进数组，也不能写在别处；'
                "要和固定值一起筛，拆成 or 组里的两条筛选"
            )
        for param in dict.fromkeys(_params(request)):
            if param not in writers:
                problems.append(
                    f'查询 {name} 引用了 {{"$param": "{param}"}}，但页面里没有任何组件写这个参数：'
                    f'加一个筛选（<section data-sz="filter@1" data-param="{param}" …> '
                    "或 date-range@1），"
                    f'或者让某张图点一下写它（data-filter-param="{param}"），或者把这条筛选去掉'
                )
    return problems
