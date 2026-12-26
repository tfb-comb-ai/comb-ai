from __future__ import annotations

from collections.abc import Callable
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from db import notices
from db.code_models import CodeApply, CodeChange, CodeDeployment, CodeEnvironment, CodeRepo
from modules.codebase import codecs, merging, service
from modules.codebase.codecs import PRODUCTION
from modules.repository import engine

STARTED = (None, "row_policy")

DEMO = "demo"


def change_decided(
    session: Session,
    repo: CodeRepo,
    change: CodeChange,
    *,
    kind: str,
    actor: str,
    key: str,
    detail: str = "",
) -> None:
    notices.add(
        session,
        tenant_id=change.tenant_id,
        users={change.created_by},
        kind=kind,
        event_key=f"change:{change.id}:{kind}:{key}",
        space_id=repo.space_id,
        source="change",
        ref_id=change.id,
        title=change.title,
        actor=actor,
        detail=detail,
    )


def apply_title(
    note: str, resources: Any, see: Callable[[str, str], bool] = lambda _kind, _code: True
) -> str:

    own = [r for r in resources or [] if isinstance(r, dict) and not r.get("follow")]
    written = next((r["title"] for r in own if r.get("title")), "")
    if note and not written:
        return note
    seen = [see(str(r.get("kind")), str(r.get("code"))) for r in own]
    if written and all(seen):
        return str(written)
    return note or "、".join(
        str((ok and r.get("name")) or r.get("code")) for r, ok in zip(own, seen, strict=True)
    )


def _apply(session: Session, row: CodeApply, kind: str, key: str, **extra: str) -> None:
    repo = session.get(CodeRepo, row.repo_id)
    if repo is None:
        return
    notices.add(
        session,
        tenant_id=row.tenant_id,
        users={row.created_by},
        kind=kind,
        event_key=f"apply:{row.id}:{key}",
        space_id=repo.space_id,
        source="apply",
        ref_id=row.id,
        title=apply_title(row.note, row.resources),
        resources=row.resources or [],
        **extra,
    )


def apply_decided(session: Session, row: CodeApply) -> None:

    if row.state in ("approved", "returned"):
        detail = row.error if row.state == "returned" else ""
        _apply(session, row, row.state, "decided", actor=row.approved_by or "", detail=detail)


def apply_failed(session: Session, apply_id: str) -> None:

    row = session.get(CodeApply, apply_id)
    if row is not None and row.state in ("failed", "stale"):
        apply_finished(session, row)


def apply_finished(session: Session, row: CodeApply) -> None:

    ok = row.state == "applied"
    _apply(session, row, "live" if ok else "live_failed", "done", detail="" if ok else row.error)


def deployment_finished(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    apply: CodeApply | None,
    *,
    since: str | None,
    error: str | None = None,
    rejected_by: str = "",
) -> None:

    with notices.best_effort(session, deployment=row.id):
        _deployment_finished(session, row, env, repo, apply, since, error, rejected_by)


def _deployment_finished(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    apply: CodeApply | None,
    since: str | None,
    error: str | None,
    rejected_by: str,
) -> None:
    if apply is not None:
        apply_finished(session, apply)
        return

    state = row.state or {}
    failed = error is not None

    def tell(users: set[str], kind: str, title: str = "", resources: Any = ()) -> None:
        notices.add(
            session,
            tenant_id=row.tenant_id,
            users=users,
            kind=kind,
            event_key=f"deployment:{row.id}",
            space_id=repo.space_id,
            source="deployment",
            ref_id=row.id,
            title=title,
            resources=resources,
            actor=rejected_by,
            detail=error or "",
        )

    started = state.get("trigger") in STARTED
    if env.change_id is not None:
        if failed:
            dataset = state.get("requested")
            built = [{"kind": "dataset", "code": dataset}] if dataset else []
            title = str(dataset or "")
            with notices.best_effort(session, deployment=row.id):
                store = service._store(repo)
                files = engine.files_at(store, row.commit_sha)
                for r in codecs.discover(files)[0]:
                    if (r.kind, r.code) == ("dataset", dataset):
                        title = merging.manifest_name(store, files, r.kind, r.directory, r.code)
            tell({row.created_by}, "build_failed", title, built)
        return
    if env.name != PRODUCTION or (failed and state.get("trigger") == DEMO):
        return
    if row.kind != "deploy":
        if failed and started:
            tell({row.created_by}, "build_failed")
        return

    from modules.codebase.migration import IMPORT_TITLE

    titles: dict[str, list[str]] = {}
    shipped = None
    with notices.best_effort(session, deployment=row.id):
        shipped = _shipped(session, repo, since, row.commit_sha)
    for author, title in shipped or ():
        titles.setdefault(author, []).append(title)

    if started or (shipped is None and state.get("trigger") != DEMO):
        titles.setdefault(row.created_by, [])
    for person, mine in titles.items():
        imported = bool(mine) and all(title.startswith(IMPORT_TITLE) for title in mine)
        if rejected_by:
            kind = "returned"
        elif imported:
            kind = "import_failed" if failed else "imported"
        else:
            kind = "live_failed" if failed else "live"
        tell({person}, kind, "、".join(mine))


def _shipped(
    session: Session, repo: CodeRepo, since: str | None, until: str
) -> list[tuple[str, str]]:

    merged = session.execute(
        select(CodeChange.created_by, CodeChange.title, CodeChange.merge_commit)
        .where(
            CodeChange.repo_id == repo.id,
            CodeChange.status == "merged",
            CodeChange.merge_commit.is_not(None),
        )
        .order_by(CodeChange.merged_at.desc())
        .limit(200)
    ).all()
    if not merged or since == until:
        return []
    store = service._store(repo)
    inside = engine.ancestors(store, until) - (engine.ancestors(store, since) if since else set())
    return [(m.created_by, m.title) for m in merged if m.merge_commit in inside]
