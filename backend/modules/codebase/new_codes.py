from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.codes import CodeKind, NewCodes, NewCodesRequest
from db.code_models import CodeStash
from db.models import FlowCredential
from modules.codebase import service
from modules.codebase.codecs import discover
from modules.data_platform import repository
from modules.governance import codes, spaces
from modules.governance.tokens import Principal
from modules.repository import engine


def _in_repo(session: Session, principal: Principal, space_id: str) -> set[str]:

    _space, repo, _level = service._peek(session, principal, space_id)
    if repo is None:
        return set()
    files = engine.files_at(
        service._store(repo), service._ref(session, repo, service.MAIN).commit_sha
    )
    used = {resource.code for resource in discover(files)[0]}
    used |= {path.split("/")[0] for path in files}
    used |= set(session.scalars(select(CodeStash.code).where(CodeStash.repo_id == repo.id)))
    return used


def _used(session: Session, principal: Principal, kind: CodeKind, space_id: str | None) -> set[str]:
    if kind == "credential":
        return set(
            session.scalars(
                select(FlowCredential.code).where(
                    FlowCredential.tenant_id == principal.tenant_id,
                    func.coalesce(FlowCredential.space_id, "") == (space_id or ""),
                )
            )
        )
    if kind == "connection" or space_id is None:
        return set()
    return _in_repo(session, principal, space_id)


def allocate(session: Session, principal: Principal, body: NewCodesRequest) -> NewCodes:
    spaces.require_user(principal)
    space = spaces.require_space(session, principal, body.space_id) if body.space_id else None
    prefix = codes.PREFIX[body.kind]
    if body.kind == "table":
        prefix = codes.table_prefix(space.code if space else None)
    used = _used(session, principal, body.kind, body.space_id)

    def taken(code: str) -> bool:
        if code in used:
            return True

        return body.kind == "connection" and any(
            repository.code_taken(session, principal.tenant_id, where, code)
            for where in (body.space_id, None)
        )

    out = []
    for name in body.names:
        code = codes.make(prefix, name, taken)
        used.add(code)
        out.append(code)
    return NewCodes(codes=out)
