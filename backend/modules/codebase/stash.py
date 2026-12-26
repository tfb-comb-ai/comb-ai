from __future__ import annotations

import json
import secrets
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from contracts.code import CodeRowPolicyCandidate, CodeStashSave
from contracts.code import CodeStash as CodeStashOut
from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from db.code_models import CodeRepo, CodeStash
from modules.codebase import service
from modules.governance.tokens import Principal

MAX_BYTES = 2 * 1024 * 1024

KINDS = ("model", "dataset", "workflow", "table")


def _repo(session: Session, principal: Principal, space_id: str, kind: str) -> CodeRepo | None:
    if kind not in KINDS:
        raise InvalidRequestError(f"{kind} 没有编辑暂存")
    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("edit"):
        raise service.code_forbidden(level, "edit")
    return repo


def _mine(repo: CodeRepo, user: str, kind: str, code: str) -> Any:
    return (
        CodeStash.repo_id == repo.id,
        CodeStash.user_id == user,
        CodeStash.kind == kind,
        CodeStash.code == code,
    )


def _out(row: CodeStash) -> CodeStashOut:
    return CodeStashOut(
        kind=row.kind,
        code=row.code,
        definition=row.definition,
        base=row.base,
        revision=row.revision,
        updated_at=row.updated_at,
    )


def get(
    session: Session, principal: Principal, space_id: str, kind: str, code: str
) -> CodeStashOut | None:
    repo = _repo(session, principal, space_id, kind)
    if repo is None:
        return None
    row = session.scalar(select(CodeStash).where(*_mine(repo, principal.actor_id, kind, code)))
    return _out(row) if row is not None else None


def save(
    session: Session,
    principal: Principal,
    space_id: str,
    kind: str,
    code: str,
    body: CodeStashSave,
) -> CodeStashOut:
    repo = _repo(session, principal, space_id, kind)
    if repo is None:
        raise NotFoundError("这个空间还没有代码仓库")
    size = len(json.dumps({"d": body.definition, "b": body.base}, ensure_ascii=False).encode())
    if size > MAX_BYTES:
        raise InvalidRequestError("暂存的内容太大（上限 2 MB）")
    where = _mine(repo, principal.actor_id, kind, code)
    if body.expected_revision is None:
        inserted = session.execute(
            pg_insert(CodeStash)
            .values(
                id=str(uuid.uuid4()),
                tenant_id=repo.tenant_id,
                repo_id=repo.id,
                user_id=principal.actor_id,
                kind=kind,
                code=code,
                definition=body.definition,
                base=body.base,
                revision=secrets.randbelow(2**30) + 1,
                updated_at=func.now(),
            )
            .on_conflict_do_nothing(index_elements=["repo_id", "user_id", "kind", "code"])
            .returning(CodeStash.id)
        ).scalar()
        changed = inserted is not None
    else:
        result: Any = session.execute(
            update(CodeStash)
            .where(*where, CodeStash.revision == body.expected_revision)
            .values(
                definition=body.definition,
                base=body.base,
                revision=CodeStash.revision + 1,
                updated_at=func.now(),
            )
            .execution_options(synchronize_session=False)
        )
        changed = result.rowcount == 1
    row = session.scalar(select(CodeStash).where(*where).execution_options(populate_existing=True))
    if not changed:
        raise ConflictError(
            "这份修改在另一个标签页里变了",
            code=ErrorCode.STASH_CONFLICT,
            params={"stash": _out(row).model_dump(mode="json") if row is not None else None},
        )
    assert row is not None
    return _out(row)


def list_mine(session: Session, principal: Principal, space_id: str) -> list[CodeStashOut]:

    _space, repo, level = service._peek(session, principal, space_id)
    if repo is None:
        return []
    if service._rank(level) < service._rank("edit"):
        raise service.code_forbidden(level, "edit")
    rows = session.scalars(
        select(CodeStash)
        .where(CodeStash.repo_id == repo.id, CodeStash.user_id == principal.actor_id)
        .order_by(CodeStash.updated_at.desc())
    )
    return [_out(row) for row in rows]


def row_policy_candidates(
    session: Session, principal: Principal, space_id: str
) -> list[CodeRowPolicyCandidate]:

    from modules.codebase import deploy

    space, repo, level = service._peek(session, principal, space_id)
    if space is None or not deploy.can_bind_row_policies(session, principal, space, level):
        raise ForbiddenError("要有「设置模型的数据权限」权限")
    if repo is None:
        return []
    rows = session.scalars(
        select(CodeStash)
        .where(CodeStash.repo_id == repo.id, CodeStash.kind == "model")
        .order_by(CodeStash.code, CodeStash.user_id)
    )
    return [
        CodeRowPolicyCandidate(
            code=row.code,
            name=str((row.definition or {}).get("name") or row.code),
            user_id=row.user_id,
        )
        for row in rows
        if not row.base
    ]


def discard(session: Session, principal: Principal, space_id: str, kind: str, code: str) -> None:
    repo = _repo(session, principal, space_id, kind)
    if repo is not None:
        session.execute(delete(CodeStash).where(*_mine(repo, principal.actor_id, kind, code)))


def clear_applied(
    session: Session, repo_id: str, user: str, resources: list[dict[str, Any]], since: datetime
) -> None:

    for item in resources:
        session.execute(
            delete(CodeStash).where(
                CodeStash.repo_id == repo_id,
                CodeStash.user_id == user,
                CodeStash.kind == str(item["kind"]),
                CodeStash.code == str(item["code"]),
                CodeStash.updated_at <= since,
            )
        )


def adopt_from_draft(
    session: Session, principal: Principal, space_id: str, kind: str, code: str
) -> CodeStashOut | None:

    from modules.codebase import applying, publishing
    from modules.codebase import resources as res

    repo = _repo(session, principal, space_id, kind)
    if repo is None:
        return None
    draft = publishing._mine(session, repo, principal)
    if draft is None or draft.status != "open" or get(session, principal, space_id, kind, code):
        return None
    try:
        mine = res.get_resource(session, principal, space_id, draft.id, kind, code)
    except NotFoundError:
        return None
    if mine.definition is None:
        return None
    try:
        base = res.get_resource(session, principal, space_id, None, kind, code).files
    except NotFoundError:
        return None
    saved = save(
        session,
        principal,
        space_id,
        kind,
        code,
        CodeStashSave(definition=mine.definition, base=base),
    )
    applying._discard_from_draft(session, principal, repo, draft, [mine.directory])
    session.flush()
    if publishing._view(session, repo, draft).changed == 0:
        service.set_closed(session, principal, space_id, draft.id, True)
    return saved
