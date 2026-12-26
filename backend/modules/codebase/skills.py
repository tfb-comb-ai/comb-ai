from __future__ import annotations

import posixpath
import re

import yaml
from sqlalchemy.orm import Session

from contracts.code import SpaceSkill, SpaceSkills
from contracts.errors import ForbiddenError
from modules.codebase import service
from modules.codebase.agents import _environment
from modules.governance.tokens import Principal
from modules.repository import engine

SKILL_DIR = "skills"
MAX_SKILLS = 50
FILE_LIMIT = 8000
TOTAL_LIMIT = 40000
MAX_NAME, MAX_DESCRIPTION = 64, 1024
_FRONTMATTER = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.S)


def is_skill_path(path: str) -> bool:

    parts = path.split("/")
    if parts[0] != SKILL_DIR:
        return False
    if len(parts) == 2:
        return parts[1].endswith(".md") and parts[1] != ".md"
    return len(parts) == 3 and parts[2] == "SKILL.md" and bool(parts[1])


def _default_name(path: str) -> str:
    parts = path.split("/")
    return parts[1] if len(parts) == 3 else posixpath.splitext(parts[1])[0]


def parse(path: str, text: str) -> tuple[str, str, str]:

    name, description, body = _default_name(path), "", text
    match = _FRONTMATTER.match(text)
    if match:
        try:
            meta = yaml.safe_load(match.group(1))
        except yaml.YAMLError:
            meta = None
        if isinstance(meta, dict):
            body = text[match.end() :]
            if isinstance(meta.get("name"), str) and meta["name"].strip():
                name = meta["name"].strip()
            if isinstance(meta.get("description"), str):
                description = meta["description"].strip()
    return name[:MAX_NAME], " ".join(description.split())[:MAX_DESCRIPTION], body.strip()


def space_skills(
    session: Session, principal: Principal, space_id: str, environment_id: str | None = None
) -> SpaceSkills:
    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise ForbiddenError("没有这个空间代码仓库的查看权限")
    env = _environment(session, repo, environment_id) if repo is not None else None
    if repo is None or env is None or not env.deployed_commit:
        return SpaceSkills(commit=None, skills=[])
    store = service._store(repo)
    blobs = engine.files_at(store, env.deployed_commit)
    paths = sorted(p for p in blobs if is_skill_path(p))[:MAX_SKILLS]
    skills: list[SpaceSkill] = []
    left = TOTAL_LIMIT
    for path in paths:
        name, description, text = parse(
            path, engine.get_blob(store, blobs[path]).decode(errors="replace")
        )
        cap = min(FILE_LIMIT, left)

        truncated = len(text) > cap
        text = text[:cap]
        left -= len(text)
        skills.append(
            SpaceSkill(
                path=path, name=name, description=description, text=text, truncated=truncated
            )
        )
    return SpaceSkills(commit=env.deployed_commit, skills=skills)
