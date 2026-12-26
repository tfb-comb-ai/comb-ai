from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import datetime, timedelta, timezone
from functools import partial
from typing import Any, cast

import structlog
from sqlalchemy import and_, exists, func, or_, select, tuple_, update
from sqlalchemy.orm import Session, aliased

from contracts.inbox import Inbox, InboxNotice, InboxResource, InboxTodo
from db.code_models import (
    CodeApply,
    CodeChange,
    CodeDeployment,
    CodeEnvironment,
    CodeRef,
    CodeRepo,
    CodeReviewRecord,
    CodeStash,
    FactoryImportSeed,
)
from db.models import CollectionJob, LandingJob, SsoPendingClaim
from db.notices import Notice
from db.space_models import Space, SpaceMember, SpacePerson
from modules.codebase import notices, service, stash, visibility
from modules.codebase.codecs import PRODUCTION
from modules.governance import authorization, spaces
from modules.governance.log_retention import NOTICE_DAYS
from modules.governance.tokens import Principal
from modules.repository import engine

logger = structlog.get_logger(__name__)

LIMIT = 200
DETAIL = 300

RETURNED_DAYS = 14
NOTICE_LIMIT = 100

NOTICE_BATCHES = 10


_INSIDE: dict[tuple[str, str | None], frozenset[str]] = {}


def _inside(repo: CodeRepo, deployment: str, commit: str, live: str | None) -> frozenset[str]:
    found = _INSIDE.get((deployment, live))
    if found is None:
        try:
            store = service._store(repo)
            shipped = engine.ancestors(store, live) if live else set()
            found = frozenset(engine.ancestors(store, commit) - shipped)
        except Exception:  # noqa: BLE001
            logger.exception("inbox_history_failed", deployment=deployment)
            return frozenset()
        if len(_INSIDE) >= 200:
            _INSIDE.clear()
        _INSIDE[(deployment, live)] = found
    return found


def load(session: Session, principal: Principal) -> Inbox:
    rows = _spaces(session, principal)
    out = Inbox(items=_todos(session, principal, rows), notices=_notices(session, principal, rows))
    people: list[InboxTodo | InboxNotice] = [*out.items, *out.notices]
    names = _names(session, principal.tenant_id, {i.actor for i in people if i.actor})
    for item in people:
        item.actor_name = names.get(item.actor) or item.actor
    return out


def _spaces(session: Session, principal: Principal) -> list[tuple[Space, CodeRepo]]:

    rows = session.execute(
        _reach(principal, select(Space, CodeRepo).join(CodeRepo, CodeRepo.space_id == Space.id))
    ).all()
    authorization.remember_operations(session, principal, [space for space, _ in rows])
    return [(space, repo) for space, repo in rows]


def _reach(principal: Principal, query: Any) -> Any:

    return query.outerjoin(
        SpaceMember,
        (SpaceMember.space_id == Space.id) & (SpaceMember.user_id == principal.actor_id),
    ).where(
        Space.tenant_id == principal.tenant_id,
        Space.archived.is_(False),
        spaces._reachable(principal),
    )


def _notices(
    session: Session, principal: Principal, rows: list[tuple[Space, CodeRepo]]
) -> list[InboxNotice]:

    visible = {
        space.id: space
        for space, _repo in rows
        if service._rank(service.level_of(session, principal, space)) >= service._rank("view")
    }
    inside = Notice.space_id.in_(visible)
    query = (
        select(Notice)
        .where(
            Notice.tenant_id == principal.tenant_id,
            Notice.user_id == principal.actor_id,
            Notice.created_at > datetime.now(timezone.utc) - timedelta(days=NOTICE_DAYS),
            or_(inside, Notice.space_id.is_(None)) if principal.is_admin else inside,
        )
        .order_by(Notice.created_at.desc(), Notice.id.desc())
        .limit(NOTICE_LIMIT)
    )

    seen: dict[tuple[str, str, str], bool] = {}
    see_in = _seer(session, principal)

    def can_see(space: Space, kind: str, code: str) -> bool:
        key = (space.id, kind, code)
        if key not in seen:
            seen[key] = see_in(space)(kind, code)
        return seen[key]

    out: list[InboxNotice] = []
    page = query
    for _ in range(NOTICE_BATCHES):
        rows_found = session.scalars(page).all()
        for row in rows_found:
            space = visible.get(row.space_id or "")
            resources = _resources(row.resources)
            if space is None or all(can_see(space, r.kind, r.code) for r in resources):
                out.append(_notice(session, principal, space, row, resources))
            if len(out) == NOTICE_LIMIT:
                return out
        if len(rows_found) < NOTICE_LIMIT:
            break
        last = rows_found[-1]
        page = query.where(tuple_(Notice.created_at, Notice.id) < (last.created_at, last.id))
    return out


