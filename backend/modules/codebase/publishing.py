from __future__ import annotations

import contextlib
import re
from collections.abc import Iterable, Sequence
from datetime import datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from contracts.code import (
    CodeChangedResource,
    CodeCleanupRequest,
    CodeCleanupResult,
    CodeConflictItem,
    CodeDraft,
    CodeIssue,
    CodeLevel,
    CodeMergeability,
    CodePreflight,
    CodePresenceBeat,
    CodePresenceUser,
    CodePublication,
    CodePublishBlocker,
    CodePublishOutcome,
    CodePublishRecord,
    CodePublishRequestItem,
    CodePublishResult,
    CodeRestoreResult,
    CodeReturned,
    CodeReviewCreate,
    CodeStaleness,
    CodeStaleResource,
    CodeSyncRequest,
    CodeSyncResult,
)
from contracts.code import (
    CodePresence as CodePresenceOut,
)
from contracts.errors import ConflictError, ForbiddenError
from contracts.semantic_model import SemanticModelDraft
from db.code_models import CodeChange, CodeDeployment, CodePresence, CodeRepo
from db.space_models import SpacePerson
from modules.codebase import (
    access,
    applying,
    codecs,
    deploy,
    resources,
    service,
    visibility,
)
from modules.codebase.codecs import MANIFEST_OF, Kind
from modules.codebase.merging import Merger, manifest_name
from modules.governance import collection_execution, native_sql
from modules.governance.audit import record
from modules.governance.tokens import Principal
from modules.repository import engine

DRAFT_TITLE = "草稿"
KIND_LABELS = {
    "dataset": "数据集",
    "model": "模型",
    "chart": "图表",
    "dashboard": "看板",
    "dataapp": "数据应用",
    "graphic": "可视化图表",
    "perspective": "透视表",
    "table": "表资产",
    "workflow": "工作流",
    "script": "脚本",
}


def changed_items(
    diff: Sequence[tuple[str, str]], universe: Iterable[str]
) -> list[tuple[str, str, str, str]]:

    status_of = dict(diff)
    kinds: dict[str, set[Kind]] = {}
    for path in universe:
        directory, _, name = path.rpartition("/")
        manifest_kind = codecs.MANIFESTS.get(name)
        if manifest_kind is not None and directory:
            kinds.setdefault(directory, set()).add(manifest_kind)

    forced: dict[str, str] = {}
    for directory, found in kinds.items():
        if {"dataset", "table"} <= found:
            ds = status_of.get(f"{directory}/dataset.yaml")
            tb = status_of.get(f"{directory}/table.yaml")
            before, after = ds == "added" and tb != "added", ds == "deleted" and tb != "deleted"
            if before or after:
                forced[directory] = "deleted" if before else "added"
            else:
                found.discard("table")
    nearest = sorted(kinds, key=len, reverse=True)
    out: dict[tuple[str, str], tuple[str, str, str, str]] = {}

    def add(kind: Kind, directory: str, status: str) -> None:
        key = (kind, directory.rpartition("/")[2])
        prev = out.get(key)
        if prev is None:
            out[key] = (kind, key[1], status, directory)
            return

        kept = prev[3]
        if status_of.get(f"{kept}/{MANIFEST_OF[kind]}") == "deleted":
            kept = directory
        out[key] = (kind, key[1], prev[2] if prev[2] == status else "modified", kept)

    def status(kind: Kind, directory: str) -> str:
        if kind == "table" and directory in forced:
            return forced[directory]
        return status_of.get(f"{directory}/{MANIFEST_OF[kind]}") or "modified"

    for directory, table_status in forced.items():
        add("table", directory, table_status)
    for path, change in diff:
        directory, _, name = path.rpartition("/")
        manifest_kind = codecs.MANIFESTS.get(name)
        if manifest_kind is not None and manifest_kind in kinds.get(directory, ()):
            add(manifest_kind, directory, status(manifest_kind, directory))
            continue
        owner = next((d for d in nearest if path.startswith(d + "/")), None)
        if owner is None:
            out.setdefault(("file", path), ("file", path, change, ""))
            continue
        for kind in sorted(kinds[owner]):
            add(kind, owner, status(kind, owner))
    return list(out.values())


def warnings_of(
    issues: list[CodeIssue], *, directories: list[str], files: list[str]
) -> list[CodeIssue]:

    prefixes = tuple(d + "/" for d in directories if d)
    mine = [
        i
        for i in issues
        if i.severity == "warning" and (i.path.startswith(prefixes) or i.path in files)
    ]
    return mine[:20]


def changed_resources(changed: Iterable[str], universe: Iterable[str]) -> list[tuple[str, str]]:

    items = changed_items([(path, "modified") for path in changed], universe)
    return [(kind, code) for kind, code, _status, _directory in items]


def _mine(session: Session, repo: CodeRepo, principal: Principal) -> CodeChange | None:
    return session.scalar(
        select(CodeChange)
        .where(
            CodeChange.repo_id == repo.id,
            CodeChange.created_by == principal.actor_id,
            CodeChange.origin == "draft",
            CodeChange.status.in_(service.EDITABLE),
        )
        .order_by(CodeChange.updated_at.desc())
        .limit(1)
    )


