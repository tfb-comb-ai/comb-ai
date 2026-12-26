from __future__ import annotations

import re
from dataclasses import dataclass

import yaml

from shuzi_assistant.secret_scan import NAMES, kinds_of, scan

NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
DESCRIPTION_LIMIT = 1024
BODY_LIMIT = 20_000
HEADER_LIMIT = 4_000


class SkillError(ValueError): ...


@dataclass(frozen=True)
class ParsedSkill:
    name: str
    description: str
    body: str


def _split(text: str) -> tuple[str, str]:
    lines = text.lstrip("﻿").replace("\r\n", "\n").split("\n")
    if not lines or lines[0].strip() != "---":
        raise SkillError("缺少头部：文件要以 --- 开头的 YAML 头（name、description）开始")
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            return "\n".join(lines[1:i]), "\n".join(lines[i + 1 :])
    raise SkillError("头部没有结束：缺少第二行 ---")


def _load_header(header: str) -> dict[str, object]:
    if len(header) > HEADER_LIMIT:
        raise SkillError(f"头部太长（最多 {HEADER_LIMIT} 个字符）")
    try:
        for event in yaml.parse(header, Loader=yaml.SafeLoader):
            if isinstance(event, yaml.AliasEvent) or getattr(event, "anchor", None):
                raise SkillError("头部不支持 YAML 锚点和引用")
        loaded = yaml.safe_load(header)
    except yaml.YAMLError as exc:
        raise SkillError("头部不是合法的 YAML") from exc
    if not isinstance(loaded, dict):
        raise SkillError("头部要是 name: …、description: … 这样的键值对")
    return loaded


def parse_skill_md(text: str) -> ParsedSkill:
    header, body = _split(text)
    fields = _load_header(header)
    name, description = fields.get("name"), fields.get("description")
    if not isinstance(name, str) or not name:
        raise SkillError("头部缺少 name")
    if not NAME_RE.match(name):
        raise SkillError("名称只能用小写字母、数字和连字符，以字母或数字开头，最长 64 个字符")
    if not isinstance(description, str) or not description.strip():
        raise SkillError("头部缺少 description")
    if len(description) > DESCRIPTION_LIMIT:
        raise SkillError(f"描述最多 {DESCRIPTION_LIMIT} 个字符")
    body = body.strip()
    if not body:
        raise SkillError("正文是空的")
    if len(body) > BODY_LIMIT:
        raise SkillError(f"正文最多 {BODY_LIMIT} 个字符")
    return ParsedSkill(name=name, description=description.strip(), body=body)


def render_skill_md(name: str, description: str, body: str) -> str:

    header = yaml.safe_dump(
        {"name": name, "description": description}, allow_unicode=True, sort_keys=False, width=10**6
    )
    return f"---\n{header}---\n{body}\n"


def scan_secrets(text: str) -> list[str]:

    return [NAMES[k] for k in kinds_of(scan(text))]
