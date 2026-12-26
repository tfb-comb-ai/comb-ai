from __future__ import annotations

from typing import Any

from shuzi_assistant.skills import (
    BODY_LIMIT,
    DESCRIPTION_LIMIT,
    NAME_RE,
    SkillError,
    parse_skill_md,
)

LIMIT = 20
Skill = tuple[str, str, str]


def _body(text: str) -> str:

    if text.lstrip("﻿").startswith("---"):
        try:
            return parse_skill_md(text).body
        except SkillError:
            return ""
    return text.strip()[:BODY_LIMIT]


def from_platform(found: dict[str, Any] | None) -> tuple[list[Skill], str | None]:

    if not isinstance(found, dict) or not isinstance(found.get("skills"), list):
        return [], None
    out: list[Skill] = []
    seen: set[str] = set()
    for item in found["skills"]:
        if not isinstance(item, dict):
            continue
        name, description, text = item.get("name"), item.get("description"), item.get("text")
        if not isinstance(name, str) or not NAME_RE.match(name) or name in seen:
            continue
        if not isinstance(description, str) or not description.strip():
            continue
        body = _body(text) if isinstance(text, str) else ""
        if not body:
            continue
        seen.add(name)
        out.append((name, description.strip()[:DESCRIPTION_LIMIT], body))
        if len(out) >= LIMIT:
            break
    commit = found.get("commit")
    return out, commit if isinstance(commit, str) and commit else None


def merge(tenant: list[Skill], repo: list[Skill], *rest: list[Skill]) -> list[Skill]:

    merged: list[Skill] = []
    taken: set[str] = set()
    for layer in (tenant, repo, *rest):
        for skill in layer:
            if skill[0] not in taken:
                taken.add(skill[0])
                merged.append(skill)
    return merged