def _name_of(session: Session, tenant_id: str, user_id: str) -> str:

    return (
        session.scalar(
            select(SpacePerson.display_name).where(
                SpacePerson.tenant_id == tenant_id, SpacePerson.user_id == user_id
            )
        )
        or user_id
    )


def _returned(session: Session, change: CodeChange, head: str) -> CodeReturned | None:

    if change.status != "open":
        return None
    reviews = service._reviews(session, change)
    last = reviews[-1] if reviews else None
    if last is None or last.state != "changes_requested" or last.commit_sha != head:
        return None
    return CodeReturned(
        by=last.reviewer_id,
        by_name=_name_of(session, change.tenant_id, last.reviewer_id),
        comment=last.comment,
        at=last.created_at,
    )


def _view(session: Session, repo: CodeRepo, change: CodeChange) -> CodeDraft:
    store = service._store(repo)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    base = service._base_files(store, head, main)
    now = service._overlay(engine.files_at(store, head), service._work(session, change))
    diff = engine.diff(base, now)
    paths = [path for path, _kind in diff]
    return CodeDraft(
        id=change.id,
        status=change.status,
        head=head,
        updated_at=change.updated_at,
        changed=len(changed_resources(paths, [*base, *now])),
        returned=_returned(session, change, head),
        items=[
            CodeChangedResource(kind=kind, code=code, name=code, status=status)
            for kind, code, status, _directory in changed_items(diff, [*base, *now])
        ],
    )


def _catch_up(session: Session, repo: CodeRepo, change: CodeChange, principal: Principal) -> None:

    if change.status != "open" or service._pending(session, change.id):
        return
    branch = service._ref(session, repo, change.branch)
    main = service._ref(session, repo, service.MAIN).commit_sha
    if branch.commit_sha == main or not engine.is_ancestor(
        service._store(repo), branch.commit_sha, main
    ):
        return

    with contextlib.suppress(ConflictError):
        service._move_ref(session, repo, branch, main, principal)


def get_draft(session: Session, principal: Principal, space_id: str) -> CodeDraft | None:
    _space, repo, _level = service._access(session, principal, space_id, "view")
    change = _mine(session, repo, principal)
    if change is None:
        return None
    _catch_up(session, repo, change, principal)
    return _view(session, repo, change)


def my_draft_id(session: Session, principal: Principal, space_id: str) -> str | None:

    _space, repo, level = service._peek(session, principal, space_id)
    if repo is None or level == "none":
        return None
    change = _mine(session, repo, principal)
    return change.id if change else None


def ensure_draft(session: Session, principal: Principal, space_id: str) -> CodeDraft:

    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    change = _mine(session, repo, principal)
    if change is None:
        change = service._new_change(session, principal, space, repo, DRAFT_TITLE, origin="draft")
    else:
        _catch_up(session, repo, change, principal)
    return _view(session, repo, change)


def discard_draft(session: Session, principal: Principal, space_id: str) -> None:

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    change = _mine(session, repo, principal)
    if change is not None:
        service.set_closed(session, principal, space_id, change.id, True)


def title_of(names: list[str]) -> str:

    shown = "、".join(names[:3])
    return f"修改 {shown}" + (f" 等 {len(names)} 项" if len(names) > 3 else "")


def _known_names(
    session: Session, principal: Principal, space_id: str, change: CodeChange, *, deleted: bool
) -> dict[tuple[str, str], str]:

    known: dict[tuple[str, str], str] = {}
    if deleted:
        for item in resources.list_resources(session, principal, space_id, None):
            known[(item.kind, item.code)] = item.name
    for item in resources.list_resources(session, principal, space_id, change.id):
        known[(item.kind, item.code)] = item.name
    return known


def _label(kind: str, code: str, known: dict[tuple[str, str], str]) -> str:

    if kind == "file":
        return code
    return f"{KIND_LABELS.get(kind, kind)} {known.get((kind, code)) or code}"


def _admin_only(
    items: Sequence[tuple[str, str, str, str]],
    known: dict[tuple[str, str], str],
    datasets_ok: bool = False,
) -> list[str]:

    kinds = ("workflow",) if datasets_ok else ("dataset", "workflow")
    return [
        _label(kind, code, known)
        for kind, code, status, _directory in items
        if kind in kinds and status != "deleted"
    ]


def _datasets_ok(session: Session, principal: Principal, repo: CodeRepo) -> bool:
    try:
        collection_execution.require_dataset_action(session, principal, repo.space_id, "publish")
    except ForbiddenError:
        return False
    return True


def _blocked(*blockers: CodePublishBlocker) -> CodePublishResult:
    return CodePublishResult(state="blocked", blockers=list(blockers))