def _seer(session: Session, principal: Principal) -> Callable[[Space], Callable[[str, str], bool]]:

    closed: dict[str, set[str]] = {}

    def see_in(space: Space) -> Callable[[str, str], bool]:
        if space.id not in closed:
            closed[space.id] = visibility.closed_kinds(session, principal, space)
        return partial(visibility.can_see, session, principal, space, closed=closed[space.id])

    return see_in


def _notice(
    session: Session,
    principal: Principal,
    space: Space | None,
    row: Notice,
    resources: list[InboxResource],
) -> InboxNotice:
    detail = row.detail
    if space is not None:
        detail = _deploy_error(session, principal, space, row.source, detail)
    return InboxNotice(
        id=row.id,
        kind=cast(Any, row.kind),
        source=cast(Any, row.source),
        ref_id=row.ref_id,
        space_id=row.space_id,
        space_name=space.name if space else "",
        title=row.title,
        resources=resources,
        actor=row.actor,
        detail=detail,
        read=row.read_at is not None,
        at=row.created_at,
    )


def _deploy_error(
    session: Session, principal: Principal, space: Space, source: str, text: str
) -> str:

    if source == "deployment" and text and visibility.closed_kinds(session, principal, space):
        return ""
    return text


def mark_read(session: Session, principal: Principal, ids: list[str]) -> None:
    session.execute(
        update(Notice)
        .where(
            Notice.tenant_id == principal.tenant_id,
            Notice.user_id == principal.actor_id,
            Notice.id.in_(ids),
            Notice.read_at.is_(None),
        )
        .values(read_at=func.now())
        .execution_options(synchronize_session=False)
    )


def _todos(
    session: Session, principal: Principal, rows: list[tuple[Space, CodeRepo]]
) -> list[InboxTodo]:
    reviewable: dict[str, tuple[Space, CodeRepo]] = {}
    editable: dict[str, tuple[Space, CodeRepo]] = {}
    for space, repo in rows:
        rank = service._rank(service.level_of(session, principal, space))
        if rank >= service._rank("review"):
            reviewable[repo.id] = (space, repo)
        if rank >= service._rank("edit"):
            editable[repo.id] = (space, repo)

    out = [
        *_publish_requests(session, principal, reviewable),
        *_apply_requests(session, principal, reviewable),
        *_returned_publishes(session, principal, editable),
        *_my_applies(session, principal, editable),
        *_failed_publishes(session, principal, editable),
    ]
    if principal.is_admin and principal.actor_type == "user":
        own = {
            repo.id: (space, repo)
            for space, repo in rows
            if space.kind == "team" or space.owner_id == principal.actor_id
        }
        out += _import_data(session, own)
        if principal.tenant_id == "default":
            out += _sso_pending(session)
    out.sort(key=lambda item: item.at, reverse=True)

    return (_stale_row_policies(session, principal) + out)[:LIMIT]


