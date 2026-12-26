from __future__ import annotations

import re
from dataclasses import dataclass

KINDS = frozenset(
    {
        "semantic_model",
        "view",
        "dataset",
        "chart",
        "dashboard",
        "dataapp",
        "artifact",
        "element",
        "office",
        "snippet",
        "component",
        "style",
        "analysis",
        "template",
        "skill",
        "file",
    }
)

MARK = re.compile(r"@\[((?:\\[\s\S]|[^\\\]])*)\]\(([a-z_]+):((?:\\[\s\S]|[^\\)])*)\)")
_ESCAPED = re.compile(r"\\([\s\S])")
_ESCAPED_TEXT = re.compile(r"@\\([\\\[])")
_COMPONENT = re.compile(r"^[a-z0-9-]+@\d+$")

_OFFICE = re.compile(r"^([0-9a-fA-F-]{36})@(\d{1,6})(?:#.*)?$", re.DOTALL)


def office_target(mention_id: str) -> tuple[str, int] | None:

    m = _OFFICE.match(mention_id)
    return (m.group(1).lower(), int(m.group(2))) if m else None


@dataclass(frozen=True)
class Mention:
    kind: str
    id: str
    label: str


def _unescape(value: str) -> str:
    return _ESCAPED.sub(r"\1", value)


def mentions_in(text: str) -> list[Mention]:

    return [
        Mention(kind=m.group(2), id=_unescape(m.group(3)), label=_unescape(m.group(1)))
        for m in MARK.finditer(text)
    ]


def plain_text(text: str) -> str:

    replaced = MARK.sub(lambda m: f"「{_unescape(m.group(1))}」", text)
    return _ESCAPED_TEXT.sub(r"@\1", replaced)


class MentionError(ValueError):
    pass


def check_mentions(
    text: str,
    *,
    style_tag: str | None,
    analysis_tag: str | None,
    page_template: str | None,
    skills: list[str],
    attachment_ids: set[str],
) -> None:

    found = mentions_in(text)
    unknown = sorted({m.kind for m in found if m.kind not in KINDS})
    if unknown:
        raise MentionError(f"不认识的引用种类：{'、'.join(unknown)}")

    def ids(kind: str) -> set[str]:
        return {m.id for m in found if m.kind == kind}

    styles = ids("style")
    if len(styles) > 1:
        raise MentionError("一条消息只能指定一个页面风格")
    if styles and styles != {style_tag}:
        raise MentionError("风格标签和请求里的风格对不上")
    analyses, templates = ids("analysis"), ids("template")
    if len(analyses) + len(templates) > 1:
        raise MentionError("一条消息只能用一个分析模板")
    if analyses and analyses != {analysis_tag}:
        raise MentionError("分析模板标签和请求里的模板对不上")
    if templates and templates != {page_template}:
        raise MentionError("我的模板标签和请求里的模板对不上")
    if not ids("skill") <= set(skills):
        raise MentionError("技能标签和请求里的技能对不上")
    if not ids("file") <= attachment_ids:
        raise MentionError("文件标签不是这条消息带的附件")
    for component in ids("component"):
        if not _COMPONENT.match(component):
            raise MentionError(f"没有这个组件：{component}")