def _blockers_for(
    session: Session,
    repo: CodeRepo,
    store: service.ObjectStore,
    *,
    main: str,
    head: str,
    theirs: engine.Files,
) -> tuple[list[CodePublishBlocker], engine.Files]:

    if not engine.diff(service._base_files(store, head, main), theirs):
        return [CodePublishBlocker(kind="empty", message="没有可发布的改动")], {}
    result = engine.merge_commits(
        store,
        main,
        head,
        ours_label="线上",
        theirs_label="你的草稿",
        theirs_files=theirs,
        merger=Merger.for_commits(store, main, head, theirs_files=theirs, mine_is_ours=False),
    )
    if result.conflicts:
        blocker = CodePublishBlocker(
            kind="conflict",
            message="这些内容在你开始修改之后被别人改过，需要先合并最新的修改再发布",
            paths=result.conflicts,
        )
        return [blocker], {}
    introduced = service._new_errors(
        session, repo, store, engine.files_at(store, main), result.files
    )
    if introduced:
        first = "；".join(f"{i.path}：{i.message}" for i in introduced[:5])
        blocker = CodePublishBlocker(
            kind="error",
            message=f"有 {len(introduced)} 处错误，修好之后才能发布：{first}",
            paths=list(dict.fromkeys(i.path for i in introduced)),
        )
        return [blocker], {}
    policy = _missing_row_policy(session, repo, result.files)
    if policy:
        return [policy], {}
    return [], result.files


def _require_models_settled(
    session: Session,
    repo: CodeRepo,
    store: service.ObjectStore,
    merged: engine.Files,
    items: list[tuple[str, str, str, str]],
) -> None:

    keys = [(kind, code) for kind, code, status, _dir in items if status != "deleted"]
    if not keys:
        return
    texts = {path: engine.get_blob(store, blob).decode() for path, blob in merged.items()}
    applying.require_models_settled(session, repo, texts, keys)


def _missing_row_policy(
    session: Session, repo: CodeRepo, files: engine.Files
) -> CodePublishBlocker | None:

    env = deploy.production_environment(session, repo)
    chosen = env.row_policies if env is not None else {}
    found, _issues = codecs.discover(files)
    missing = [r.code for r in found if r.kind == "model" and r.code not in chosen]
    if not missing:
        return None
    return CodePublishBlocker(
        kind="row_policy",
        message=deploy.row_policy_missing(
            missing,
            new=not any(_published(session, repo, code) for code in missing),
            then="发布",
        ),
        paths=missing,
    )


def _published(session: Session, repo: CodeRepo, code: str) -> bool:
    from db.models import SemanticModel
    from modules.codebase import instances

    instance = instances.resolve(
        session, "model", repo.tenant_id, deploy.PRODUCTION, repo.space_id, code
    )
    return session.get(SemanticModel, instance) is not None


def _needs_admin(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    store: service.ObjectStore,
    files: engine.Files,
    changed: list[str],
) -> CodePublishBlocker | None:

    if principal.is_admin:
        return None
    texts = {path: engine.get_blob(store, blob).decode() for path, blob in files.items()}
    decoded, _issues = resources._decode_all(session, repo, texts)
    names = list(changed)
    for item in decoded:
        if item.resource.kind != "model" or not isinstance(item.definition, SemanticModelDraft):
            continue
        try:
            native_sql.require_safe_publication(principal, item.definition)
        except ForbiddenError:
            names.append(f"{KIND_LABELS['model']} {item.name or item.resource.code}")
    if not names:
        return None
    return CodePublishBlocker(
        kind="needs_admin",
        message="这些内容上线需要平台管理员，请联系平台管理员来发布：" + "、".join(names),
        paths=names,
    )


def _waits_for_approval(check: CodeMergeability) -> bool:

    return (
        check.approvals < check.required_approvals
        or bool(check.owners_missing)
        or any("主线受保护" in reason or "评审人要求修改" in reason for reason in check.reasons)
    )


def _approval(
    repo: CodeRepo, level: CodeLevel, principal: Principal, change: CodeChange
) -> Literal["none", "self", "needed"]:

    if not service._protected(repo):
        return "none"
    can = (
        service._rank(level) >= service._rank("review")
        and (repo.allow_self_approval or principal.actor_id not in service._authors(change))
        and repo.required_approvals <= 1
    )
    return "self" if can else "needed"


def waiting_reason(
    repo: CodeRepo, level: CodeLevel, principal: Principal, change: CodeChange, needs_admin: bool
) -> str:

    if needs_admin:
        return (
            "这次的内容（要构建的数据集、工作流或原生 SQL）只有平台管理员能上线，"
            "已交给平台管理员批准"
        )
    if service._rank(level) < service._rank("review"):
        return "你在这个空间是编辑权限，批准不了自己的发布：请空间管理员在右上角的铃铛里批准"
    if repo.required_approvals > 1:
        return (
            f"这个空间的规则是发布要 {repo.required_approvals} 人批准：请有批准权的同事在右上角的"
            "铃铛里批准；规则在「代码仓库（高级）→ 设置」里改"
        )
    if not repo.allow_self_approval and principal.actor_id in service._authors(change):
        return (
            "这个空间的规则是不能批准自己的发布"
            "（「代码仓库（高级）→ 设置」里没开「发布人可以批准自己的修改」）："
            "请有批准权的同事在右上角的铃铛里批准，或由空间管理员打开这个设置"
        )
    return "这个空间发布要有人批准：请有批准权的同事在右上角的铃铛里批准"


