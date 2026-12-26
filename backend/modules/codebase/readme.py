from __future__ import annotations

import re
from collections.abc import Mapping

from sqlalchemy.orm import Session

from contracts.code import SpaceReadme
from contracts.errors import ForbiddenError
from modules.codebase import service
from modules.codebase.agents import FILE_LIMIT, _environment
from modules.codebase.codecs import REPORT_KINDS, discover, report_id
from modules.governance.tokens import Principal
from modules.repository import engine

README_FILE = "README.md"
_CUT = "\n…（这份说明太长，后面的已截掉）"
_LINK = re.compile(r"\[([^\]]*)\]\(report:([a-z]+)/([^)\s]+)\)")


def resolve_links(text: str, reports: Mapping[tuple[str, str], str]) -> str:

    def replace(match: re.Match[str]) -> str:
        label, kind, code = match.groups()
        found = reports.get((kind, code))
        return f"[{label}](/reports?file={found})" if found else label

    return _LINK.sub(replace, text)


def space_readme(
    session: Session, principal: Principal, space_id: str, environment_id: str | None = None
) -> SpaceReadme:
    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise ForbiddenError("没有这个空间代码仓库的查看权限")
    env = _environment(session, repo, environment_id) if repo is not None else None
    if repo is None or env is None or not env.deployed_commit:
        return SpaceReadme(commit=None, content="", truncated=False)
    store = service._store(repo)
    blobs = engine.files_at(store, env.deployed_commit)
    if README_FILE not in blobs:
        return SpaceReadme(commit=env.deployed_commit, content="", truncated=False)
    text = engine.get_blob(store, blobs[README_FILE]).decode(errors="replace")
    long = len(text) > FILE_LIMIT
    if long:
        text = text[:FILE_LIMIT] + _CUT
    resources, _issues = discover(blobs)
    reports: dict[tuple[str, str], str] = {
        (r.kind, r.code): report_id(space_id, r.kind, r.code, env.name)
        for r in resources
        if r.kind in REPORT_KINDS
    }
    return SpaceReadme(
        commit=env.deployed_commit, content=resolve_links(text, reports), truncated=long
    )
