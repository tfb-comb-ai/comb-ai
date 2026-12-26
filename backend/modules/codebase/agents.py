from __future__ import annotations

from sqlalchemy.orm import Session

from contracts.code import AgentsChain, AgentsChainRequest, AgentsFile
from contracts.errors import ForbiddenError
from db.code_models import CodeEnvironment, CodeRepo
from modules.codebase import deploy, service
from modules.codebase.codecs import discover
from modules.governance.tokens import Principal
from modules.repository import engine

AGENTS_FILE = "AGENTS.md"
FILE_LIMIT = 8000
TOTAL_LIMIT = 20000
_CUT = "\n…（这份说明太长，后面的已截掉）"


def chain_dirs(directory: str) -> list[str]:

    parts = [p for p in directory.split("/") if p]
    return [""] + ["/".join(parts[: i + 1]) for i in range(len(parts))]


def _file(directory: str) -> str:
    return f"{directory}/{AGENTS_FILE}" if directory else AGENTS_FILE


def _environment(
    session: Session, repo: CodeRepo, environment_id: str | None
) -> CodeEnvironment | None:

    if environment_id:
        env = session.get(CodeEnvironment, environment_id)
        if env is not None and env.repo_id == repo.id:
            return env
    return deploy.production_environment(session, repo)


def agents_chain(
    session: Session,
    principal: Principal,
    space_id: str,
    request: AgentsChainRequest,
    environment_id: str | None = None,
) -> AgentsChain:
    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise ForbiddenError("没有这个空间代码仓库的查看权限")
    env = _environment(session, repo, environment_id) if repo is not None else None
    if repo is None or env is None or not env.deployed_commit:
        return AgentsChain(commit=None, files=[], truncated=False)
    store = service._store(repo)
    blobs = engine.files_at(store, env.deployed_commit)
    directories = {""} | {d.strip("/") for d in request.directories}
    wanted = {(o.kind, o.code) for o in request.objects}
    if wanted:
        resources, _issues = discover(blobs)
        directories |= {r.directory for r in resources if (r.kind, r.code) in wanted}
    paths = sorted(
        {_file(d) for directory in directories for d in chain_dirs(directory)} & blobs.keys(),
        key=lambda p: (p.count("/"), p),
    )
    files: list[AgentsFile] = []
    total, cut = 0, False
    for path in paths:
        text = engine.get_blob(store, blobs[path]).decode()
        long = len(text) > FILE_LIMIT
        if long:
            text = text[:FILE_LIMIT] + _CUT
        if total + len(text) > TOTAL_LIMIT:
            cut = True
            break
        total += len(text)
        files.append(AgentsFile(path=path, content=text, blob=blobs[path], truncated=long))
    return AgentsChain(commit=env.deployed_commit, files=files, truncated=cut)
