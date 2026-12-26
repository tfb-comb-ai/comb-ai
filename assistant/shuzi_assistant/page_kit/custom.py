from __future__ import annotations

import html as html_lib
import json
import re
from collections.abc import Collection, Mapping, Sequence
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from shuzi_assistant.page_kit import Component, check_props, external_problems, load_kit
from shuzi_assistant.page_kit.checks import _tags, component_problems, embedded_components

__all__ = [
    "MAX_COMPONENTS",
    "ComponentDraft",
    "LooseDraft",
    "embedded_components",
    "inject_components",
    "preview_page",
    "render_definition",
    "check_numbering",
    "used_custom",
    "validate_draft",
    "validate_shape",
]

MAX_COMPONENTS = 30
MAX_RUNTIME = 20_000
MAX_CSS = 8_000
MAX_EXAMPLE = 8_000
MAX_PROPS = 30
_CODE = re.compile(r"x-[a-z][a-z0-9-]{0,29}")
_PROP_NAME = re.compile(r"[a-z][a-z0-9-]{0,39}")

_RESERVED = frozenset({"sz", "card", "card-title"})
_REGISTER = re.compile(r"shuzi\.components\.register\(\s*[\"']([^\"']*)[\"']")

_BLOCK = re.compile(
    r"<(script|style)\b[^>]*\bdata-sz-component(?:-lib)?\s*=\s*\"[^\"]*\"[^>]*>.*?</\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_HEAD = re.compile(r"<head\b[^>]*>", re.IGNORECASE)
_ROOT = re.compile(r"<html\b[^>]*>", re.IGNORECASE)


class ComponentDraft(BaseModel):
    """Input of `propose_component`, and the content of one version in the library."""

    model_config = ConfigDict(extra="forbid", title="ComponentDraft")

    key: str = Field(
        description='key@version, e.g. "x-gauge@1": starts with x-; lowercase letters, digits, '
        "hyphens"
    )
    name: str = Field(description="Display name in Chinese, 1-40 characters")
    description: str = Field(
        description="One sentence: what it draws and what kind of query it binds (1-300 characters)"
    )
    props: list[dict] = Field(
        description=(
            "Parameter table, same as built-in components: each item "
            "{name, type, required?, default?, enum?, label?, description}; "
            "type is string / number / boolean / enum / field / fields / list; "
            'a component bound to a query starts with {"name": "query", "type": "string", '
            '"required": true}'
        )
    )
    runtime: str = Field(
        description=(
            'ES5 runtime script: shuzi.components.register("key@version", '
            "function (host, api, body) { … return { update: function (rows, props) { … } }; })"
        )
    )
    example: str = Field(
        description=(
            "A short example to copy: the query declaration (#sz-queries) plus tags using this "
            "component, with real member names"
        )
    )
    libs: list[str] = Field(
        default_factory=list, description="Libraries needed (only ones listed by page_kit)"
    )
    css: str = Field(default="", description="Optional styles; use only --sz-* variables")


def _loose(value: Any) -> Any:

    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


LooseDraft = Annotated[ComponentDraft, BeforeValidator(_loose)]


def _bad_text(text: str, what: str, *closers: str) -> None:
    lowered = text.lower()
    for closer in closers:
        if closer in lowered:
            raise ValueError(
                f"{what}里不能出现 {closer}：注入页面后它会把页面切开。"
                "字符串里需要时拆开写（如 '<' + '/script>'）"
            )


def validate_draft(
    draft: ComponentDraft,
    *,
    mine: Mapping[str, int],
    team: Collection[str],
    sources: Sequence[str],
) -> Component:

    code, _, version = draft.key.strip().partition("@")
    if _CODE.fullmatch(code) and version:
        check_numbering(code, version, mine=mine, team=team)
    return validate_shape(draft, sources=sources)


def check_numbering(
    code: str, version: str, *, mine: Mapping[str, int], team: Collection[str]
) -> None:

    expected = mine.get(code, 0) + 1
    if not version.isdigit() or int(version) != expected:
        had = f"你已有 {code}@{expected - 1}，" if expected > 1 else ""
        raise ValueError(
            f"{had}这一版要写成 {code}@{expected}"
            "（脚本里 register 的编号、例子里的 data-sz 一起改）"
        )
    if code in team:
        raise ValueError(f"团队组件里已经有 {code}：换一个编号（个人的不能和团队的同名）")
    if code not in mine and len(mine) >= MAX_COMPONENTS:
        raise ValueError(f"每人最多 {MAX_COMPONENTS} 个组件：先在设置里删掉不用的")


def validate_shape(draft: ComponentDraft, *, sources: Sequence[str]) -> Component:

    code, _, version = draft.key.strip().partition("@")
    if not _CODE.fullmatch(code):
        raise ValueError(
            f"编号「{code}」不对：自定义组件要以 x- 开头，后面是小写字母、数字和连字符"
            "（如 x-gauge），最长 32 个字符。内置组件不带 x-，自定义的顶替不了它们"
        )
    if not version.isdigit() or int(version) < 1:
        raise ValueError(f"key 要写成“编号@版本”，版本从 1 起，如 {code}@1")
    expected = int(version)
    key = f"{code}@{expected}"
    name, description = draft.name.strip(), draft.description.strip()
    if not 1 <= len(name) <= 40:
        raise ValueError("name 要是 1–40 字的中文名")
    if not 1 <= len(description) <= 300:
        raise ValueError("description 要是 1–300 字的一句话：画什么、绑什么样的查询")

    if not draft.props or len(draft.props) > MAX_PROPS:
        raise ValueError(f"参数表要有 1–{MAX_PROPS} 项")
    check_props(key, draft.props)
    seen: set[str] = set()
    for prop in draft.props:
        prop_name = str(prop.get("name", ""))
        if not _PROP_NAME.fullmatch(prop_name):
            raise ValueError(
                f"参数名「{prop_name}」不对：小写字母开头，只用小写字母、数字和连字符"
                "（写在标签上是 data-名字）"
            )
        if prop_name in _RESERVED:
            raise ValueError(
                f"参数不能叫 {prop_name}：data-{prop_name} 是图卡自己的（编号、标题、组件名）"
            )
        if prop_name in seen:
            raise ValueError(f"参数 {prop_name} 重复了")
        seen.add(prop_name)
        if not isinstance(prop.get("description"), str) or not prop["description"].strip():
            raise ValueError(f"参数 {prop_name} 缺 description（给用户和以后的你看：它是什么）")

    runtime, css = draft.runtime.strip(), draft.css.strip()
    if len(runtime) > MAX_RUNTIME:
        raise ValueError(f"运行脚本太长（{len(runtime)} 字符），最多 {MAX_RUNTIME}")
    if len(css) > MAX_CSS:
        raise ValueError(f"样式太长（{len(css)} 字符），最多 {MAX_CSS}")
    _bad_text(runtime, "运行脚本", "</script", "<!--")
    _bad_text(css, "样式", "</style", "<!--")
    registered = set(_REGISTER.findall(runtime))
    if registered != {key}:
        raise ValueError(
            f'运行脚本要登记且只登记这一个编号：shuzi.components.register("{key}", function '
            f"(host, api, body) {{ … }})"
            + (f"（现在登记的是 {'、'.join(sorted(registered))}）" if registered else "")
        )
    if css:
        problems = external_problems(f"<style>{css}</style>", sources)
        if problems:
            raise ValueError("样式里" + problems[0])

    hosted = sorted(lib.name for lib in load_kit().libs if not lib.internal)
    unknown = [lib for lib in draft.libs if lib not in hosted]
    if unknown:
        raise ValueError(
            f"不能要 {'、'.join(unknown)}：组件只能用平台托管的库：{'、'.join(hosted)}"
        )

    component = Component(
        id=code,
        version=expected,
        name=name,
        description=description,
        libs=tuple(dict.fromkeys(draft.libs)),
        props=tuple(draft.props),
        query={},
        runtime=runtime,
        css=css,
        example=draft.example.strip(),
    )
    example = component.example
    if len(example) > MAX_EXAMPLE:
        raise ValueError(
            f"例子太长（{len(example)} 字符），最多 {MAX_EXAMPLE}：一个查询加一个标签就够"
        )
    if key not in used_custom(example):
        raise ValueError(f'例子里要用这个组件：<section data-sz="{key}" data-card="…" …>')
    page = preview_page(component)
    problems = external_problems(page, sources) or component_problems(page, [component])
    if problems:
        raise ValueError("例子过不了保存前的检查：" + "；".join(problems))
    return component


def used_custom(html: str) -> list[str]:

    return list(
        dict.fromkeys(
            attrs["data-sz"]
            for _, attrs in _tags(html)
            if attrs.get("data-sz", "").startswith("x-")
        )
    )


def _script_safe(text: str) -> str:

    return text.replace("</", "<\\/").replace("<!--", "\\u003c!--")


def render_definition(component: Component) -> str:

    key = component.key
    props = _script_safe(
        json.dumps(list(component.props), ensure_ascii=False, separators=(",", ":"))
    )
    attrs = (
        f'data-sz-component="{key}" data-name="{html_lib.escape(component.name, quote=True)}"'
        f' data-libs="{",".join(component.libs)}"'
    )
    style = f'<style data-sz-component="{key}">{component.css}</style>' if component.css else ""
    return (
        f"{style}<script {attrs}>"
        f'shuzi.components.schema("{key}",{props});\n{component.runtime}</script>'
    )


def _blocks_of(html: str) -> dict[str, str]:

    out: dict[str, str] = {}
    for match in _BLOCK.finditer(html):
        found = re.search(r"\bdata-sz-component\s*=\s*\"([^\"]*)\"", match[0])
        if found:
            out[found[1]] = out.get(found[1], "") + match[0]
    return out


def inject_components(html: str, library: Mapping[str, Component]) -> tuple[str, list[str]]:

    used = used_custom(html)
    existing = _blocks_of(html)
    if not used and not existing and not _BLOCK.search(html):
        return html, []
    stripped = _BLOCK.sub("", html)
    embedded = {c.key: c for c in embedded_components(html)}
    missing = [key for key in used if key not in library and key not in existing]
    if missing:
        yours = "、".join(sorted(library)) or "（你还没有自己的组件）"
        return html, [
            f"没有 {key} 这个组件：x- 开头的是你自己 / 团队的组件，你能用的有：{yours}。"
            "要新做一个，先用 propose_component 提议、用户批准之后再用；内置组件不带 x-"
            for key in missing
        ]
    blocks: list[str] = []
    libs: list[str] = []
    for key in sorted(used):
        component = library.get(key) or embedded.get(key)
        if key in library:
            blocks.append(render_definition(library[key]))
        else:
            blocks.append(existing[key])
        libs.extend(component.libs if component else ())
    files = {lib.name: lib.file for lib in load_kit().libs}
    lib_tags = "".join(
        f'<script data-sz-component-lib="{name}" src="{files[name]}"></script>'
        for name in dict.fromkeys(libs)
        if name in files and f"/page-libs/{name}@" not in stripped
    )
    payload = lib_tags + "".join(blocks)
    anchor = _HEAD.search(stripped) or _ROOT.search(stripped)
    at = anchor.end() if anchor else 0
    return stripped[:at] + payload + stripped[at:], []


def preview_page(component: Component, style: str | None = None) -> str:

    root = f'<html data-style="{style}">' if style else "<html>"
    page = (
        f'{root}<head></head><body><main class="sz-page"><div class="sz-grid">'
        f"{component.example}</div></main></body></html>"
    )
    injected, _ = inject_components(page, {component.key: component})
    return injected