def _names(session: Session, tenant_id: str, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    return dict(
        session.execute(
            select(SpacePerson.user_id, SpacePerson.display_name).where(
                SpacePerson.tenant_id == tenant_id, SpacePerson.user_id.in_(ids)
            )
        )
        .tuples()
        .all()
    )


def _resources(raw: Any) -> list[InboxResource]:
    return [
        InboxResource(kind=str(r.get("kind")), code=str(r.get("code")))
        for r in raw or []
        if isinstance(r, dict) and not r.get("follow")
    ]


def _last_reviews(
    session: Session, changes: Iterable[CodeChange]
) -> dict[str, list[CodeReviewRecord]]:
    out: dict[str, list[CodeReviewRecord]] = {}
    ids = [change.id for change in changes]
    if not ids:
        return out
    for review in session.scalars(
        select(CodeReviewRecord)
        .where(CodeReviewRecord.change_id.in_(ids))
        .order_by(CodeReviewRecord.created_at, CodeReviewRecord.id)
    ):
        out.setdefault(review.change_id, []).append(review)
    return out


def _with_head(query: Any) -> Any:

    return query.join(
        CodeRef, (CodeRef.repo_id == CodeChange.repo_id) & (CodeRef.name == CodeChange.branch)
    ).add_columns(CodeRef.commit_sha)


def _publish_requests(
    session: Session, principal: Principal, repos: dict[str, tuple[Space, CodeRepo]]
) -> list[InboxTodo]:

    if not repos:
        return []
    main = aliased(CodeRef)
    rows = session.execute(
        _with_head(
            select(CodeChange).where(CodeChange.repo_id.in_(repos), CodeChange.status == "review")
        )
        .join(main, (main.repo_id == CodeChange.repo_id) & (main.name == service.MAIN))
        .add_columns(main.commit_sha)
        .order_by(CodeChange.updated_at.desc())
        .limit(LIMIT)
    ).all()
    reviews = _last_reviews(session, [change for change, _, _ in rows])
    out = []
    for change, head, trunk in rows:
        space, repo = repos[change.repo_id]
        if principal.actor_id in service._authors(change) and not repo.allow_self_approval:
            continue
        mine = [
            r
            for r in reviews.get(change.id, [])
            if r.reviewer_id == principal.actor_id and r.commit_sha == head
        ]

        done = {"approved"} if change.origin == "draft" else {"approved", "changes_requested"}
        if mine and mine[-1].state in done:
            continue
        if visibility.closed_kinds(session, principal, space):
            try:
                store = service._store(repo)
                base = service._base_files(store, head, trunk)
                files = engine.files_at(store, head)
            except Exception:  # noqa: BLE001
                logger.exception("inbox_change_failed", change=change.id)
                continue
            if visibility.touches_hidden(session, principal, space, base, files):
                continue
        out.append(
            InboxTodo(
                kind="approve",
                source="publish",
                id=change.id,
                space_id=space.id,
                space_name=space.name,
                title=change.title,
                actor=change.created_by,
                at=change.updated_at,
            )
        )
    return out


_APPLY = (
    CodeApply.id,
    CodeApply.repo_id,
    CodeApply.state,
    CodeApply.resources,
    CodeApply.note,
    CodeApply.error,
    CodeApply.created_by,
    CodeApply.approved_by,
    CodeApply.created_at,
    CodeApply.finished_at,
)


def _apply_requests(
    session: Session, principal: Principal, repos: dict[str, tuple[Space, CodeRepo]]
) -> list[InboxTodo]:
    if not repos:
        return []
    see_in = _seer(session, principal)
    out = []
    for row in session.execute(
        select(*_APPLY)
        .where(
            CodeApply.repo_id.in_(repos),
            CodeApply.state == "pending_review",
            CodeApply.created_by != principal.actor_id,
        )
        .order_by(CodeApply.created_at.desc())
        .limit(LIMIT)
    ):
        space, _repo = repos[row.repo_id]
        see = see_in(space)
        if not all(
            see(str(r.get("kind")), str(r.get("code")))
            for r in row.resources or []
            if isinstance(r, dict)
        ):
            continue
        out.append(
            _apply_todo(
                "approve",
                space,
                row,
                title=notices.apply_title(row.note, row.resources),
                actor=row.created_by,
                at=row.created_at,
            )
        )
    return out


def _apply_todo(
    kind: Any, space: Space, row: Any, *, title: str, actor: str, at: datetime
) -> InboxTodo:
    resources = _resources(row.resources)
    return InboxTodo(
        kind=kind,
        source="apply",
        id=row.id,
        space_id=space.id,
        space_name=space.name,
        title=title,
        resources=resources,
        actor=actor,
        detail="" if kind == "approve" else (row.error or "")[:DETAIL],
        at=at,
    )


def _returned_publishes(
    session: Session, principal: Principal, repos: dict[str, tuple[Space, CodeRepo]]
) -> list[InboxTodo]:

    if not repos:
        return []
    rows = session.execute(
        _with_head(
            select(CodeChange).where(
                CodeChange.repo_id.in_(repos),
                CodeChange.status == "open",
                CodeChange.created_by == principal.actor_id,
            )
        ).limit(LIMIT)
    ).all()
    reviews = _last_reviews(session, [change for change, _ in rows])
    since = datetime.now(timezone.utc) - timedelta(days=RETURNED_DAYS)
    out = []
    for change, head in rows:
        found = reviews.get(change.id)
        last = found[-1] if found else None
        if last is None or last.state != "changes_requested" or last.commit_sha != head:
            continue
        if last.created_at < since:
            continue
        space, _repo = repos[change.repo_id]
        out.append(
            InboxTodo(
                kind="returned",
                source="publish",
                id=change.id,
                space_id=space.id,
                space_name=space.name,
                title=change.title,
                actor=last.reviewer_id,
                detail=last.comment[:DETAIL],
                at=last.created_at,
            )
        )
    return out


def _my_applies(
    session: Session, principal: Principal, repos: dict[str, tuple[Space, CodeRepo]]
) -> list[InboxTodo]:

    if not repos:
        return []
    kept = exists().where(
        CodeStash.repo_id == CodeApply.repo_id,
        CodeStash.user_id == principal.actor_id,
        CodeApply.resources.contains(
            func.jsonb_build_array(
                func.jsonb_build_object("kind", CodeStash.kind, "code", CodeStash.code)
            )
        ),
    )
    since = datetime.now(timezone.utc) - timedelta(days=RETURNED_DAYS)
    rows = session.execute(
        select(*_APPLY, kept.label("kept"), CodeApply.request.has_key("copy").label("copied"))
        .where(
            CodeApply.repo_id.in_(repos),
            CodeApply.created_by == principal.actor_id,
            func.coalesce(CodeApply.finished_at, CodeApply.created_at) > since,
            or_(
                CodeApply.state == "returned",
                and_(CodeApply.state.in_(("failed", "stale")), kept),
            ),
        )
        .order_by(CodeApply.created_at.desc())
        .limit(LIMIT)
    ).all()
    if not rows:
        return []
    later = aliased(CodeApply)
    newer = session.execute(
        select(later.repo_id, later.created_at, later.resources).where(
            later.repo_id.in_({row.repo_id for row in rows}),
            later.created_by == principal.actor_id,
            later.created_at > min(row.created_at for row in rows),
        )
    ).all()
    see_in = _seer(session, principal)
    out = []
    for row in rows:
        mine = {(r.kind, r.code) for r in _resources(row.resources)}
        redone = {
            (r.kind, r.code)
            for repo_id, at, resources in newer
            if repo_id == row.repo_id and at > row.created_at
            for r in _resources(resources)
        }
        if mine <= redone:
            continue

        stashed = any(
            r.get("op") == "save" and r.get("kind") in stash.KINDS and not r.get("follow")
            for r in row.resources
        )
        if row.state == "returned" and stashed and not row.copied and not row.kept:
            continue

        if row.state != "returned" and (not stashed or row.copied):
            continue
        space, _repo = repos[row.repo_id]
        returned = row.state == "returned"
        out.append(
            _apply_todo(
                "returned" if returned else "failed",
                space,
                row,
                title=notices.apply_title(
                    row.note,
                    row.resources,
                    see_in(space),
                ),
                actor=(row.approved_by or "") if returned else "",
                at=row.finished_at or row.created_at,
            )
        )
    return out


def _failed_publishes(
    session: Session, principal: Principal, repos: dict[str, tuple[Space, CodeRepo]]
) -> list[InboxTodo]:

    if not repos:
        return []
    latest = session.execute(
        select(
            CodeDeployment.id,
            CodeDeployment.status,
            CodeDeployment.commit_sha,
            CodeDeployment.error,
            CodeDeployment.created_by,
            CodeDeployment.created_at,
            CodeDeployment.finished_at,
            CodeDeployment.state["trigger"].astext.label("trigger"),
            CodeEnvironment.repo_id,
            CodeEnvironment.deployed_commit,
        )
        .join(CodeEnvironment, CodeEnvironment.id == CodeDeployment.environment_id)
        .where(
            CodeEnvironment.repo_id.in_(repos),
            CodeEnvironment.name == PRODUCTION,
            CodeDeployment.kind == "deploy",
        )
        .distinct(CodeDeployment.environment_id)
        .order_by(CodeDeployment.environment_id, CodeDeployment.created_at.desc())
    ).all()
    failed = [row for row in latest if row.status == "failed"]
    if not failed:
        return []
    merged: dict[str, list[Any]] = {}
    for change in session.execute(
        select(CodeChange.repo_id, CodeChange.merge_commit, CodeChange.title)
        .where(
            CodeChange.repo_id.in_({row.repo_id for row in failed}),
            CodeChange.created_by == principal.actor_id,
            CodeChange.status == "merged",
            CodeChange.merge_commit.is_not(None),
        )
        .order_by(CodeChange.merged_at.desc())
        .limit(LIMIT)
    ):
        merged.setdefault(change.repo_id, []).append(change)
    out = []
    for row in failed:
        space, repo = repos[row.repo_id]
        started = row.created_by == principal.actor_id and row.trigger in (None, "row_policy")
        waiting = None
        if merged.get(repo.id):
            inside = _inside(repo, row.id, row.commit_sha, row.deployed_commit)
            waiting = next((c for c in merged[repo.id] if c.merge_commit in inside), None)
        if waiting is None and not started:
            continue
        out.append(
            InboxTodo(
                kind="failed",
                source="publish",
                id=row.id,
                space_id=space.id,
                space_name=space.name,
                title=waiting.title if waiting else "",
                detail=_deploy_error(
                    session, principal, space, "deployment", (row.error or "")[:DETAIL]
                ),
                at=row.finished_at or row.created_at,
            )
        )
    return out


def _import_data(session: Session, repos: dict[str, tuple[Space, CodeRepo]]) -> list[InboxTodo]:

    if not repos:
        return []
    active = ("queued", "running")
    seed = FactoryImportSeed
    rows = session.execute(
        select(
            seed.repo_id,
            func.count(func.distinct(func.concat(seed.kind, ":", seed.code))),
            func.max(seed.created_at),
        )
        .where(
            seed.repo_id.in_(repos),
            seed.used_at.is_(None),
            seed.staged.is_(False),
            seed.copy_from.is_(None),
            ~exists().where(CollectionJob.id == seed.job_id, CollectionJob.status.in_(active)),
            ~exists().where(LandingJob.id == seed.job_id, LandingJob.status.in_(active)),
        )
        .group_by(seed.repo_id)
    )
    return [
        InboxTodo(
            kind="import_data",
            id=repos[repo_id][0].id,
            space_id=repos[repo_id][0].id,
            space_name=repos[repo_id][0].name,
            count=count,
            at=at,
        )
        for repo_id, count, at in rows
    ]


def _sso_pending(session: Session) -> list[InboxTodo]:
    count, at = session.execute(
        select(func.count(), func.max(SsoPendingClaim.updated_at)).where(
            SsoPendingClaim.status == "pending"
        )
    ).one()
    return [InboxTodo(kind="sso_pending", id="sso_pending", count=count, at=at)] if count else []


def _stale_row_policies(session: Session, principal: Principal) -> list[InboxTodo]:

    from db.models import TableAsset
    from db.row_policy_models import RowPolicy
    from modules.governance import row_policy

    reached = list(session.scalars(_reach(principal, select(Space))))
    authorization.remember_operations(session, principal, reached)
    managed = {
        space.id: space
        for space in reached
        if "rowpolicy.manage" in spaces.permissions(session, principal, space)
        and (not principal.is_admin or space.kind == "team" or space.owner_id == principal.actor_id)
    }
    scope: Any = RowPolicy.space_id.in_(managed)
    if principal.is_admin:
        scope = or_(scope, RowPolicy.space_id.is_(None))
    now = datetime.now(timezone.utc)
    policies = list(
        session.scalars(select(RowPolicy).where(RowPolicy.tenant_id == principal.tenant_id, scope))
    )
    assets = {
        a.id: a
        for a in session.scalars(
            select(TableAsset).where(TableAsset.id.in_({p.dataset_id for p in policies}))
        )
    }
    stale: dict[str, Any] = {}
    out: list[InboxTodo] = []
    for policy in policies:
        asset = assets.get(policy.dataset_id)
        if asset is None:
            continue
        if asset.id not in stale:
            try:
                with session.begin_nested():
                    stale[asset.id] = row_policy.table_stale(session, asset, now)
            except Exception:  # noqa: BLE001
                logger.exception("row_policy_stale_failed", policy=policy.id, table=asset.id)
                stale[asset.id] = None
        found = stale[asset.id]
        if found is None:
            continue
        space = managed.get(policy.space_id or "")
        out.append(
            InboxTodo(
                kind="row_policy_stale",
                id=policy.id,
                space_id=policy.space_id,
                space_name=space.name if space else "",
                title=policy.name,
                detail=asset.name or asset.id,
                stale=found[0],
                at=found[1] or now,
            )
        )
    return out