def _not_permitted(
    session: Session,
    principal: Principal,
    space: object,
    change: CodeChange,
    items: Sequence[tuple[str, str, str, str]],
    base: dict[str, str],
    theirs: dict[str, str],
) -> CodePublishBlocker | None:

    from modules.governance import metric_code

    problems = metric_code.certified_denied(session, principal, principal.tenant_id, base, theirs)
    if change.created_by == principal.actor_id:
        problems += access.denied(session, principal, space, [(k, c, s) for k, c, s, _d in items])
    if not problems:
        return None
    return CodePublishBlocker(
        kind="error",
        message="这些内容你没有权限修改，请从草稿里撤掉它们再发布：" + "；".join(problems[:5]),
        paths=[p.split("：", 1)[0] for p in problems],
    )


def preflight(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodePreflight:

    space, repo, level = service._access(session, principal, space_id, "edit")
    change = service._change(session, repo, change_id)
    if change.created_by != principal.actor_id and service._rank(level) < service._rank("review"):
        raise ForbiddenError("只能看自己的草稿")
    store = service._store(repo)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    theirs = engine.files_at(store, head)
    if change.created_by == principal.actor_id:
        theirs = service._overlay(theirs, service._work(session, change))
    base = service._base_files(store, head, main)
    items = changed_items(engine.diff(base, theirs), [*base, *theirs])
    known = _known_names(
        session, principal, space_id, change, deleted=any(i[2] == "deleted" for i in items)
    )
    blockers, merged = _blockers_for(session, repo, store, main=main, head=head, theirs=theirs)
    if not blockers:
        denied = _not_permitted(session, principal, space, change, items, base, theirs)
        blockers = [denied] if denied else []
    if not blockers:
        blocker = _needs_admin(
            session,
            principal,
            repo,
            store,
            merged,
            _admin_only(items, known, _datasets_ok(session, principal, repo)),
        )
        blockers = [blocker] if blocker else []
    issues = resources.check(session, principal, space_id, change.id).issues
    return CodePreflight(
        changes=[
            CodeChangedResource(
                kind=kind,
                code=code,
                name=code if kind == "file" else known.get((kind, code)) or code,
                status=status,
            )
            for kind, code, status, _dir in items
        ],
        affected=resources.impact(session, principal, space_id, change.id).affected,
        blockers=blockers,
        warnings=warnings_of(
            issues,
            directories=[d for _k, _c, _s, d in items if d],
            files=[c for k, c, _s, _d in items if k == "file"],
        ),
        approval=_approval(repo, level, principal, change),
    )


def publish(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    note: str,
    *,
    ask_admin: bool = False,
) -> CodePublishResult:

    space, repo, level = service._access(session, principal, space_id, "edit", write=True)
    applying.require_no_model_apply(session, repo)
    change = service._change(session, repo, change_id, lock=True)
    if change.created_by != principal.actor_id and service._rank(level) < service._rank("review"):
        raise ForbiddenError("只能发布自己的草稿")
    service._editable(change)
    store = service._store(repo)
    service._commit_work(session, repo, change, store, principal, note)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    now = engine.files_at(store, head)
    blockers, merged = _blockers_for(session, repo, store, main=main, head=head, theirs=now)
    if blockers:
        return _blocked(*blockers)

    base = service._base_files(store, head, main)
    items = changed_items(engine.diff(base, now), [*base, *now])
    known = _known_names(
        session, principal, space_id, change, deleted=any(i[2] == "deleted" for i in items)
    )
    names = [_label(kind, code, known) for kind, code, _status, _dir in items]
    denied = _not_permitted(session, principal, space, change, items, base, now)
    if denied:
        return _blocked(denied)
    _require_models_settled(session, repo, store, merged, items)
    blocker = _needs_admin(
        session,
        principal,
        repo,
        store,
        merged,
        _admin_only(items, known, _datasets_ok(session, principal, repo)),
    )
    if blocker and not ask_admin:
        return _blocked(blocker)

    if note or change.origin == "draft":
        change.title = (note or title_of(names))[:200]

    protected = service._protected(repo)
    if (protected or blocker) and change.status == "open":
        service.submit(session, principal, space_id, change.id)
    if blocker:
        return CodePublishResult(state="awaiting_approval", needs_admin=True)
    can_approve = service._rank(level) >= service._rank("review") and (
        repo.allow_self_approval or principal.actor_id not in service._authors(change)
    )
    if protected and can_approve:
        service.review(
            session, principal, space_id, change.id, CodeReviewCreate(state="approved", comment="")
        )
    check, _result = service._mergeability(session, space, repo, change, store, level)
    if not check.can_merge:
        if protected and _waits_for_approval(check):
            return CodePublishResult(state="awaiting_approval")
        raise ConflictError("当前不能发布：" + "；".join(check.reasons))

    return _merge_now(session, principal, space_id, repo, change)


def _merge_now(
    session: Session, principal: Principal, space_id: str, repo: CodeRepo, change: CodeChange
) -> CodePublishResult:

    detail = service.merge(session, principal, space_id, change.id)
    deploy.after_merge(session, principal, space_id)
    row = deploy.deployment_for(session, repo, detail.merge_commit or "")
    return CodePublishResult(
        state="published",
        merge_commit=detail.merge_commit,
        deployment_id=row.id if row else None,
    )


def approve(
    session: Session, principal: Principal, space_id: str, change_id: str, comment: str
) -> CodePublishResult:

    space, repo, level = service._access(session, principal, space_id, "review", write=True)
    applying.require_no_model_apply(session, repo)
    change = service._change(session, repo, change_id, lock=True)
    if change.status != "review":
        raise ConflictError("这个申请已经处理过了：已发布、已撤回或已放弃")
    if service._pending(session, change.id):
        raise ConflictError("申请人在申请之后又改了内容，需要 TA 重新申请后才能批准")
    store = service._store(repo)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    now = engine.files_at(store, head)
    if visibility.touches_hidden(
        session, principal, space, service._base_files(store, head, main), now
    ):
        raise ForbiddenError(visibility.REVIEW_BLOCKED)
    blockers, merged = _blockers_for(session, repo, store, main=main, head=head, theirs=now)
    if blockers:
        return _blocked(*blockers)
    base = service._base_files(store, head, main)
    items = changed_items(engine.diff(base, now), [*base, *now])
    known = _known_names(
        session, principal, space_id, change, deleted=any(i[2] == "deleted" for i in items)
    )
    _require_models_settled(session, repo, store, merged, items)
    blocker = _needs_admin(
        session,
        principal,
        repo,
        store,
        merged,
        _admin_only(items, known, _datasets_ok(session, principal, repo)),
    )
    if blocker:
        return _blocked(blocker)
    service.review(
        session, principal, space_id, change.id, CodeReviewCreate(state="approved", comment=comment)
    )
    check, _result = service._mergeability(session, space, repo, change, store, level)
    if check.can_merge:
        return _merge_now(session, principal, space_id, repo, change)
    if _waits_for_approval(check):
        return CodePublishResult(state="awaiting_approval")
    raise ConflictError("当前不能发布：" + "；".join(check.reasons))


RESULT_DAYS = 14
LIST_LIMIT = 50


def list_requests(
    session: Session, principal: Principal, space_id: str, change_id: str | None = None
) -> list[CodePublishRequestItem]:

    space, repo, level = service._peek(session, principal, space_id)
    if repo is None or service._rank(level) < service._rank("review"):
        return []
    store = service._store(repo)
    main = service._ref(session, repo, service.MAIN).commit_sha
    query = select(CodeChange).where(CodeChange.repo_id == repo.id, CodeChange.status == "review")
    if change_id is not None:
        query = query.where(CodeChange.id == change_id)
    rows = session.scalars(query.order_by(CodeChange.updated_at.desc()))
    out: list[CodePublishRequestItem] = []
    for change in rows:
        if principal.actor_id in service._authors(change) and not repo.allow_self_approval:
            continue
        head = service._ref(session, repo, change.branch).commit_sha
        base, now = service._base_files(store, head, main), engine.files_at(store, head)
        if visibility.touches_hidden(session, principal, space, base, now):
            continue
        mine = [r for r in service._reviews(session, change) if r.reviewer_id == principal.actor_id]
        out.append(
            CodePublishRequestItem(
                id=change.id,
                title=change.title,
                created_by=change.created_by,
                created_by_name=_name_of(session, change.tenant_id, change.created_by),
                updated_at=change.updated_at,
                changed=len(changed_items(engine.diff(base, now), [*base, *now])),
                stale_work=service._pending(session, change.id),
                my_review=mine[-1].state if mine and mine[-1].commit_sha == head else "none",
            )
        )
        if len(out) >= LIST_LIMIT:
            break
    return out


def list_results(session: Session, principal: Principal, space_id: str) -> list[CodePublishOutcome]:

    _space, repo, _level = service._access(session, principal, space_id, "view")
    since = service._now() - timedelta(days=RESULT_DAYS)
    rows = session.scalars(
        select(CodeChange)
        .where(
            CodeChange.repo_id == repo.id,
            CodeChange.origin == "draft",
            CodeChange.created_by == principal.actor_id,
            CodeChange.status == "merged",
            CodeChange.merged_by.is_not(None),
            CodeChange.merged_by != principal.actor_id,
            CodeChange.merged_at >= since,
        )
        .order_by(CodeChange.merged_at.desc())
        .limit(20)
    )
    return [
        CodePublishOutcome(
            id=change.id,
            title=change.title,
            merged_by=change.merged_by or "",
            merged_by_name=_name_of(session, change.tenant_id, change.merged_by or ""),
            merged_at=change.merged_at or change.updated_at,
        )
        for change in rows
    ]


def return_request(
    session: Session, principal: Principal, space_id: str, change_id: str, comment: str
) -> CodeDraft:

    _space, repo, _level = service._access(session, principal, space_id, "review", write=True)
    change = service._change(session, repo, change_id, lock=True)
    if change.status != "review":
        raise ConflictError("这个申请已经处理过了：已发布、已撤回或已放弃")
    service.review(
        session,
        principal,
        space_id,
        change.id,
        CodeReviewCreate(state="changes_requested", comment=comment),
    )
    change.status = "open"
    record(session, actor=principal, action="code.change.return", resource=change.id, detail={})
    session.flush()
    return _view(session, repo, change)


def withdraw(session: Session, principal: Principal, space_id: str, change_id: str) -> CodeDraft:

    _space, repo, level = service._access(session, principal, space_id, "edit", write=True)
    change = service._change(session, repo, change_id, lock=True)
    if change.created_by != principal.actor_id and service._rank(level) < service._rank("review"):
        raise ForbiddenError("只能撤回自己的申请")
    if change.status != "review":
        raise ConflictError("这份草稿没有在等批准")
    change.status = "open"
    change.updated_at = service._now()
    record(session, actor=principal, action="code.change.withdraw", resource=change.id, detail={})
    session.flush()
    return _view(session, repo, change)


def _liveness(
    session: Session, repo: CodeRepo, store: service.ObjectStore, commit: str
) -> tuple[bool, CodeDeployment | None]:

    env = deploy.production_environment(session, repo)
    deployed = env.deployed_commit if env else None
    live = bool(deployed and (deployed == commit or engine.is_ancestor(store, commit, deployed)))
    return live, deploy.deployment_for(session, repo, commit)


def publication(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodePublication:

    _space, repo, _level = service._access(session, principal, space_id, "view")
    change = service._change(session, repo, change_id)
    commit = change.merge_commit
    if change.status != "merged" or not commit:
        return CodePublication(merged=False, merge_commit=None, live=False, deployment=None)
    live, row = _liveness(session, repo, service._store(repo), commit)
    return CodePublication(
        merged=True,
        merge_commit=commit,
        live=live,
        deployment=deploy._summary(row, deploy.viewer(session, principal, space_id))
        if row
        else None,
    )


RECORD_CHANGES = 8


def list_records(
    session: Session,
    principal: Principal,
    space_id: str,
    limit: int = 20,
    before: datetime | None = None,
    touching: tuple[str, str] | None = None,
) -> list[CodePublishRecord]:

    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise service.code_forbidden(level, "view")
    if repo is None:
        return []
    store = service._store(repo)
    who = deploy.viewer(session, principal, space_id)
    query = (
        select(CodeChange)
        .where(
            CodeChange.repo_id == repo.id,
            CodeChange.status == "merged",
            CodeChange.merge_commit.is_not(None),
        )
        .order_by(CodeChange.merged_at.desc(), CodeChange.id.desc())
        .limit(limit)
    )
    if before is not None:
        query = query.where(CodeChange.merged_at < before)
    out: list[CodePublishRecord] = []
    for change in session.scalars(query):
        commit = change.merge_commit or ""
        parents = engine.read_commit(store, commit).parents
        pre = engine.files_at(store, parents[0]) if parents else {}
        post = engine.files_at(store, commit)
        items = changed_items(engine.diff(pre, post), [*pre, *post])
        shown = items[:RECORD_CHANGES]
        if touching is not None:
            hit = [i for i in items if (i[0], i[1]) == touching]
            if not hit:
                continue
            if hit[0] not in shown:
                shown = [*items[: RECORD_CHANGES - 1], hit[0]]
        live, row = _liveness(session, repo, store, commit)

        seen = visibility.visible(session, principal, _space, {(k, c) for k, c, _s, _d in shown})
        out.append(
            CodePublishRecord(
                id=change.id,
                title=change.title,
                created_by=change.created_by,
                created_by_name=_name_of(session, change.tenant_id, change.created_by),
                merged_by=change.merged_by or "",
                merged_by_name=_name_of(session, change.tenant_id, change.merged_by or ""),
                merged_at=change.merged_at or change.updated_at,
                merge_commit=commit,
                changes=[
                    CodeChangedResource(
                        kind=kind,
                        code=code,
                        name=manifest_name(
                            store, pre if status == "deleted" else post, kind, directory, code
                        )
                        if (kind, code) in seen
                        else code,
                        status=status,
                    )
                    for kind, code, status, directory in shown
                ],
                changed_total=len(items),
                live=live,
                deployment=deploy._summary(row, who) if row else None,
            )
        )
    return out


def restore(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeRestoreResult:

    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    published = service._change(session, repo, change_id)
    if published.status != "merged" or not published.merge_commit:
        raise ConflictError("这次发布还没有完成，没有可以撤销的内容")
    store = service._store(repo)
    commit = published.merge_commit
    parents = engine.read_commit(store, commit).parents
    before = engine.files_at(store, parents[0]) if parents else {}
    after = engine.files_at(store, commit)
    now = engine.files_at(store, service._ref(session, repo, service.MAIN).commit_sha)
    made = engine.diff(before, after)
    target = dict(now)
    restored_paths: list[str] = []
    skipped_paths: set[str] = set()
    for path, _kind in made:
        if now.get(path) != after.get(path):
            skipped_paths.add(path)
            continue
        restored_paths.append(path)
        if path in before:
            target[path] = before[path]
        else:
            target.pop(path, None)
    if not restored_paths:
        raise ConflictError(
            "这次发布改过的内容之后都又被改过了，没有可以撤销的"
            if skipped_paths
            else "这次发布没有改动任何内容，没有可以撤销的"
        )

    draft = _mine(session, repo, principal)
    if draft is not None:
        if draft.status == "review" or _view(session, repo, draft).changed > 0:
            raise ConflictError("你已经有一份未发布的草稿：先发布或放弃它，再撤销别的发布")
        service.set_closed(session, principal, space_id, draft.id, True)
    draft = service._new_change(session, principal, space, repo, DRAFT_TITLE, origin="draft")
    for path in restored_paths:
        service._upsert_work(session, draft, path, target.get(path), principal)
    service._contributed(draft, principal)
    draft.updated_at = service._now()
    record(
        session,
        actor=principal,
        action="code.change.restore",
        resource=draft.id,
        detail={"from": published.id, "paths": len(restored_paths)},
    )
    session.flush()

    restored = changed_items(engine.diff(now, target), [*now, *target])
    skipped = changed_items([(p, k) for p, k in made if p in skipped_paths], [*before, *after])
    return CodeRestoreResult(
        draft=_view(session, repo, draft),
        restored=_named(session, principal, space, store, restored, target, now),
        skipped=_named(session, principal, space, store, skipped, after, before),
    )


def _named(
    session: Session,
    principal: Principal,
    space: object,
    store: service.ObjectStore,
    items: list[tuple[str, str, str, str]],
    here: engine.Files,
    gone: engine.Files,
) -> list[CodeChangedResource]:

    seen = visibility.visible(session, principal, space, {(k, c) for k, c, _s, _d in items})
    return [
        CodeChangedResource(
            kind=kind,
            code=code,
            name=manifest_name(store, gone if status == "deleted" else here, kind, directory, code)
            if (kind, code) in seen
            else code,
            status=status,
        )
        for kind, code, status, directory in items
    ]


STALE_LOG = 200
_USER = re.compile(r"<([^<>]*)>\s*$")


def staleness(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeStaleness:

    _space, repo, level = service._access(session, principal, space_id, "edit")
    change = service._change(session, repo, change_id)
    if change.created_by != principal.actor_id and service._rank(level) < service._rank("review"):
        raise ForbiddenError("只能看自己的草稿")
    store = service._store(repo)
    head = service._ref(session, repo, change.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    base = service._base_files(store, head, main)
    latest = engine.files_at(store, main)
    items = changed_items(engine.diff(base, latest), [*base, *latest])
    if not items:
        return CodeStaleness(stale=[], main=main)
    mine = service._overlay(engine.files_at(store, head), service._work(session, change))
    also = {(k, c) for k, c, _s, _d in changed_items(engine.diff(base, mine), [*base, *mine])}

    known = engine.ancestors(store, head)
    touched: dict[tuple[str, str], engine.CommitInfo] = {}
    needed = {(kind, code) for kind, code, _status, _dir in items}
    for commit in engine.log(store, main, STALE_LOG):
        if needed <= touched.keys():
            break
        if commit.sha in known or len(commit.parents) != 1:
            continue
        before = engine.files_at(store, commit.parents[0])
        after = engine.files_at(store, commit.sha)
        for kind, code, _status, _dir in changed_items(
            engine.diff(before, after), [*before, *after]
        ):
            touched.setdefault((kind, code), commit)
    fallback = engine.read_commit(store, main)
    stale = []
    for resource in _named(session, principal, _space, store, items, latest, base):
        commit = touched.get((resource.kind, resource.code), fallback)
        match = _USER.search(commit.author)
        who = match.group(1) if match else commit.author
        stale.append(
            CodeStaleResource(
                kind=resource.kind,
                code=resource.code,
                name=resource.name,
                status=resource.status,
                changed_by=who,
                changed_by_name=_name_of(session, change.tenant_id, who),
                changed_at=datetime.fromtimestamp(commit.time, tz=timezone.utc),
                also_edited=(resource.kind, resource.code) in also,
            )
        )
    return CodeStaleness(stale=stale, main=main)


def sync(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    request: CodeSyncRequest,
) -> CodeSyncResult:

    space, repo, level = service._access(session, principal, space_id, "edit", write=True)
    change = service._change(session, repo, change_id, lock=True)
    service._editable(change)
    if change.merge_parent is not None:
        raise ConflictError("上一次从主线更新还没完成：请到代码页处理，或放弃那次更新")
    store = service._store(repo)
    service._commit_work(session, repo, change, store, principal, "")
    ref = service._ref(session, repo, change.branch)
    head = ref.commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    if main in engine.merge_bases(store, head, main):
        return CodeSyncResult(state="up_to_date", main=main, draft=_view(session, repo, change))
    choices = request.choices if request.main in (None, main) else {}
    merger = Merger.for_commits(store, head, main, mine_is_ours=True, choices=choices)
    result = engine.merge_commits(
        store, head, main, ours_label="我的", theirs_label="最新的", merger=merger
    )
    covered = {item.path for item in merger.conflicts}
    stuck = [path for path in result.conflicts if path not in covered]
    if stuck:
        raise ConflictError("有无法在这里处理的冲突：" + "、".join(stuck[:5]) + "。请到代码页处理")
    if merger.conflicts:
        return CodeSyncResult(
            state="conflicts",
            conflicts=[CodeConflictItem(**vars(item)) for item in merger.conflicts],
            main=main,
            draft=_view(session, repo, change),
        )
    base = service._base_files(store, head, main)
    latest = engine.files_at(store, main)
    brought = changed_items(engine.diff(base, latest), [*base, *latest])
    merged = engine.create_commit(
        store,
        tree=engine.write_tree(store, result.files),
        parents=[head, main],
        author=service._author(principal),
        message="同步最新",
    )
    service._move_ref(session, repo, ref, merged, principal)
    service._contributed(change, principal)
    change.updated_at = service._now()
    record(
        session,
        actor=principal,
        action="code.change.sync",
        resource=change.id,
        detail={"before": head, "after": merged, "main": main, "choices": len(choices)},
    )
    session.flush()
    return CodeSyncResult(
        state="merged",
        main=main,
        brought_in=_named(session, principal, space, store, brought, latest, base),
        draft=_view(session, repo, change),
    )


PRESENCE_TTL = timedelta(seconds=90)
PRESENCE_KEEP = timedelta(days=1)


def _others(session: Session, repo: CodeRepo, kind: str, code: str, me: str) -> CodePresenceOut:
    rows = session.scalars(
        select(CodePresence)
        .where(
            CodePresence.repo_id == repo.id,
            CodePresence.resource_kind == kind,
            CodePresence.resource_code == code,
            CodePresence.user_id != me,
            CodePresence.last_seen_at >= func.now() - PRESENCE_TTL,
        )
        .order_by(CodePresence.last_seen_at.desc())
    ).all()
    return CodePresenceOut(
        others=[
            CodePresenceUser(
                user_id=row.user_id,
                user_name=_name_of(session, row.tenant_id, row.user_id),
                last_seen_at=row.last_seen_at,
            )
            for row in rows
        ]
    )


def beat(
    session: Session, principal: Principal, space_id: str, body: CodePresenceBeat
) -> CodePresenceOut:

    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    session.execute(
        pg_insert(CodePresence)
        .values(
            repo_id=repo.id,
            resource_kind=body.kind,
            resource_code=body.code,
            user_id=principal.actor_id,
            tenant_id=space.tenant_id,
            last_seen_at=func.now(),
        )
        .on_conflict_do_update(
            index_elements=["repo_id", "resource_kind", "resource_code", "user_id"],
            set_={"last_seen_at": func.now()},
        )
    )
    session.execute(
        delete(CodePresence).where(
            CodePresence.repo_id == repo.id, CodePresence.last_seen_at < func.now() - PRESENCE_KEEP
        )
    )
    return _others(session, repo, body.kind, body.code, principal.actor_id)


def others(
    session: Session, principal: Principal, space_id: str, kind: str, code: str
) -> CodePresenceOut:

    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise service.code_forbidden(level, "view")
    if repo is None:
        return CodePresenceOut()
    return _others(session, repo, kind, code, principal.actor_id)


def leave(session: Session, principal: Principal, space_id: str, kind: str, code: str) -> None:

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    session.execute(
        delete(CodePresence).where(
            CodePresence.repo_id == repo.id,
            CodePresence.resource_kind == kind,
            CodePresence.resource_code == code,
            CodePresence.user_id == principal.actor_id,
        )
    )


def cleanup(
    session: Session, principal: Principal, space_id: str, request: CodeCleanupRequest
) -> CodeCleanupResult:

    _space, repo, _level = service._access(session, principal, space_id, "review", write=True)
    cutoff = service._now() - timedelta(days=request.days)
    rows = session.scalars(
        select(CodeChange).where(
            CodeChange.repo_id == repo.id,
            CodeChange.status == "open",
            CodeChange.origin == "manual",
            CodeChange.updated_at < cutoff,
        )
    ).all()
    closed = 0
    for change in rows:
        if service._pending(session, change.id):
            continue
        service.set_closed(session, principal, space_id, change.id, True)
        closed += 1
    return CodeCleanupResult(closed=closed)
