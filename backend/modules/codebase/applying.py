from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import Callable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from typing import Any, cast

import structlog
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from contracts.code import (
    CodeAccessRef,
    CodeActivityItem,
    CodeApplyAhead,
    CodeApplyBlocker,
    CodeApplyCheck,
    CodeApplyCheckRequest,
    CodeApplyDecision,
    CodeApplyItem,
    CodeApplyProgress,
    CodeApplyRecord,
    CodeApplyRequest,
    CodeApplyResource,
    CodeChangedResource,
    CodeDraft,
    CodeDraftDiscard,
    CodeFailureIssue,
    CodeFollow,
    CodeImpactReport,
    CodeProblem,
    CodePublishRecord,
    CodeRename,
    CodeRetireDataset,
    CodeRevertResult,
)
from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from contracts.row_policy import choice_rules
from contracts.semantic_model import PublishedSemanticModel
from db.code_models import CodeApply, CodeChange, CodeDeployment, CodeEnvironment, CodeRepo
from db.models import AuditLog
from db.report_models import LibraryEntry
from db.space_models import Space
from modules.codebase import failures, merging, notices, quota, service, visibility
from modules.codebase.codecs import (
    MANIFEST_OF,
    Issue,
    Resource,
    discover,
    files_of,
    load_yaml,
)
from modules.codebase.codecs import report as report_codec
from modules.codebase.paths import normalize_content, normalize_path
from modules.governance import report_library
from modules.governance.audit import record
from modules.governance.tokens import Principal
from modules.repository import engine

logger = structlog.get_logger(__name__)

PRODUCTION = "production"
REPORT_KINDS = ("chart", "dashboard", "dataapp", "graphic", "perspective")
_IN_FLIGHT = ("pending", "queued", "running")


def production(session: Session, repo: CodeRepo, *, lock: bool = False) -> CodeEnvironment | None:
    query = select(CodeEnvironment).where(
        CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == PRODUCTION
    )
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return session.scalar(query)


def models_in_flight(session: Session, repo: CodeRepo) -> dict[str, str]:

    out: dict[str, str] = {
        str(r["code"]): apply.deployment_id or apply.id
        for apply in tenant_model_applies(session, repo.tenant_id)
        for r in apply.resources
        if r["kind"] == "model"
    }

    for apply in tenant_model_applies(session, repo.tenant_id):
        datasets = [str(r["code"]) for r in apply.resources if r["kind"] == "dataset"]
        if not datasets:
            continue
        owner = session.get(CodeRepo, apply.repo_id)
        if owner is None:
            continue
        texts = _texts(service._store(owner), service._ref(session, owner, service.MAIN).commit_sha)
        for dataset in datasets:
            for code in _models_binding(texts, dataset):
                out.setdefault(code, apply.deployment_id or apply.id)
    env = production(session, repo)
    if env is None:
        return out
    active = session.scalar(
        select(CodeDeployment)
        .where(CodeDeployment.environment_id == env.id, CodeDeployment.status.in_(_IN_FLIGHT))
        .order_by(CodeDeployment.created_at.desc())
        .limit(1)
    )
    if active is None or active.kind != "deploy" or active.commit_sha == env.deployed_commit:
        return out
    store = service._store(repo)
    after = engine.files_at(store, active.commit_sha)
    before = engine.files_at(store, env.deployed_commit) if env.deployed_commit else {}
    changed = {path for path, _kind in engine.diff(before, after)}
    for resources in (discover(after)[0], discover(before)[0]):
        for resource in resources:
            if resource.kind != "model" or resource.code in out:
                continue
            prefix = resource.directory + "/" if resource.directory else ""
            if any(path.startswith(prefix) for path in changed):
                out[resource.code] = active.id
    return out


def report_models(files: dict[str, str], resource: Resource) -> set[str]:

    if resource.kind == "dataapp":
        return set()
    own = files_of(resource, files)
    manifest = load_yaml(own.get(MANIFEST_OF[resource.kind], ""), resource.directory, [])
    if resource.kind != "dashboard":
        return {str(manifest["model"])} if manifest.get("model") else set()
    found: set[str] = set()
    charts = {r.code: r for r in discover(files)[0] if r.kind == "chart"}
    for tile in manifest.get("tiles") or []:
        if not isinstance(tile, dict):
            continue
        props: dict[str, Any] = tile.get("properties") or {}
        if "chart" in props and str(props["chart"]) in charts:
            found |= report_models(files, charts[str(props["chart"])])
    for name, content in own.items():
        if name.startswith("charts/") and name.endswith((".yaml", ".yml")):
            inline = load_yaml(content, resource.file(name), [])
            if inline.get("model"):
                found.add(str(inline["model"]))
    return found


MAX_BODY_BYTES = 2 * 1024 * 1024
LOCK_TIMEOUT = "5s"


def _seen_by(
    session: Session, principal: Principal, space_id: str, rows: list[CodeApply]
) -> Callable[[str, str], bool]:

    space = session.get(Space, space_id)
    pairs = {
        (str(r.get("kind")), str(r.get("code")))
        for row in rows
        for r in row.resources or []
        if isinstance(r, dict)
    }
    seen = visibility.visible(session, principal, space, pairs) if space is not None else set()
    return lambda kind, code: (kind, code) in seen


def _record_out(
    session: Session,
    row: CodeApply,
    principal: Principal | None = None,
    see: Callable[[str, str], bool] | None = None,
) -> CodeApplyRecord:

    from modules.codebase import deploy, publishing

    dispatched = (
        session.get(CodeDeployment, row.deployment_id)
        if row.state in ("failed", "stale") and row.deployment_id
        else None
    )

    full = row.request is not None and row.state in ("pending_review", "returned")
    if see is None and principal is not None:
        repo = session.get(CodeRepo, row.repo_id)
        see = _seen_by(session, principal, repo.space_id, [row]) if repo is not None else None
    whole = (
        principal is None
        or row.created_by == principal.actor_id
        or (
            see is not None
            and all(
                see(str(r.get("kind")), str(r.get("code")))
                for r in row.resources
                if isinstance(r, dict)
            )
        )
    )
    named = full and whole
    return CodeApplyRecord(
        id=row.id,
        state=row.state,
        base_commit=row.base_commit,
        candidate_commit=row.candidate_commit,
        environment_commit=row.environment_commit,
        resources=[
            CodeApplyResource.model_validate(
                r
                if named or (see is not None and see(str(r.get("kind")), str(r.get("code"))))
                else {**r, "name": ""}
            )
            for r in row.resources
        ],
        title=(
            notices.apply_title(row.note, row.resources)
            if named
            else notices.apply_title(row.note, row.resources, see)
            if see is not None
            else ""
        ),
        note=row.note,
        error=row.error if whole else "",
        created_by=row.created_by,
        created_by_name=publishing._name_of(session, row.tenant_id, row.created_by),
        created_at=row.created_at,
        finished_at=row.finished_at,
        deployment_id=row.deployment_id,
        progress=(
            _progress(session, row, principal) if row.state in ("queued", "building") else None
        ),
        issues=deploy.failures_of(dispatched.state) if dispatched is not None and whole else [],
        approved_by=row.approved_by,
        result_id=row.result_id,
        request=(
            {k: v for k, v in row.request.items() if k != _TRAILERS}
            if named and row.request is not None
            else None
        ),
    )


AHEAD_LIMIT = 5


def _progress(
    session: Session, row: CodeApply, principal: Principal | None = None
) -> CodeApplyProgress:

    from modules.codebase import deploy, publishing

    if row.deployment_id is not None:
        mine = session.get(CodeDeployment, row.deployment_id)
        phase = mine.phase if mine is not None else None
        return CodeApplyProgress(stage="switching" if phase == "switch" else "compiling")
    ahead: list[CodeApplyAhead] = []
    repo = session.get(CodeRepo, row.repo_id)
    env = production(session, repo) if repo is not None else None
    running = deploy.active_deployment(session, env) if env is not None else None
    owner = (
        session.scalar(select(CodeApply).where(CodeApply.deployment_id == running.id))
        if running is not None
        else None
    )
    earlier = list(
        session.scalars(
            select(CodeApply)
            .where(
                CodeApply.repo_id == row.repo_id,
                CodeApply.state == "queued",
                CodeApply.deployment_id.is_(None),
                CodeApply.created_at < row.created_at,
            )
            .order_by(CodeApply.created_at)
        )
    )
    see: Callable[[str, str], bool] = lambda _kind, _code: False  # noqa: E731
    if principal is not None and repo is not None:
        see = _seen_by(session, principal, repo.space_id, [*earlier, *([owner] if owner else [])])
    if running is not None and repo is not None:
        if owner is not None:
            title = notices.apply_title(owner.note, owner.resources, see)
        else:
            message = engine.read_commit(service._store(repo), running.commit_sha).message
            title = (message.strip().splitlines() or [running.commit_sha[:8]])[0]
        ahead.append(
            CodeApplyAhead(
                type="deployment",
                id=running.id,
                title=title[:200],
                created_by_name=publishing._name_of(session, row.tenant_id, running.created_by),
            )
        )
    ahead += [
        CodeApplyAhead(
            type="apply",
            id=a.id,
            title=notices.apply_title(a.note, a.resources, see)[:200],
            created_by_name=publishing._name_of(session, a.tenant_id, a.created_by),
        )
        for a in earlier
    ]
    return CodeApplyProgress(stage="waiting", ahead=ahead[:AHEAD_LIMIT], ahead_total=len(ahead))


def _existing(session: Session, repo: CodeRepo, actor: str, key: str) -> CodeApply | None:
    return session.scalar(
        select(CodeApply)
        .where(
            CodeApply.repo_id == repo.id,
            CodeApply.created_by == actor,
            CodeApply.idempotency_key == key,
        )
        .execution_options(populate_existing=True)
    )


def _draft_conflicts(
    session: Session, principal: Principal, repo: CodeRepo, keys: set[tuple[str, str]]
) -> tuple[CodeChange | None, list[tuple[str, str]]]:

    from modules.codebase import publishing

    draft = publishing._mine(session, repo, principal)
    if draft is None:
        return None, []
    view = publishing._view(session, repo, draft)
    return draft, sorted((i.kind, i.code) for i in view.items if (i.kind, i.code) in keys)


def settle_draft(
    session: Session, principal: Principal, repo: CodeRepo, apply: CodeApply, target: str
) -> None:

    dirs = [str(r["discard_draft"]) for r in apply.resources if r.get("discard_draft")]
    if not dirs:
        return
    draft = session.scalar(
        select(CodeChange).where(
            CodeChange.repo_id == repo.id,
            CodeChange.created_by == apply.created_by,
            CodeChange.origin == "draft",
            CodeChange.status == "open",
        )
    )
    if draft is None:
        return
    store = service._store(repo)
    head = service._ref(session, repo, draft.branch).commit_sha
    mine = service._overlay(engine.files_at(store, head), service._work(session, draft))
    live = engine.files_at(store, target)
    for directory in dirs:
        prefix = directory + "/"
        own = {p: b for p, b in mine.items() if p.startswith(prefix)}
        if own == {p: b for p, b in live.items() if p.startswith(prefix)}:
            _discard_from_draft(session, principal, repo, draft, [directory])


def _discard_from_draft(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    draft: CodeChange,
    directories: list[str],
) -> None:

    store = service._store(repo)
    head = service._ref(session, repo, draft.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    base = service._base_files(store, head, main)
    now = service._overlay(engine.files_at(store, head), service._work(session, draft))
    committed = engine.files_at(store, head)
    for path in sorted({*base, *now}):
        if not any(path == d or path.startswith(d + "/") for d in directories):
            continue
        want = base.get(path)
        if now.get(path) == want:
            continue
        if committed.get(path) == want:
            service._drop_work(session, draft, path)
        else:
            service._upsert_work(session, draft, path, want, principal)


def _lock_production(session: Session, repo: CodeRepo) -> CodeEnvironment:

    from modules.codebase import deploy

    session.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))
    try:
        env = production(session, repo, lock=True)
        if env is None:
            deploy.ensure_environment(session, repo)
            env = production(session, repo, lock=True)
        assert env is not None
        return env
    except OperationalError as error:
        if getattr(getattr(error, "orig", None), "sqlstate", None) == "55P03":
            raise ConflictError("正在上线，稍后再试", code=ErrorCode.APPLY_BUSY) from None
        raise


def _check_in_flight(
    session: Session, repo: CodeRepo, files: dict[str, str], keys: Sequence[tuple[str, str]]
) -> None:
    flying = models_in_flight(session, repo)
    if not flying:
        return
    resources = {(r.kind, r.code): r for r in discover(files)[0]}
    used: set[str] = set()
    for key in keys:
        if key in resources:
            used |= report_models(files, resources[key])
    hit = sorted(used & set(flying))
    if hit:
        raise ConflictError(
            f"模型「{'、'.join(hit)}」正在上线新版本，完成后再改这份报表；"
            "要和模型一起改，选“跟模型一起发布”",
            code=ErrorCode.MODEL_DEPLOYING,
            params={"models": hit, "deployment_id": flying[hit[0]]},
        )


def _plan(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    items: list[CodeApplyItem],
) -> tuple[dict[str, str], dict[str, str], dict[tuple[str, str], tuple[str | None, str | None]]]:

    from modules.codebase import resources as res

    decoded, _extra, files, blobs = res._scan(session, principal, space.id, None)
    after = dict(files)
    moves: dict[tuple[str, str], tuple[str | None, str | None]] = {}
    for item in items:
        if item.kind == "doc":
            _plan_doc(item, files, blobs, after, moves)
            continue
        if item.kind == "metrics":
            _plan_metrics(session, principal, repo, item, decoded, files, blobs, after, moves)
            continue
        found = res._find(decoded, item.kind, item.code)
        before = found.resource.directory if found is not None else None
        if item.op == "save":
            if item.definition is None:
                raise InvalidRequestError(f"{item.code}：保存要带定义")
            plan = res._plan_save(
                session,
                principal,
                space,
                repo,
                None,
                item.kind,
                item.code,
                definition=item.definition,
                base=item.base,
                directory=item.directory,
                name=item.name,
                scanned=(decoded, files, blobs),
            )
            for name, text_ in plan.changes.items():
                path = plan.resource.file(name)
                if text_ is None:
                    after.pop(path, None)
                else:
                    after[path] = text_
            moves[(item.kind, item.code)] = (before, plan.resource.directory)
            if item.kind == "model":
                _follow_metric_renames(session, repo, files, after, before, plan.resource.directory)
            continue
        if found is None or found.resource.kind != item.kind:
            raise NotFoundError(f"{item.code}：资源不存在")
        resource = found.resource
        prefix = resource.directory + "/" if resource.directory else ""
        current = {p[len(prefix) :]: b for p, b in blobs.items() if p.startswith(prefix)}
        if item.base != current:
            raise ConflictError(
                "资源已被其他人修改，请重新读取后再试", code=ErrorCode.EDIT_CONFLICT
            )
        own = files_of(resource, files)
        for rel in own:
            after.pop(resource.file(rel), None)
        if item.op == "delete":
            moves[(item.kind, item.code)] = (before, None)
            continue
        if item.kind == "graphic":
            raise InvalidRequestError(report_library.GRAPHIC_RETIRED)
        parent = normalize_path(item.parent) if item.parent and item.parent.strip() else ""
        directory = f"{parent}/{item.code}" if parent else item.code
        owners = {d.resource.directory for d in decoded if d.resource.directory}
        if parent and any(parent == o or parent.startswith(o + "/") for o in owners):
            raise InvalidRequestError(f"不能放进另一个资源的目录里：{parent}")
        if directory != resource.directory and any(
            p == directory or p.startswith(directory + "/") for p in files
        ):
            raise ConflictError(f"目录 {directory} 已存在")
        for rel, text_ in own.items():
            after[f"{directory}/{rel}"] = text_
        moves[(item.kind, item.code)] = (before, directory)
    return files, after, moves


def _follow_metric_renames(
    session: Session,
    repo: CodeRepo,
    files: dict[str, str],
    after: dict[str, str],
    before_dir: str | None,
    after_dir: str,
) -> None:

    from modules.codebase import lineage
    from modules.governance import metric_code

    path = f"{after_dir}/{metric_code.FILE}" if after_dir else metric_code.FILE
    if before_dir is None or path not in after:
        return
    old = _model_native(session, repo, files, before_dir)
    new = _model_native(session, repo, after, after_dir)
    if old is None or new is None:
        return
    by_id = {v: k for k, v in lineage.model_ids(new.native, new.lineage).items()}
    renamed = {
        path_: by_id[stable]
        for path_, stable in lineage.model_ids(old.native, old.lineage).items()
        if "." in path_ and by_id.get(stable, path_) != path_
    }
    after[path] = metric_code.follow_renames(after[path], renamed)


def _plan_doc(
    item: CodeApplyItem,
    files: dict[str, str],
    blobs: dict[str, str],
    after: dict[str, str],
    moves: dict[tuple[str, str], tuple[str | None, str | None]],
) -> None:

    from modules.codebase.agents import AGENTS_FILE

    path = normalize_path(item.code)
    if path.rsplit("/", 1)[-1] != AGENTS_FILE:
        raise InvalidRequestError(f"只有 {AGENTS_FILE} 能这样应用：{item.code}")
    current = {path: blobs[path]} if path in blobs else {}
    if item.base != current:
        raise ConflictError("资源已被其他人修改，请重新读取后再试", code=ErrorCode.EDIT_CONFLICT)
    if item.op == "delete":
        if path not in files:
            raise NotFoundError(f"{item.code}：文件不存在")
        after.pop(path, None)
        moves[("doc", path)] = (path, None)
        return
    if item.op != "save" or not isinstance((item.definition or {}).get("text"), str):
        raise InvalidRequestError(f"{item.code}：项目说明要带 {{text}}")
    after[path] = item.definition["text"]  # type: ignore[index]
    moves[("doc", path)] = (path if path in files else None, path)


def _plan_metrics(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    item: CodeApplyItem,
    decoded: list[Any],
    files: dict[str, str],
    blobs: dict[str, str],
    after: dict[str, str],
    moves: dict[tuple[str, str], tuple[str | None, str | None]],
) -> None:

    from modules.codebase.instances import instance_id
    from modules.governance import metric_code

    model = next(
        (r for r in (d.resource for d in decoded) if r.kind == "model" and r.code == item.code),
        None,
    )
    if model is None:
        raise NotFoundError(f"代码仓库里没有模型 {item.code}")
    path = model.file(metric_code.FILE)
    current = {path: blobs[path]} if path in blobs else {}
    if item.base != current:
        raise ConflictError(
            "指标目录已被其他人修改，请重新读取后再试", code=ErrorCode.EDIT_CONFLICT
        )
    flying = models_in_flight(session, repo)
    if item.code in flying:
        raise ConflictError(
            f"模型「{item.code}」正在上线新版本，完成后再改它的指标目录",
            code=ErrorCode.MODEL_DEPLOYING,
            params={"models": [item.code], "deployment_id": flying[item.code]},
        )
    model_id = instance_id(repo.tenant_id, PRODUCTION, item.code)
    if item.op == "delete":
        if path not in files:
            raise NotFoundError(f"{item.code}：还没有指标目录")
        after.pop(path, None)
    else:
        text_ = (item.definition or {}).get("text")
        if item.op != "save" or not isinstance(text_, str):
            raise InvalidRequestError(f"{item.code}：指标目录要带 {{text}}")
        _resolved, problems = metric_code.resolve(
            session, repo.tenant_id, model_id, text_, strict=True
        )
        errors = [p.message for p in problems if p.severity == "error"]
        if errors:
            raise InvalidRequestError("；".join(errors[:10]))
        after[path] = text_
    denied = metric_code.certified_denied(session, principal, repo.tenant_id, files, after)
    if denied:
        raise ForbiddenError("；".join(denied[:5]))
    moves[("metrics", path)] = (
        path if path in files else None,
        None if item.op == "delete" else path,
    )


def _title(items: list[CodeApplyItem]) -> str:
    verbs = {"save": "修改", "delete": "删除", "move": "移动"}
    return "；".join(f"{verbs[i.op]} {i.kind} {i.code}" for i in items)[:200]


Plan = tuple[dict[str, str], dict[str, str], dict[tuple[str, str], tuple[str | None, str | None]]]


def with_names(
    plan: Plan, resources: list[dict[str, Any]], title: str = ""
) -> list[dict[str, Any]]:

    files, after, moves = plan
    out = []
    for resource in resources:
        kind, code = str(resource["kind"]), str(resource["code"])
        before, now = moves.get((kind, code), (None, None))
        if kind == "metrics":
            kind, now = "model", _directory_of(after, "model", code)
        directory = before if now is None else now
        name = code
        manifest = cast(dict[str, str], MANIFEST_OF).get(kind)
        if directory is not None and manifest is not None:
            path = f"{directory}/{manifest}" if directory else manifest
            name = merging.name_in((files if now is None else after).get(path, ""), code)
        out.append(resource if name == code else {**resource, "name": name})
    if title:
        out[0] = {**out[0], "title": title}
    return out


def _commit_candidate(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    parent: str,
    files: dict[str, str],
    after: dict[str, str],
    moves: dict[tuple[str, str], tuple[str | None, str | None]],
    message: str,
) -> str:

    store = service._store(repo)
    blobs: dict[str, str] = {}
    for path, text_ in after.items():
        data = normalize_content(text_)
        if files.get(path) != text_:
            service._check_secrets(data.decode())
        blobs[path] = engine.put_blob(store, data)
    before_blobs = engine.files_at(store, parent)
    quota.check_growth(session, repo, store, before_blobs, blobs)
    changed = {p for p, _k in engine.diff(before_blobs, blobs)}
    single = ("doc", "metrics")
    allowed = tuple(
        d + "/" for (kind, _c), pair in moves.items() if kind not in single for d in pair if d
    )
    exact = {code for kind, code in moves if kind in single}
    if any(not p.startswith(allowed) and p not in exact for p in changed):
        raise InvalidRequestError("应用只能改这几份资源自己的目录")
    return engine.create_commit(
        store,
        tree=engine.write_tree(store, blobs),
        parents=[parent],
        author=service._author(principal),
        message=message,
    )


def _write(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    env: CodeEnvironment,
    row: CodeApply,
    planner: Callable[[], Plan],
    message: str,
) -> None:

    from modules.codebase import deploy

    main = service._ref(session, repo, service.MAIN)
    files, after, moves = planner()
    sha = _commit_candidate(session, principal, repo, main.commit_sha, files, after, moves, message)
    service._move_ref(session, repo, main, sha, principal)
    row.candidate_commit = sha
    _resources, ctx = deploy.report_context(session, env, space, repo, after)
    by_key: dict[tuple[str, str], Resource] = {(r.kind, r.code): r for r in _resources}
    now = datetime.now(timezone.utc)
    for (kind, code), (old, new) in moves.items():
        if kind == "doc":
            continue
        if kind == "metrics":
            _project_metrics(session, principal, repo, code, after)
            continue
        rid = ctx.instance(kind, code)
        if new is None:
            entry = session.get(LibraryEntry, rid)
            if entry is not None and entry.deleted_at is None:
                deploy.retire_report(session, entry, now)
            continue
        resource = by_key[(kind, code)]
        name, document, issues = report_codec.decode(resource, files_of(resource, after), ctx)
        if document is None:
            raise InvalidRequestError(f"{code}：" + "；".join(i.message for i in issues))
        deploy._upsert_report(
            session,
            principal,
            space,
            env,
            rid,
            resource,
            name,
            document,
            f"应用 {sha[:8]}",
            old,
        )
    idle = deploy.active_deployment(session, env) is None

    current = env.deployed_commit or (None if discover(files)[0] else main.commit_sha)
    if idle and current == main.commit_sha:
        env.deployed_commit = sha
        env.updated_at = now
        row.environment_commit = sha
    row.state = "applied"
    row.finished_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="code.apply.applied",
        resource=row.id,
        detail={
            "base": main.commit_sha,
            "commit": sha,
            "resources": row.resources,
            "environment_commit": row.environment_commit,
        },
    )
    session.flush()


def _project_metrics(
    session: Session, principal: Principal, repo: CodeRepo, path: str, after: dict[str, str]
) -> None:

    from modules.codebase.instances import instance_id
    from modules.governance import metric_code

    code = path.rpartition("/")[0].rpartition("/")[2] or path
    model_id = instance_id(repo.tenant_id, PRODUCTION, code)
    metric_code.project(session, principal.actor_id, repo.tenant_id, model_id, after.get(path))


def _run(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    *,
    key: str,
    note: str,
    message: str,
    resources: list[dict[str, Any]],
    planner: Callable[[], Plan],
    discard_draft: bool,
    title: str = "",
) -> CodeApplyRecord:

    found = _existing(session, repo, principal.actor_id, key)
    if found is not None:
        return _record_out(session, found)
    keys = [(r["kind"], r["code"]) for r in resources]
    draft, touched = _draft_conflicts(session, principal, repo, set(keys))
    if touched and not discard_draft:
        raise ConflictError(
            "你的草稿里有这些报表还没发布的修改：" + "、".join(code for _kind, code in touched),
            code=ErrorCode.DRAFT_HAS_CHANGES,
            params={"resources": [{"kind": k, "code": c} for k, c in touched]},
        )
    if touched and draft is not None and draft.status != "open":
        raise ConflictError("草稿已申请发布，先撤回申请再改这些报表")

    row = CodeApply(
        id=str(uuid.uuid4()),
        tenant_id=repo.tenant_id,
        repo_id=repo.id,
        created_by=principal.actor_id,
        idempotency_key=key,
        base_commit=service._ref(session, repo, service.MAIN).commit_sha,
        resources=resources,
        note=note,
        state="checked",
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
    except IntegrityError:
        existing = _existing(session, repo, principal.actor_id, key)
        if existing is None:
            raise
        return _record_out(session, existing)

    store = service._store(repo)
    main_files = {
        p: engine.get_blob(store, b).decode()
        for p, b in engine.files_at(
            store, service._ref(session, repo, service.MAIN).commit_sha
        ).items()
    }
    _check_in_flight(session, repo, main_files, keys)
    env = _lock_production(session, repo)
    _check_in_flight(session, repo, main_files, keys)
    if touched and draft is not None:
        directories = [
            d for d in (_directory_of(main_files, kind, code) for kind, code in touched) if d
        ]
        _discard_from_draft(session, principal, repo, draft, directories)

    row.resources = with_names(planner(), resources, title)
    for attempt in (1, 2):
        try:
            with session.begin_nested():
                row.base_commit = service._ref(session, repo, service.MAIN).commit_sha
                _write(session, principal, space, repo, env, row, planner, message)
            break
        except ConflictError as error:
            if attempt == 2 or "分支已被其他人更新" not in error.message:
                _fail(session, row, error.message)
                break
        except AppError as error:
            _fail(session, row, error.message)
            break
        except Exception as error:  # noqa: BLE001
            if getattr(getattr(error, "orig", None), "sqlstate", None) == "55P03":
                raise
            logger.exception("code_apply_crashed", apply=row.id)
            _fail(session, row, failures.unexpected(error, row.id))
            break
    return _record_out(session, row)


def _ready(session: Session, principal: Principal, space_id: str) -> tuple[Any, CodeRepo]:

    session.execute(text(f"SET LOCAL lock_timeout = '{LOCK_TIMEOUT}'"))
    try:
        space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    except OperationalError as error:
        if getattr(getattr(error, "orig", None), "sqlstate", None) == "55P03":
            raise ConflictError("正在上线，稍后再试", code=ErrorCode.APPLY_BUSY) from None
        raise
    blocked = service.apply_blocked_reason(session, repo)
    if blocked:
        raise ConflictError(blocked, code=ErrorCode.APPLY_NOT_AVAILABLE)
    return space, repo


def apply(
    session: Session,
    principal: Principal,
    space_id: str,
    body: CodeApplyRequest,
    *,
    assistant_session: str | None = None,
    trailers: Sequence[str] = (),
) -> CodeApplyRecord:

    space, repo = _ready(session, principal, space_id)
    _require_access(session, principal, space, body.items, body.with_reports)
    applied = _apply_body(
        session,
        principal,
        space,
        repo,
        body,
        assistant_session=assistant_session,
        trailers=trailers,
    )
    notices.apply_failed(session, applied.id)
    return applied


def _require_access(
    session: Session, principal: Principal, space: Any, *groups: Sequence[CodeApplyItem]
) -> None:

    from modules.codebase import access

    access.require(
        session,
        principal,
        space,
        [
            (i.kind, i.code, "deleted" if i.op == "delete" else "modified")
            for group in groups
            for i in group
        ],
    )


def _apply_body(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    body: CodeApplyRequest,
    *,
    assistant_session: str | None = None,
    message: str | None = None,
    trailers: Sequence[str] = (),
) -> CodeApplyRecord:

    message = message or service._with_trailers(
        body.note or _title(body.items), [assistant_session] if assistant_session else []
    )
    if trailers:
        message += ("\n" if "\n\n" in message else "\n\n") + "\n".join(trailers)
    keys = [(i.kind, i.code) for i in body.items]
    if len(set(keys)) != len(keys):
        raise InvalidRequestError("同一份报表在一次应用里只能出现一次")
    if len(body.model_dump_json().encode()) > MAX_BODY_BYTES:
        raise InvalidRequestError("一次应用的内容太大（上限 2 MB），请分几次应用")
    if any(i.kind in ASYNC_KINDS for i in body.items):
        if len(body.items) != 1:
            raise InvalidRequestError(
                "一次只能应用一个模型、数据集、工作流、表资产或脚本，和报表要分开应用"
            )
        return _apply_model(session, principal, space, repo, body, message=message)
    return _run(
        session,
        principal,
        space,
        repo,
        key=body.idempotency_key,
        note=body.note,
        message=message,
        resources=[{"kind": i.kind, "code": i.code, "op": i.op} for i in body.items],
        planner=lambda: _plan(session, principal, space, repo, body.items),
        discard_draft=body.discard_draft,
    )


HISTORY_LIMIT = 500


def _texts(store: Any, commit: str) -> dict[str, str]:
    return {
        p: engine.get_blob(store, b).decode() for p, b in engine.files_at(store, commit).items()
    }


def _touched_after(
    store: Any, head: str, commit: str, prefixes: dict[tuple[str, str], list[str]]
) -> set[tuple[str, str]] | None:

    touched: set[tuple[str, str]] = set()
    sha = head
    for _ in range(HISTORY_LIMIT):
        if sha == commit:
            return touched
        info = engine.read_commit(store, sha)
        parent = info.parents[0] if info.parents else None
        changed = [
            p
            for p, _k in engine.diff(
                engine.files_at(store, parent) if parent else {}, engine.files_at(store, sha)
            )
        ]
        for key, dirs in prefixes.items():
            if any(
                p == d if key[0] == "doc" else p.startswith(d + "/") for d in dirs for p in changed
            ):
                touched.add(key)
        if parent is None:
            return None
        sha = parent
    return None


def revert(
    session: Session,
    principal: Principal,
    space_id: str,
    apply_id: str,
    *,
    discard_draft: bool = False,
) -> CodeRevertResult:

    space, repo = _ready(session, principal, space_id)
    row = session.get(CodeApply, apply_id)
    if row is None or row.repo_id != repo.id:
        raise NotFoundError("应用记录不存在")
    if row.state != "applied" or not row.candidate_commit:
        raise ConflictError("这次应用没有生效，没有可撤销的")
    if any(r["kind"] in ASYNC_KINDS for r in row.resources):
        return _revert_model(session, principal, repo, row, discard_draft=discard_draft)
    key = f"revert:{apply_id}"
    if (done := _existing(session, repo, principal.actor_id, key)) is not None:
        return CodeRevertResult(record=_record_out(session, done), skipped=[])
    store = service._store(repo)
    before = _texts(store, row.base_commit)
    applied = _texts(store, row.candidate_commit)
    before_dirs: dict[tuple[str, str], str] = {
        (r.kind, r.code): r.directory for r in discover(before)[0]
    }
    after_dirs: dict[tuple[str, str], str] = {
        (r.kind, r.code): r.directory for r in discover(applied)[0]
    }
    keys = [(str(r["kind"]), str(r["code"])) for r in row.resources]
    prefixes = {
        k: [k[1]] if k[0] == "doc" else [d for d in (before_dirs.get(k), after_dirs.get(k)) if d]
        for k in keys
    }
    head = service._ref(session, repo, service.MAIN).commit_sha
    touched = _touched_after(store, head, row.candidate_commit, prefixes)
    skipped = keys if touched is None else [k for k in keys if k in touched]
    restorable = [k for k in keys if k not in skipped]
    if not restorable:
        raise ConflictError(
            "这次应用碰过的报表之后都被改过了，没有能撤销的："
            + "、".join(code for _kind, code in skipped)
        )

    def planner() -> Plan:
        files = _texts(store, service._ref(session, repo, service.MAIN).commit_sha)
        now_dirs: dict[tuple[str, str], str] = {
            (r.kind, r.code): r.directory for r in discover(files)[0]
        }
        after = dict(files)
        moves: dict[tuple[str, str], tuple[str | None, str | None]] = {}
        for k in restorable:
            if k[0] == "doc":
                path = k[1]
                if path in before:
                    after[path] = before[path]
                else:
                    after.pop(path, None)
                moves[k] = (path if path in files else None, path if path in before else None)
                continue
            current, target = now_dirs.get(k), before_dirs.get(k)
            if current is not None:
                for p in [p for p in after if p.startswith(current + "/")]:
                    del after[p]
            if target is not None:
                if any(p.startswith(target + "/") for p in after):
                    raise ConflictError(f"目录 {target} 已被别的资源占用，不能恢复 {k[1]}")
                for p, content in before.items():
                    if p.startswith(target + "/"):
                        after[p] = content
            moves[k] = (current, target)
        return files, after, moves

    title = row.note or "；".join(code for _kind, code in keys)
    record = _run(
        session,
        principal,
        space,
        repo,
        key=key,
        note=f"撤销：{title}"[:500],
        message=f"撤销：{title}"[:200],
        resources=[
            {"kind": k, "code": c, "op": "save" if before_dirs.get((k, c)) else "delete"}
            for k, c in restorable
        ],
        planner=planner,
        title=f"撤销：{notices.apply_title(row.note, row.resources)}",
        discard_draft=discard_draft,
    )
    notices.apply_failed(session, record.id)
    return CodeRevertResult(
        record=record,
        skipped=[CodeApplyResource(kind=k, code=c, op="save") for k, c in skipped],
    )


def list_activity(
    session: Session,
    principal: Principal,
    space_id: str,
    *,
    kind: str | None = None,
    code: str | None = None,
    before: datetime | None = None,
    limit: int = 20,
) -> list[CodeActivityItem]:

    _space, repo, level = service._peek(session, principal, space_id)
    if service._rank(level) < service._rank("view"):
        raise service.code_forbidden(level, "view")
    if repo is None:
        return []
    query = select(CodeApply).where(
        CodeApply.repo_id == repo.id,
        CodeApply.state.in_(("applied", "queued", "building"))
        | (CodeApply.state.in_(("failed", "stale")) & (CodeApply.created_by == principal.actor_id)),
    )
    if before is not None:
        query = query.where(CodeApply.created_at < before)
    if kind and code:
        query = query.where(CodeApply.resources.contains([{"kind": kind, "code": code}]))
    items: list[CodeActivityItem] = []
    rows = list(session.scalars(query.order_by(CodeApply.created_at.desc()).limit(limit)))
    see = _seen_by(session, principal, repo.space_id, rows)
    for row in rows:
        out = _record_out(session, row, principal, see)
        status = {"save": "modified", "move": "modified", "delete": "deleted"}
        changes = [
            CodeChangedResource(
                kind=r.kind,
                code=r.code,
                name=r.name or r.code,
                status=status[r.op],
            )
            for r in out.resources
        ]
        items.append(
            CodeActivityItem(
                type="apply",
                id=row.id,
                title=notices.apply_title(row.note, row.resources, see),
                created_by=row.created_by,
                created_by_name=out.created_by_name,
                at=row.created_at,
                changes=changes[:8],
                changed_total=len(changes),
                apply=out,
            )
        )
    for publish in _publishes(session, principal, space_id, kind, code, before, limit):
        items.append(
            CodeActivityItem(
                type="publish",
                id=publish.id,
                title=publish.title,
                created_by=publish.created_by,
                created_by_name=publish.created_by_name,
                at=publish.merged_at,
                changes=publish.changes,
                changed_total=publish.changed_total,
                publish=publish,
            )
        )
    return sorted(items, key=lambda i: i.at, reverse=True)[:limit]


PUBLISH_SCAN_PAGES = 20


def _publishes(
    session: Session,
    principal: Principal,
    space_id: str,
    kind: str | None,
    code: str | None,
    before: datetime | None,
    limit: int,
) -> list[CodePublishRecord]:

    from modules.codebase import publishing

    if not (kind and code):
        return publishing.list_records(session, principal, space_id, limit, before)
    found: list[CodePublishRecord] = []
    cursor = before
    for _ in range(PUBLISH_SCAN_PAGES):
        page = publishing.list_records(session, principal, space_id, 50, cursor)
        found += publishing.list_records(
            session, principal, space_id, 50, cursor, touching=(kind, code)
        )
        if len(found) >= limit or len(page) < 50:
            break
        cursor = page[-1].merged_at
    return found[:limit]


def discard_from_my_draft(
    session: Session, principal: Principal, space_id: str, body: CodeDraftDiscard
) -> CodeDraft | None:

    from modules.codebase import publishing

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    draft = publishing._mine(session, repo, principal)
    if draft is None:
        return None
    if draft.status != "open":
        raise ConflictError("草稿已申请发布，先撤回申请再改")
    store = service._store(repo)
    head = service._ref(session, repo, draft.branch).commit_sha
    main = service._ref(session, repo, service.MAIN).commit_sha
    universe = {
        **service._base_files(store, head, main),
        **service._overlay(engine.files_at(store, head), service._work(session, draft)),
    }
    wanted = {(r.kind, r.code) for r in body.resources}
    directories = [r.directory for r in discover(universe)[0] if (r.kind, r.code) in wanted]
    _discard_from_draft(session, principal, repo, draft, directories)
    session.flush()
    return publishing._view(session, repo, draft)


def _directory_of(files: dict[str, str], kind: str, code: str) -> str | None:
    return next((r.directory for r in discover(files)[0] if (r.kind, r.code) == (kind, code)), None)


def _fail(session: Session, row: CodeApply, message: str) -> None:
    row.state = "failed"
    row.error = message[:2000]
    row.candidate_commit = None
    row.environment_commit = None
    row.finished_at = datetime.now(timezone.utc)
    session.flush()


def get_apply(
    session: Session, principal: Principal, space_id: str, apply_id: str
) -> CodeApplyRecord:
    _space, repo, level = service._peek(session, principal, space_id)
    if repo is None or service._rank(level) < service._rank("view"):
        raise NotFoundError("应用记录不存在")
    row = session.get(CodeApply, apply_id)
    if row is None or row.repo_id != repo.id:
        raise NotFoundError("应用记录不存在")
    return _record_out(session, row, principal)


IN_FLIGHT_STATES = ("checked", "queued", "building")


ASYNC_KINDS = ("model", "dataset", "workflow", "table", "script")
LABELS = {
    "model": "模型",
    "dataset": "数据集",
    "workflow": "工作流",
    "table": "表资产",
    "script": "脚本",
}

STATIC_KINDS = ("workflow", "table", "script")


def model_applies(session: Session, repo: CodeRepo) -> list[CodeApply]:

    rows = session.scalars(
        select(CodeApply)
        .where(CodeApply.repo_id == repo.id, CodeApply.state.in_(IN_FLIGHT_STATES))
        .order_by(CodeApply.created_at)
    )
    return [r for r in rows if any(x["kind"] in ASYNC_KINDS for x in r.resources)]


def tenant_model_applies(session: Session, tenant_id: str) -> list[CodeApply]:

    rows = session.scalars(
        select(CodeApply)
        .where(CodeApply.tenant_id == tenant_id, CodeApply.state.in_(IN_FLIGHT_STATES))
        .order_by(CodeApply.created_at)
    )
    return [r for r in rows if any(x["kind"] in ASYNC_KINDS for x in r.resources)]


def require_models_settled(
    session: Session, repo: CodeRepo, files: dict[str, str], keys: Sequence[tuple[str, str]]
) -> None:

    _check_in_flight(session, repo, files, keys)


def require_no_model_apply(session: Session, repo: CodeRepo) -> None:

    flying = model_applies(session, repo)
    if flying:
        codes = sorted({str(r["code"]) for a in flying for r in a.resources})
        raise ConflictError(
            f"模型「{'、'.join(codes)}」有一次应用正在上线，十几秒后再发布",
            code=ErrorCode.APPLY_IN_FLIGHT,
            params={"models": codes, "apply_id": flying[0].id},
        )


def _apply_model(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    body: CodeApplyRequest,
    *,
    message: str,
) -> CodeApplyRecord:

    item = body.items[0]
    found = _existing(session, repo, principal.actor_id, body.idempotency_key)
    if found is not None:
        return _record_out(session, found)
    draft, touched = _guard_model(
        session, principal, repo, item.kind, item.code, body.discard_draft
    )

    if (body.followers or body.with_reports) and item.kind != "model":
        raise InvalidRequestError("只有模型应用能带跟着改名的报表")
    result = _check(
        session,
        principal,
        space,
        repo,
        item,
        body.followers,
        body.with_reports,
        body.with_datasets,
    )
    if body.check_id != result.check_id:
        raise ConflictError(
            "确认之后内容或影响范围变了，请看一下新的检查结果再应用",
            code=ErrorCode.CHECK_STALE,
            params={"check": result.model_dump(mode="json")},
        )
    blocking = [
        b for b in result.blockers if not (b.kind == "recreated" and body.confirm_recreated)
    ]
    if blocking:
        raise ConflictError(
            blocking[0].message,
            code=ErrorCode.APPLY_BLOCKED,
            params={"check": result.model_dump(mode="json")},
        )
    main = service._ref(session, repo, service.MAIN).commit_sha

    follow_access = access_renames(result) if item.kind == "model" else {}
    if follow_access:
        from modules.governance import access_groups as groups

        changed = groups.follow_renames(
            session, repo.tenant_id, space.id, item.code, **follow_access, settle=False
        )
        if changed:
            record(
                session,
                actor=principal,
                action="data_access_group.follow_rename",
                resource=item.code,
                detail={"space_id": space.id, "stage": "queued", **changed},
            )

    followers = [*body.followers, *body.with_reports]
    if item.kind == "dataset":
        followers += _dataset_followers(session, principal, space, repo, item)[0]

    if body.with_datasets:
        from modules.codebase import instances

        model_instance = instances.resolve(
            session, "model", repo.tenant_id, PRODUCTION, repo.space_id, item.code
        )
        followers += _retire_datasets(
            session, principal, space, repo, item, model_instance, body.with_datasets
        )[1]
    files, after, moves = _plan(session, principal, space, repo, [*body.items, *followers])
    row = _queue_model(
        session,
        principal,
        repo,
        key=body.idempotency_key,
        resources=[
            {
                "kind": item.kind,
                "code": item.code,
                "op": item.op,
                **({"access_renames": follow_access} if follow_access else {}),
            },
            *({"kind": f.kind, "code": f.code, "op": f.op, "follow": True} for f in followers),
        ],
        note=body.note,
        message=message,
        base=main,
        plan=(files, after, moves),
        draft=draft if touched else None,
    )
    return _record_out(session, row)


def _guard_model(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    kind: str,
    code: str,
    discard_draft: bool,
) -> tuple[CodeChange | None, bool]:

    label = LABELS.get(kind, kind)
    draft, touched = _draft_conflicts(session, principal, repo, {(kind, code)})
    if touched and not discard_draft:
        raise ConflictError(
            f"你的草稿里有{label}「{code}」还没发布的修改",
            code=ErrorCode.DRAFT_HAS_CHANGES,
            params={"resources": [{"kind": kind, "code": code}]},
        )
    if touched and draft is not None and draft.status != "open":
        raise ConflictError(f"草稿已申请发布，先撤回申请再改这个{label}")
    same = [
        a
        for a in model_applies(session, repo)
        if any(r["kind"] == kind and r["code"] == code for r in a.resources)
    ]
    if same:
        raise ConflictError(
            f"{label}「{code}」有一次应用还没上线，等它完成再改",
            code=ErrorCode.APPLY_IN_FLIGHT,
            params={"models": [code], "apply_id": same[0].id},
        )
    return draft, bool(touched)


def _queue_model(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    *,
    key: str,
    resources: list[dict[str, Any]],
    note: str | None,
    message: str,
    base: str,
    plan: Plan,
    draft: CodeChange | None,
    title: str = "",
) -> CodeApply:

    from modules.governance import collection_execution

    files, after, moves = plan
    candidate = _commit_candidate(session, principal, repo, base, files, after, moves, message)
    row = CodeApply(
        id=str(uuid.uuid4()),
        tenant_id=repo.tenant_id,
        repo_id=repo.id,
        created_by=principal.actor_id,
        idempotency_key=key,
        base_commit=base,
        candidate_commit=candidate,
        resources=with_names(plan, resources, title),
        note=note,
        state="queued",
        requester=collection_execution.identity_proof(principal),
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
    except IntegrityError:
        existing = _existing(session, repo, principal.actor_id, key)
        if existing is None:
            raise
        return existing
    if draft is not None:
        resource = row.resources[0]
        main_key = (str(resource["kind"]), str(resource["code"]))
        directory = next((d for d in moves.get(main_key, ()) if d), None)
        if directory and resource["kind"] == "dataset":
            row.resources = [{**resource, "discard_draft": directory}, *row.resources[1:]]
        elif directory:
            _discard_from_draft(session, principal, repo, draft, [directory])
    record(
        session,
        actor=principal,
        action="code.apply.queued",
        resource=row.id,
        detail={"base": base, "candidate": candidate, "resources": row.resources},
    )
    dispatch_repo(session, repo)
    return row


def _revert_model(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    row: CodeApply,
    *,
    discard_draft: bool,
) -> CodeRevertResult:

    key = f"revert:{row.id}"
    if (done := _existing(session, repo, principal.actor_id, key)) is not None:
        return CodeRevertResult(record=_record_out(session, done), skipped=[])
    assert row.candidate_commit is not None

    keys = [(str(r["kind"]), str(r["code"])) for r in row.resources]
    kind, code = next(k for k in keys if k[0] in ASYNC_KINDS)
    follow = {(str(r["kind"]), str(r["code"])) for r in row.resources if r.get("follow")}
    store = service._store(repo)
    before = _texts(store, row.base_commit)
    candidate = _texts(store, row.candidate_commit)

    def dir_in(tree: dict[str, str], key: tuple[str, str]) -> str | None:
        return next((r.directory for r in discover(tree)[0] if (r.kind, r.code) == key), None)

    dirs = {k: (dir_in(before, k), dir_in(candidate, k)) for k in keys}
    prefixes = {k: [d for d in pair if d is not None] for k, pair in dirs.items()}
    head = service._ref(session, repo, service.MAIN).commit_sha
    touched = _touched_after(store, head, row.candidate_commit, prefixes)
    hit = next((k for k in keys if touched is None or k in touched), None)
    if hit is not None:
        raise ConflictError(
            f"这次应用之后{LABELS.get(hit[0], hit[0])}「{hit[1]}」又被改过了，不能撤销"
        )
    draft, in_draft = _guard_model(session, principal, repo, kind, code, discard_draft)
    files = _texts(store, head)
    after = dict(files)
    moves: dict[tuple[str, str], tuple[str | None, str | None]] = {}
    for key_ in keys:
        current = dir_in(files, key_)
        moves[key_] = (current, dirs[key_][0])
        if current is not None:
            for p in [p for p in after if p.startswith(current + "/")]:
                del after[p]
    for key_ in keys:
        before_dir = dirs[key_][0]
        if before_dir is None:
            continue
        if any(p.startswith(before_dir + "/") for p in after):
            raise ConflictError(f"目录 {before_dir} 已被别的资源占用，不能恢复 {key_[1]}")
        for p, content in before.items():
            if p.startswith(before_dir + "/"):
                after[p] = content
    title = row.note or code
    queued = _queue_model(
        session,
        principal,
        repo,
        key=key,
        resources=[
            {
                "kind": k,
                "code": c,
                "op": "save" if dirs[(k, c)][0] else "delete",
                **({"follow": True} if (k, c) in follow else {}),
            }
            for k, c in keys
        ],
        note=f"撤销：{title}"[:500],
        message=f"撤销：{title}"[:200],
        base=head,
        plan=(files, after, moves),
        draft=draft if in_draft else None,
        title=f"撤销：{notices.apply_title(row.note, row.resources)}",
    )
    return CodeRevertResult(record=_record_out(session, queued), skipped=[])


def _resource_dirs(paths: set[str], *trees: dict[str, str]) -> set[str]:

    out: set[str] = set()
    for tree in trees:
        for resource in discover(tree)[0]:
            prefix = resource.directory + "/" if resource.directory else ""
            if any(p.startswith(prefix) for p in paths):
                out.add(resource.directory)
    return out


def rebase(
    store: Any, base: str, candidate: str, onto: str, *, reports_only: bool = False
) -> str | None:

    if onto == base:
        return candidate
    old, mine, theirs = (engine.files_at(store, c) for c in (base, candidate, onto))
    changed = {p for p, _k in engine.diff(old, mine)}
    moved = {p for p, _k in engine.diff(old, theirs)}
    if _resource_dirs(changed, old, mine) & _resource_dirs(moved, old, theirs):
        return None
    if reports_only:
        reports = {
            r.directory
            for tree in (old, theirs)
            for r in discover(tree)[0]
            if r.kind in REPORT_KINDS
        }
        if any(not any(p.startswith(d + "/") for d in reports) for p in moved):
            return None
    result = dict(theirs)
    for path in changed:
        if path in mine:
            result[path] = mine[path]
        else:
            result.pop(path, None)
    info = engine.read_commit(store, candidate)
    return engine.create_commit(
        store,
        tree=engine.write_tree(store, result),
        parents=[onto],
        author=info.author,
        message=info.message,
    )


def _stale(session: Session, row: CodeApply, message: str) -> None:
    row.state, row.error, row.finished_at = "stale", message, datetime.now(timezone.utc)
    notices.apply_finished(session, row)
    session.flush()


STALE_MESSAGE = "上线之前别人改了同一份内容，这次应用没有生效：请重新打开后再改"


def dispatch_repo(session: Session, repo: CodeRepo) -> CodeApply | None:

    from modules.codebase import deploy

    env = production(session, repo, lock=True)
    if env is None:
        deploy.ensure_environment(session, repo)
        env = production(session, repo, lock=True)
    if env is None or deploy.active_deployment(session, env) is not None:
        return None
    store = service._store(repo)
    queued = session.scalars(
        select(CodeApply)
        .where(
            CodeApply.repo_id == repo.id,
            CodeApply.state == "queued",
            CodeApply.deployment_id.is_(None),
        )
        .order_by(CodeApply.created_at)
        .with_for_update(skip_locked=True)
    )
    for row in queued:
        main = service._ref(session, repo, service.MAIN).commit_sha
        assert row.candidate_commit is not None
        moved = rebase(store, row.base_commit, row.candidate_commit, main)
        if moved is None:
            _stale(session, row, STALE_MESSAGE)
            continue
        row.base_commit, row.candidate_commit = main, moved
        deployment = deploy._enqueue(session, env, moved, "deploy", row.created_by)
        deployment.state = {
            "requester": row.requester or {},
            "apply_id": row.id,
            "trigger": "apply",
        }
        deploy._log(deployment, f"模型应用（{row.note or row.id[:8]}）")
        row.deployment_id = deployment.id
        session.flush()
        return row
    return None


def dispatch(factory: Any) -> None:

    applies = CodeApply.__table__
    repos = select(applies.c.repo_id, applies.c.tenant_id).where(
        applies.c.state == "queued", applies.c.deployment_id.is_(None)
    )
    with factory() as session:
        pending = sorted(set(session.execute(repos).all()))
    for repo_id, tenant_id in pending:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant_id
                repo = session.get(CodeRepo, repo_id)
                if repo is not None:
                    dispatch_repo(session, repo)
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("code_apply_dispatch_failed", repo=repo_id)


LOST_MESSAGE = "上线的那一单部署没有完成（被取消或记录丢失），这次应用没有生效，可以重新应用"


def _landed(store: Any, env: CodeEnvironment | None, candidate: str) -> bool:

    deployed = env.deployed_commit if env is not None else None
    if not deployed:
        return False
    return deployed == candidate or engine.is_ancestor(store, candidate, deployed)


def reconcile_one(session: Session, apply_id: str) -> str | None:

    from modules.codebase import deploy

    row = session.scalar(
        select(CodeApply)
        .where(CodeApply.id == apply_id, CodeApply.state.in_(("queued", "building")))
        .with_for_update(skip_locked=True)
    )
    if row is None or row.deployment_id is None or row.candidate_commit is None:
        return None
    deployment = session.get(CodeDeployment, row.deployment_id)
    if deployment is not None and deployment.status in deploy.ACTIVE:
        return None
    repo = session.get(CodeRepo, row.repo_id)
    if repo is None:
        return None
    env = production(session, repo)
    now = datetime.now(timezone.utc)
    if _landed(service._store(repo), env, row.candidate_commit):
        row.state, row.environment_commit = "applied", row.candidate_commit
        action = "code.apply.applied"
    else:
        row.state = "failed"
        row.error = ((deployment.error if deployment is not None else None) or LOST_MESSAGE)[:4000]
        action = "code.apply.failed"
    row.finished_at = now
    notices.apply_finished(session, row)
    session.add(
        AuditLog(
            actor_type="system",
            actor_id="code-reconcile",
            action=action,
            resource=row.id,
            detail={
                "reconciled": True,
                "deployment": row.deployment_id,
                "deployment_status": deployment.status if deployment is not None else None,
                "candidate": row.candidate_commit,
            },
        )
    )
    session.flush()
    return row.state


def release_row_policies(session: Session, apply_id: str) -> None:

    row = session.get(CodeApply, apply_id, with_for_update=True)
    repo = session.get(CodeRepo, row.repo_id) if row is not None else None
    if row is None or repo is None or row.state not in ("failed", "stale"):
        return

    env = production(session, repo, lock=True)
    held = {r["code"]: r["row_policy"] for r in row.resources if "row_policy" in r}
    busy = {r["code"] for a in model_applies(session, repo) for r in a.resources}
    if not held or held.keys() & busy:
        return
    files = _texts(service._store(repo), service._ref(session, repo, service.MAIN).commit_sha)
    policies = dict(env.row_policies or {}) if env is not None else {}
    released = [
        code
        for code, choice in held.items()
        if policies.get(code) == choice and _directory_of(files, "model", code) is None
    ]
    if env is not None and released:
        env.row_policies = {c: v for c, v in policies.items() if c not in released}

        env.revision += 1
        session.add(
            AuditLog(
                actor_type="system",
                actor_id="code-reconcile",
                action="code.copy.row_policy_released",
                resource=repo.id,
                detail={"apply": row.id, "models": released},
            )
        )
    row.resources = [{k: v for k, v in r.items() if k != "row_policy"} for r in row.resources]


def reconcile(factory: Any) -> None:

    from modules.codebase import deploy

    applies, deployments = CodeApply.__table__, CodeDeployment.__table__
    stuck = (
        select(applies.c.id, applies.c.tenant_id)
        .outerjoin(deployments, deployments.c.id == applies.c.deployment_id)
        .where(
            applies.c.state.in_(("queued", "building")),
            applies.c.deployment_id.is_not(None),
            (deployments.c.id.is_(None)) | (deployments.c.status.not_in(deploy.ACTIVE)),
        )
    )
    with factory() as session:
        pending = list(session.execute(stuck).all())
    for apply_id, tenant_id in pending:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant_id
                reconcile_one(session, apply_id)
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("code_apply_reconcile_failed", apply=apply_id)
    ended = select(applies.c.id, applies.c.tenant_id).where(
        applies.c.state.in_(("failed", "stale")),
        applies.c.resources.contains([{"row_policy": {}}]),
    )
    with factory() as session:
        pending = list(session.execute(ended).all())
    for apply_id, tenant_id in pending:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant_id
                release_row_policies(session, apply_id)
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("code_copy_row_policy_release_failed", apply=apply_id)


def _model_native(
    session: Session, repo: CodeRepo, texts: dict[str, str], directory: str | None
) -> Any:

    from contracts.semantic_model import SemanticModelDraft
    from modules.codebase import resources

    if directory is None:
        return None
    own = {p: t for p, t in texts.items() if p == "shuzi.yaml" or p.startswith(directory + "/")}
    for item in resources._decode_all(session, repo, own)[0]:
        if item.resource.kind == "model" and isinstance(item.definition, SemanticModelDraft):
            return item.definition
    return None


def _live_model(session: Session, instance: str) -> PublishedSemanticModel | None:

    from db.models import SemanticModel
    from modules.codebase import resources

    row = session.get(SemanticModel, instance)
    if row is None:
        return None
    return resources._published_model(session, row.space_id or "", instance)


def _new_problems(before: list[CodeProblem], after: list[CodeProblem]) -> list[CodeProblem]:

    known = {p.problem_id for p in before}
    return [p for p in after if p.problem_id not in known]


def _check(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    item: CodeApplyItem,
    followers: Sequence[CodeApplyItem] = (),
    with_reports: Sequence[CodeApplyItem] = (),
    with_datasets: Sequence[str] = (),
) -> CodeApplyCheck:

    with _decoding():
        return _check_once(
            session, principal, space, repo, item, followers, with_reports, with_datasets
        )


def _check_once(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    item: CodeApplyItem,
    followers: Sequence[CodeApplyItem] = (),
    with_reports: Sequence[CodeApplyItem] = (),
    with_datasets: Sequence[str] = (),
) -> CodeApplyCheck:

    from modules.codebase import dependents, deploy, impact, instances, resources, validation
    from modules.codebase import renames as renaming
    from modules.governance import access_groups, authorization, native_sql, spaces

    if with_datasets and not (item.kind == "model" and item.op == "delete"):
        raise InvalidRequestError("只有删除模型时能带上一起下线的数据集")
    if item.kind == "dataset":
        if followers or with_reports:
            raise InvalidRequestError("数据集应用跟着改的模型由服务端生成，不用带")
        return _check_dataset(session, principal, space, repo, item)
    if item.kind in STATIC_KINDS:
        if followers or with_reports:
            raise InvalidRequestError("只有模型应用能带跟着改名的报表")
        return _check_static(session, principal, space, repo, item)
    if item.kind != "model":
        raise InvalidRequestError("只有模型、数据集、工作流、表资产和脚本的应用要先检查")
    main = service._ref(session, repo, service.MAIN).commit_sha
    files, after, moves = _plan(session, principal, space, repo, [item])
    before_dir, after_dir = moves[(item.kind, item.code)]
    old = _model_native(session, repo, files, before_dir)
    new = _model_native(session, repo, after, after_dir) if item.op != "delete" else None

    ren = renaming.model_renames(
        (old.native, old.lineage) if old is not None else None,
        (new.native, new.lineage) if new is not None else None,
    )
    candidates = (
        {
            (r.kind, r.code): r
            for r in discover(files)[0]
            if r.kind in ("chart", "dashboard") and item.code in report_models(files, r)
        }
        if ren
        else {}
    )
    sent = {(f.kind, f.code) for f in followers}
    stray = sorted(f"{k}:{c}" for k, c in sent - set(candidates))
    if stray:
        raise InvalidRequestError(
            "跟着改名的只能是本空间里用到这个模型的图表 / 看板：" + "、".join(stray)
        )
    if any(r.kind not in REPORT_KINDS for r in with_reports):
        raise InvalidRequestError("和模型一起上线的只能是报表")
    if sent & {(r.kind, r.code) for r in with_reports}:
        raise InvalidRequestError("同一份报表不能既跟着改名又一起上线")

    followers = [*followers, *with_reports]
    instance = instances.resolve(
        session, "model", repo.tenant_id, PRODUCTION, repo.space_id, item.code
    )

    retire, retiring = _retire_datasets(
        session, principal, space, repo, item, instance, with_datasets
    )
    if followers or retiring:
        files, after, moves = _plan(session, principal, space, repo, [item, *followers, *retiring])
    blockers: list[CodeApplyBlocker] = []

    introduced = [
        i for i in _introduced(session, repo, files, after) if i.resource_kind not in REPORT_KINDS
    ]
    if introduced:
        blockers.append(_invalid(introduced))
    warehouse_notes: list[str] = []
    own = _own_column_problems(
        session, principal, repo, files, after, item.code, before_dir, after_dir, warehouse_notes
    )
    if own:
        blockers.append(_column_blocker(own))
    env = production(session, repo)
    if new is not None and item.code not in (env.row_policies if env is not None else {}):
        blockers.append(
            CodeApplyBlocker(
                kind="row_policy",
                message=deploy.row_policy_missing(
                    [item.code],
                    new=_live_model(session, instance) is None,
                    holders=authorization.holders(session, principal, space, "rowpolicy.bind"),
                    then="应用",
                ),
                paths=[item.code],
            )
        )
    if new is not None and not principal.is_admin:
        try:
            native_sql.require_safe_publication(principal, new)
        except ForbiddenError:
            blockers.append(
                CodeApplyBlocker(
                    kind="needs_admin",
                    message=f"模型 {new.name or item.code} 里有超出安全表达式的原生 SQL，"
                    "上线需要平台管理员",
                    paths=[item.code],
                )
            )

    live = _live_model(session, instance)
    if live is None and new is not None:
        live = PublishedSemanticModel(
            id=instance,
            name=new.name or item.code,
            semantic_revision="",
            views=[],
            release_id="",
            artifact_id="",
            members=[],
        )
    old_native = old.native if old is not None else None
    new_native = new.native if new is not None else None
    changed = impact.after_change(live, old_native, new_native, views=ren.views, fields=ren.fields)
    dropped = impact.after_change(
        live,
        old_native,
        new_native,
        drop=set(item.recreated),
        views=ren.views,
        fields=ren.fields,
    )

    ctx = resources._context(session, space.id, discover(after)[0], repo, after)

    def tree(model: PublishedSemanticModel | None):  # type: ignore[no-untyped-def]
        return lambda code: model if code == item.code else ctx.published_model(code)

    base = validation.validate(files, ctx.published_model)
    broken_here = _new_problems(base, validation.validate(after, tree(changed)))
    recreated_here = _new_problems(base + broken_here, validation.validate(after, tree(dropped)))

    uses = impact.reports_using(session, repo.tenant_id, [instance])
    cache: dict[str, PublishedSemanticModel | None] = {}

    def lookup(model: PublishedSemanticModel | None):  # type: ignore[no-untyped-def]
        def published(mid: str) -> PublishedSemanticModel | None:
            if mid == instance:
                return model
            if mid not in cache:
                cache[mid] = _live_model(session, mid)
            return cache[mid]

        return published

    visible = spaces.reachable_ids(session, principal)
    names: dict[str, str] = {}
    broken: list[CodeImpactReport] = []
    recreated: list[CodeImpactReport] = []
    hidden_broken = hidden_recreated = 0

    def report(
        space_id: str, same: bool, kind: str, rid: str, name: str, problems: list[CodeProblem]
    ) -> CodeImpactReport:
        return CodeImpactReport(
            space_id=space_id,
            space_name=names.get(space_id, ""),
            same_space=same,
            kind=kind,
            id=rid,
            name=name,
            problems=[f"{p.location}：{p.message}" for p in problems],
            fields=sorted({p.field for p in problems if p.field}),
        )

    def group(problems: list[CodeProblem]) -> dict[tuple[str, str], list[CodeProblem]]:
        out: dict[tuple[str, str], list[CodeProblem]] = {}
        for p in problems:
            out.setdefault((p.kind, p.code), []).append(p)
        return out

    others = [u for u in uses if u.space_id != space.id]
    if any(u.space_id in visible for u in others) or broken_here or recreated_here:
        wanted = {space.id} | {u.space_id for u in others if u.space_id in visible}
        rows = session.execute(select(Space.id, Space.name).where(Space.id.in_(wanted)))
        names = {sid: name for sid, name in rows.all()}
    for (kind, code), found in group(broken_here).items():
        broken.append(report(space.id, True, kind, code, found[0].name, found))
    for (kind, code), found in group(recreated_here).items():
        recreated.append(report(space.id, True, kind, code, found[0].name, found))
    for use in others:
        document = session.get(LibraryEntry, use.id)
        doc = (document.document if document is not None else None) or {}

        def run(model: PublishedSemanticModel | None, use=use, doc=doc) -> list[CodeProblem]:  # type: ignore[no-untyped-def]
            return validation.check_document(use.kind, use.id, use.name, doc, lookup(model))

        was = run(live)
        now = _new_problems(was, run(changed))
        then = _new_problems(was + now, run(dropped))
        seen = use.space_id in visible
        if now:
            if seen:
                broken.append(report(use.space_id, False, use.kind, use.id, use.name, now))
            else:
                hidden_broken += 1
        if then:
            if seen:
                recreated.append(report(use.space_id, False, use.kind, use.id, use.name, then))
            else:
                hidden_recreated += 1
    if broken or hidden_broken:
        listed = "、".join(r.name for r in broken[:5]) + ("等" if len(broken) > 5 else "")
        message = (
            f"这次改动会让 {len(broken) + hidden_broken} 份报表打不开或缺字段"
            + (f"：{listed}" if listed else "")
            + (f"；另有 {hidden_broken} 份在你看不到的空间里" if hidden_broken else "")
            + "。先改好这些报表，或者别删 / 别改它们用到的字段"
        )
        blockers.append(
            CodeApplyBlocker(kind="breaks_reports", message=message, paths=[r.id for r in broken])
        )
    if recreated or hidden_recreated:
        count = len(recreated) + hidden_recreated
        blockers.append(
            CodeApplyBlocker(
                kind="recreated",
                message=f"删掉又新建的同名字段有 {count} 份报表在用：它们会接着用新字段，"
                "含义如果变了请确认",
                paths=sorted({f for r in recreated for f in r.fields}),
            )
        )

    text_blockers, text_warnings = _text_checks(session, repo, files, after)
    blockers += text_blockers
    warehouse_notes += text_warnings
    report_renames = [
        CodeRename(explore=r["explore"], type=r["type"], old=r["from"], new=r["to"])
        for r in ren.report_renames(item.code)
    ]
    follow = [CodeFollow(kind=k, code=c, included=(k, c) in sent) for (k, c) in sorted(candidates)]
    body = {
        "base": main,
        "item": item.model_dump(mode="json"),
        "followers": [f.model_dump(mode="json") for f in followers],
        "renames": [r.model_dump(mode="json") for r in report_renames],
        "blockers": [b.model_dump(mode="json") for b in blockers],
        "broken": [r.model_dump(mode="json") for r in broken],
        "recreated": [r.model_dump(mode="json") for r in recreated],
        "hidden": [hidden_broken, hidden_recreated],
        "using": len(uses),
        "with_datasets": sorted(with_datasets),
    }
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode())
    return CodeApplyCheck(
        check_id=digest.hexdigest()[:32],
        base_commit=main,
        blockers=blockers,
        broken=broken,
        hidden_broken=hidden_broken,
        recreated=recreated,
        hidden_recreated=hidden_recreated,
        using=len(uses),
        renames=report_renames,
        follow=follow,
        dependents=dependents.of_model(
            session, repo.tenant_id, space.id, repo, item.code, instance
        ),
        retire_datasets=retire,
        warnings=warehouse_notes,
        access_refs=[
            CodeAccessRef.model_validate(r)
            for r in access_groups.refs(
                session,
                repo.tenant_id,
                space.id,
                item.code,
                {v: set(m) for v, m in impact.exposed(new_native).items()}
                if new_native is not None
                else None,
                ren.views,
                ren.fields,
            )
        ],
    )


def access_renames(check: CodeApplyCheck) -> dict[str, Any]:

    views: dict[str, str] = {}
    fields: dict[str, dict[str, str]] = {}
    for ref in check.access_refs:
        if ref.reason != "renamed" or ref.to_view is None:
            continue
        if ref.to_view != ref.view:
            views[ref.view] = ref.to_view
        fields.setdefault(ref.to_view, {}).update(ref.to_fields)
    fields = {v: m for v, m in fields.items() if m}
    return {"views": views, "fields": fields} if views or fields else {}


def _cube_tables(files: dict[str, str], resource: Resource) -> dict[str, tuple[str, str]]:

    out: dict[str, tuple[str, str]] = {}
    for name, text_ in files_of(resource, files).items():
        if name.startswith("cubes/") and name.endswith((".yml", ".yaml")):
            doc = load_yaml(text_, resource.file(name), [])
            ref = doc.get("sql_table")
            if isinstance(doc.get("name"), str) and isinstance(ref, str) and "." in ref:
                dataset, _, table = ref.partition(".")
                out[doc["name"]] = (dataset, table)
    return out


def _retire_datasets(
    session: Session,
    principal: Principal,
    space: Any,
    repo: CodeRepo,
    item: CodeApplyItem,
    instance: str,
    wanted: Sequence[str],
) -> tuple[list[CodeRetireDataset], list[CodeApplyItem]]:

    from modules.codebase import dependents
    from modules.codebase import resources as res

    if item.kind != "model" or item.op != "delete":
        return [], []
    decoded, _extra, files, blobs = res._scan(session, principal, space.id, None)
    found = dependents.retire_candidates(
        session, principal, repo.tenant_id, space.id, item.code, instance, decoded, files, blobs
    )
    usable = {c.code: delete for c, delete in found if not c.blocked}
    stray = sorted(set(wanted) - set(usable))
    if stray:
        raise InvalidRequestError(
            "这些数据集不能和模型一起下线（还有别的地方在用，或者不是这个模型绑的）："
            + "、".join(stray)
        )
    retiring = [usable[code] for code in sorted(set(wanted))]
    if retiring:
        _require_access(session, principal, space, retiring, [])
    return [c.model_copy(update={"included": c.code in wanted}) for c, _ in found], retiring


def _dataset_followers(
    session: Session, principal: Principal, space: Any, repo: CodeRepo, item: CodeApplyItem
) -> tuple[list[CodeApplyItem], list[CodeFollow], list[str]]:

    from modules.codebase import renames as renaming
    from modules.codebase import resources as res
    from modules.codebase.sql_rename import SqlRenameError, rename_in_cube
    from modules.semantic_models.checks import stale_members, without_members

    if item.op != "save":
        return [], [], []
    decoded, _extra, files, blobs = res._scan(session, principal, space.id, None)
    _main, after, _moves = _plan(session, principal, space, repo, [item])
    before_entries = _dataset_entries(session, repo, files, item.code)
    now_entries = _dataset_entries(session, repo, after, item.code)
    found = renaming.column_renames(
        [t.model_dump(mode="json") for t in before_entries.values()],
        [t.model_dump(mode="json") for t in now_entries.values()],
    )
    declared = {
        table: {column.column for column in entry.columns}
        for table, entry in now_entries.items()
        if entry.columns
    }
    if not found and not declared:
        return [], [], []
    env = production(session, repo)
    policies = env.row_policies if env is not None else {}
    followers: list[CodeApplyItem] = []
    follow: list[CodeFollow] = []
    failed: list[str] = []
    for code in _models_binding(files, item.code):
        target = res._find(decoded, "model", code)
        if target is None:
            continue
        resource = target.resource
        tables = {
            cube: table
            for cube, (dataset, table) in _cube_tables(files, resource).items()
            if dataset == item.code
        }
        per_cube = {cube: found[table] for cube, table in tables.items() if table in found}
        columns = {cube: declared[table] for cube, table in tables.items() if table in declared}
        if not per_cube and not columns:
            continue
        draft = _model_native(session, repo, files, resource.directory)
        if draft is None:
            failed.append(f"模型 {code}：读不出定义")
            continue
        original = draft.native.get("cubes") or []
        try:
            cubes = [
                rename_in_cube(cube, per_cube) if per_cube and isinstance(cube, dict) else cube
                for cube in original
            ]
        except SqlRenameError as error:
            failed.append(f"模型 {code}：{error}")
            continue
        native = {**draft.native, "cubes": cubes}
        choice = policies.get(code)
        row_member = [member for _, member in choice_rules(choice)]
        stale = stale_members(native, columns, row_member=row_member)
        if stale:
            native = without_members(native, stale)
        if native["cubes"] == original:
            continue
        definition = draft.model_dump(mode="json")
        definition["native"] = native
        prefix = resource.directory + "/" if resource.directory else ""
        followers.append(
            CodeApplyItem(
                kind="model",
                code=code,
                op="save",
                definition=definition,
                base={p[len(prefix) :]: b for p, b in blobs.items() if p.startswith(prefix)},
            )
        )
        follow.append(
            CodeFollow(
                kind="model",
                code=code,
                name=draft.name,
                included=True,
                auto=True,
                changes=sorted(
                    f"{table}.{old} → {new}"
                    for table, names in found.items()
                    if table in set(tables.values())
                    for old, new in names.items()
                ),
                removed=[f"{cube}.{name}" for cube, _kind, name in stale],
            )
        )
    return followers, follow, failed


def _models_binding(files: dict[str, str], dataset: str) -> list[str]:

    out: set[str] = set()
    for resource in discover(files)[0]:
        if resource.kind != "model":
            continue
        for name, text_ in files_of(resource, files).items():
            if name.startswith("cubes/") and name.endswith((".yml", ".yaml")):
                ref = load_yaml(text_, resource.file(name), []).get("sql_table")
                if isinstance(ref, str) and ref.partition(".")[0] == dataset:
                    out.add(resource.code)
    return sorted(out)


_DECODED: ContextVar[dict[Any, Any] | None] = ContextVar("applying_decoded", default=None)


@contextmanager
def _decoding() -> Iterator[None]:
    if _DECODED.get() is not None:
        yield
        return
    token = _DECODED.set({})
    try:
        yield
    finally:
        _DECODED.reset(token)


def _decode_tree(session: Session, repo: CodeRepo, texts: dict[str, str]) -> Any:

    from modules.codebase import resources

    memo = _DECODED.get()
    if memo is None:
        return resources._decode_all(session, repo, texts)
    digest = hashlib.sha256(repo.id.encode())
    for path in sorted(texts):
        digest.update(b"\0" + path.encode() + b"\0" + texts[path].encode())
    key = digest.hexdigest()
    if key not in memo:
        memo[key] = resources._decode_all(session, repo, texts)
    return memo[key]


def _dataset_entries(
    session: Session, repo: CodeRepo, texts: dict[str, str], code: str
) -> dict[str, Any]:

    from contracts.dataset_collection import DatasetCollectionDraft

    for item in _decode_tree(session, repo, texts)[0]:
        if (item.resource.kind, item.resource.code) == ("dataset", code) and isinstance(
            item.definition, DatasetCollectionDraft
        ):
            return {t.id: t for t in item.definition.tables}
    return {}


def native_errors(
    session: Session,
    repo: CodeRepo,
    tree: dict[str, str],
    directory: str | None,
    *,
    live: bool = False,
    warnings: list[str] | None = None,
) -> tuple[Any, dict[Any, Any]]:

    with _decoding():
        return _native_errors(session, repo, tree, directory, live, warnings)


def _native_errors(
    session: Session,
    repo: CodeRepo,
    tree: dict[str, str],
    directory: str | None,
    live: bool,
    warnings: list[str] | None,
) -> tuple[Any, dict[Any, Any]]:
    from modules.semantic_models import service as models
    from modules.semantic_models.checks import check_native

    draft = _model_native(session, repo, tree, directory) if directory else None
    if draft is None:
        return None, {}
    specs: dict[str, Any] = {}
    extra: list[tuple[str, str]] = []
    memo = _DECODED.get()
    assert memo is not None
    warehouse_memo = memo.setdefault(("warehouse",), {})
    for cube, binding in draft.bindings.items():
        entry = (
            _dataset_entries(session, repo, tree, binding.collection_id).get(binding.table_id)
            if binding.collection_id and binding.table_id
            else None
        )
        if binding.registration_id or (entry is not None and entry.direct):
            if not live:
                continue
            spec, problems, warning = models.direct_precheck(
                session,
                draft.space_id,
                cube,
                binding,
                entry if entry is not None and entry.direct else None,
                warehouse_memo,
            )
            if spec is not None:
                specs[cube] = spec
            extra += [(cube, p) for p in problems]
            if warning and warnings is not None and warning not in warnings:
                warnings.append(warning)
            continue
        if not binding.table_id:
            continue
        try:
            current, _resolved = models._resolve_binding(session, binding, draft.space_id)
        except AppError:
            continue
        specs[cube] = (
            current.model_copy(
                update={
                    "columns": entry.columns or current.columns,
                    "primary_key": entry.grain or current.primary_key,
                }
            )
            if entry is not None
            else current
        )
    row_member = [m for _, m in draft.row_policy.rules_of()] if draft.row_policy else None
    found = {
        (*issue.path, issue.message): issue.model_dump(mode="json")
        for issue in check_native(draft.native, set(draft.bindings), specs, row_member=row_member)
        if issue.severity == "error"
    }
    for cube, message in extra:
        path = ["cubes", cube]
        found[("cubes", cube, message)] = {
            "code": "warehouse_column",
            "path": path,
            "message": message,
            "severity": "error",
        }
    return draft, found


def _own_column_problems(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    files: dict[str, str],
    after: dict[str, str],
    code: str,
    before_dir: str | None,
    after_dir: str | None,
    warnings: list[str] | None = None,
) -> list[CodeFailureIssue]:

    from modules.governance import spaces

    session.info.setdefault("reachable_space_ids", spaces.reachable_ids(session, principal))
    _old, before = native_errors(session, repo, files, before_dir, live=True)
    draft, now = native_errors(session, repo, after, after_dir, live=True, warnings=warnings)
    fresh = [item for key, item in now.items() if key not in before]
    if draft is None or not fresh:
        return []
    return failures.model_issues(code, draft.name, draft.native, fresh)


def _column_blocker(introduced: list[CodeFailureIssue]) -> CodeApplyBlocker:
    return CodeApplyBlocker(
        kind="invalid",
        message=failures.summary(
            "这次改动新引入了问题：" if len(introduced) == 1 else "这次改动新引入了",
            [f"模型 {i.resource_code}：{i.message}" for i in introduced],
        ),
        paths=sorted({f"模型 {i.resource_code}" for i in introduced}),
        issues=introduced[: failures.MAX_ISSUES],
    )


def _model_column_problems(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    files: dict[str, str],
    after: dict[str, str],
    code: str,
) -> list[CodeFailureIssue]:

    from modules.codebase import instances
    from modules.governance import spaces
    from modules.semantic_models import service as models
    from modules.semantic_models.checks import check_native

    old, new = (
        _dataset_entries(session, repo, files, code),
        _dataset_entries(session, repo, after, code),
    )
    instance = instances.resolve(
        session, "dataset", repo.tenant_id, PRODUCTION, repo.space_id, code
    )
    session.info.setdefault("reachable_space_ids", spaces.reachable_ids(session, principal))
    out: list[CodeFailureIssue] = []
    for model_code in _models_binding(after, code):
        directory = next(
            (r.directory for r in discover(after)[0] if (r.kind, r.code) == ("model", model_code)),
            None,
        )
        draft = _model_native(session, repo, after, directory)
        if draft is None:
            continue
        before_specs: dict[str, Any] = {}
        after_specs: dict[str, Any] = {}
        for cube, binding in draft.bindings.items():
            if binding.collection_id not in (code, instance) or not binding.table_id:
                continue
            try:
                live, _resolved = models._resolve_binding(session, binding, draft.space_id)
            except AppError:
                continue
            for specs, entries in ((before_specs, old), (after_specs, new)):
                entry = entries.get(binding.table_id)
                specs[cube] = (
                    live.model_copy(
                        update={
                            "columns": entry.columns or live.columns,
                            "primary_key": entry.grain or live.primary_key,
                        }
                    )
                    if entry is not None
                    else None
                )
        if not after_specs:
            continue
        bound = set(draft.bindings)
        row_member = [m for _, m in draft.row_policy.rules_of()] if draft.row_policy else None

        def found(
            specs: dict[str, Any],
            native: Any = draft.native,
            bound: set[str] = bound,
            row_member: list[str] | None = row_member,
        ) -> dict[tuple[str, ...], dict[str, Any]]:
            return {
                (*issue.path, issue.message): issue.model_dump(mode="json")
                for issue in check_native(native, bound, specs, row_member=row_member)
                if issue.severity == "error"
            }

        before_found = found(before_specs)
        out += failures.model_issues(
            model_code,
            draft.name,
            draft.native,
            [item for key, item in found(after_specs).items() if key not in before_found],
        )
    return out


def _check_dataset(
    session: Session, principal: Principal, space: Any, repo: CodeRepo, item: CodeApplyItem
) -> CodeApplyCheck:

    from modules.codebase import resources

    main = service._ref(session, repo, service.MAIN).commit_sha

    followers, follow, unfollowed = _dataset_followers(session, principal, space, repo, item)
    files, after, _moves = _plan(session, principal, space, repo, [item, *followers])
    blockers: list[CodeApplyBlocker] = []
    if unfollowed:
        blockers.append(
            CodeApplyBlocker(
                kind="rename_unfollowed",
                message="改了列名，但这些模型里的 SQL 没法自动跟着改，请先手动改好："
                + "；".join(unfollowed),
                paths=[],
            )
        )
    from modules.governance import collection_execution

    try:
        collection_execution.require_dataset_action(session, principal, space.id, "publish")
    except ForbiddenError as error:
        blockers.append(
            CodeApplyBlocker(
                kind="needs_admin",
                message=f"数据集 {item.code} 上线要构建数据：{error.message}",
                paths=[item.code],
            )
        )

    def errors(texts: dict[str, str]) -> set[tuple[str, str]]:
        decoded, extra = _decode_tree(session, repo, texts)
        return {
            (i.path, i.message)
            for i in resources._all_issues(session, decoded, extra)
            if i.severity == "error"
        }

    introduced = failures.file_issues(
        discover(after)[0],
        [Issue(path, message) for path, message in sorted(errors(after) - errors(files))],
    ) + _model_column_problems(session, principal, repo, files, after, item.code)
    if introduced:
        blockers.append(
            CodeApplyBlocker(
                kind="invalid",
                message=failures.summary(
                    "这次改动新引入了问题：" if len(introduced) == 1 else "这次改动新引入了",
                    [
                        f"模型 {i.resource_code}：{i.message}"
                        if i.resource_kind == "model"
                        else f"{i.path[0]}：{i.message}"
                        for i in introduced
                    ],
                ),
                paths=sorted(
                    {
                        f"模型 {i.resource_code}" if i.resource_kind == "model" else i.path[0]
                        for i in introduced
                    }
                ),
                issues=introduced[: failures.MAX_ISSUES],
            )
        )
    text_blockers, text_warnings = _text_checks(session, repo, files, after)
    blockers += text_blockers
    held = _row_policy_blocker(
        session,
        principal,
        repo,
        item,
        None if item.op == "delete" else _dataset_entries(session, repo, after, item.code),
    )
    if held is not None:
        blockers.append(held)
    using = len(_models_binding(files, item.code))
    body = {
        "base": main,
        "item": item.model_dump(mode="json"),
        "followers": [f.model_dump(mode="json") for f in followers],
        "blockers": [b.model_dump(mode="json") for b in blockers],
        "using": using,
    }
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode())
    return CodeApplyCheck(
        check_id=digest.hexdigest()[:32],
        base_commit=main,
        blockers=blockers,
        broken=[],
        using=using,
        follow=follow,
        warnings=text_warnings,
    )


_TEXT_BLOCK = {"min", "max"}
_TEXT_WARN = {"sum", "avg", "number"}
_CAST_HINT = (
    '先转成数值再用，例如 CAST({CUBE}."%s" AS DECIMAL(38, 2))（小数位数按需要改；'
    "别转成 DOUBLE，会丢位数而且不报错）。只判断是否为空时，也请先转成数值"
)


def _text_uses(
    session: Session, repo: CodeRepo, tree: dict[str, str]
) -> dict[tuple[str, str, str, str], tuple[bool, str]]:

    from contracts.dataset_collection import DatasetCollectionDraft, SqlSource
    from contracts.semantic_model import SemanticModelDraft
    from modules.codebase import instances

    if not any("wide_decimals" in text for text in tree.values()):
        return {}
    decoded = _decode_tree(session, repo, tree)[0]
    texts: dict[str, dict[str, set[str]]] = {}
    for item in decoded:
        definition = item.definition
        if not isinstance(definition, DatasetCollectionDraft):
            continue
        tables = {
            t.id: {c for c, choice in t.source.wide_decimals.items() if choice == "text"}
            for t in definition.tables
            if isinstance(t.source, SqlSource)
        }
        tables = {k: v for k, v in tables.items() if v}
        if tables:
            code = item.resource.code
            texts[code] = texts[
                instances.resolve(
                    session, "dataset", repo.tenant_id, PRODUCTION, repo.space_id, code
                )
            ] = tables
    out: dict[tuple[str, str, str, str], tuple[bool, str]] = {}
    if not texts:
        return out
    for item in decoded:
        model = item.definition
        if not isinstance(model, SemanticModelDraft):
            continue
        members = {
            (str(cube.get("name")), str(member.get("name"))): (kind, member)
            for cube in model.native.get("cubes") or []
            for kind in ("dimensions", "measures")
            for member in cube.get(kind) or []
        }

        for (cube, name), (kind, member) in members.items():
            typ = member.get("type")
            measure = kind == "measures"
            if not (measure and typ in _TEXT_BLOCK | _TEXT_WARN or not measure and typ == "number"):
                continue
            for owner, column, numeric, minmax, in_filter in sorted(
                _reach(members, cube, member, frozenset({(cube, name)}))
            ):
                binding = model.bindings.get(owner)

                if (
                    numeric
                    or binding is None
                    or binding.collection_id is None
                    or binding.table_id is None
                    or column
                    not in texts.get(binding.collection_id, {}).get(binding.table_id, set())
                ):
                    continue
                what = "度量" if measure else "维度"
                head = f"模型 {item.resource.code} 的{what} {name} 用到了按文本保存的列 {column}："
                hint = _CAST_HINT % column
                block = measure and not in_filter and (typ in _TEXT_BLOCK or minmax)
                if in_filter:
                    message = head + f"过滤条件里按文字比较。{hint}"
                elif not measure:
                    message = head + f"排序、比大小会按文字顺序（'10' 排在 '9' 前面）。{hint}"
                elif block:
                    message = (
                        head + "文字按字符比大小（'9.5' 比 '10.25' 大），"
                        f"{'MAX / MIN' if minmax else typ} 会算出错的数而且不报错。{hint}"
                    )
                else:
                    message = head + f"文本不能求和、算平均或参与数值计算，查询时会报错。{hint}"
                key = (item.resource.code, cube, name, column)
                if block or key not in out:
                    out[key] = (block, message)
    return out


def _sql_refs(cube: str, sql: str) -> list[tuple[str, Any, bool, bool]]:

    import re

    import sqlglot
    from sqlglot import exp

    from modules.semantic_models.checks import (
        _COLUMN_REF,
        _CONTEXT_VARS,
        _MEMBER_REF,
        _SELF,
        _column,
        _single_column,
    )

    single = _single_column(sql.strip())
    if single is not None:
        return [("column", single[0], False, False)]
    names: dict[str, tuple[str, Any]] = {}

    def hold(kind: str, target: Any) -> str:
        key = f"__sz_ref_{len(names)}"
        names[key] = (kind, target)
        return key

    def column(match: re.Match[str]) -> str:
        if match.group(1) not in _SELF | {cube}:
            return match.group(0)
        return hold("column", _column(match.group(2), match.group(3)))

    def member(match: re.Match[str]) -> str:
        head, tail = match.group(1), match.group(2)
        if head in _CONTEXT_VARS:
            return match.group(0)
        if tail is None:
            return hold("member", (cube, head))
        return hold("member", (cube if head in _SELF else head, tail))

    text = _MEMBER_REF.sub(member, _COLUMN_REF.sub(column, sql))
    seen: dict[str, list[tuple[bool, bool]]] = {}
    try:
        tree = sqlglot.parse_one("SELECT " + text, read="duckdb")
    except sqlglot.errors.SqlglotError:
        tree = None
    bare: list[tuple[str, Any, bool, bool]] = []
    for node in tree.find_all(exp.Column) if tree is not None else []:
        if node.name not in names and node.table:
            continue
        numeric, up = False, node.parent
        while up is not None and not isinstance(up, exp.AggFunc):
            if isinstance(up, exp.Cast):
                numeric = up.to.is_type(*exp.DataType.NUMERIC_TYPES)
            up = up.parent
        minmax = isinstance(up, (exp.Max, exp.Min))
        if node.name in names:
            seen.setdefault(node.name, []).append((numeric, minmax))
        else:
            bare.append(("column", node.name, numeric, minmax))
    return bare + [
        (kind, target, numeric, minmax)
        for key, (kind, target) in names.items()
        for numeric, minmax in seen.get(key) or [(False, False)]
    ]


def _reach(
    members: dict[tuple[str, str], tuple[str, dict[str, Any]]],
    cube: str,
    member: dict[str, Any],
    path: frozenset[tuple[str, str]],
    numeric: bool = False,
    minmax: bool = False,
    in_filter: bool = False,
) -> set[tuple[str, str, bool, bool, bool]]:

    texts = [(member.get("sql"), in_filter)] + [
        (f.get("sql"), True) for f in member.get("filters") or [] if isinstance(f, dict)
    ]
    found: set[tuple[str, str, bool, bool, bool]] = set()
    for sql, filtered in texts:
        if not isinstance(sql, str):
            continue
        for kind, target, cast_, inside in _sql_refs(cube, sql):
            flags = (numeric or cast_, minmax or inside, filtered)
            if kind == "column":
                found.add((cube, target, *flags))
            elif target in members and target not in path:
                found |= _reach(members, target[0], members[target][1], path | {target}, *flags)
    return found


def _text_checks(
    session: Session, repo: CodeRepo, files: dict[str, str], after: dict[str, str]
) -> tuple[list[CodeApplyBlocker], list[str]]:

    before = _text_uses(session, repo, files)
    new = [(k, v) for k, v in _text_uses(session, repo, after).items() if k not in before]
    blocks = [(key, message) for key, (block, message) in new if block]
    blockers = (
        [
            CodeApplyBlocker(
                kind="invalid",
                message=failures.summary(
                    "这次改动新引入了问题：" if len(blocks) == 1 else "这次改动新引入了",
                    [message for _key, message in blocks],
                ),
                paths=sorted({f"模型 {model}" for (model, *_rest), _m in blocks}),
                issues=[
                    CodeFailureIssue(
                        resource_kind="model",
                        resource_code=model,
                        path=["cubes", cube, "measures", member],
                        code="text_column",
                        message=message,
                    )
                    for (model, cube, member, _column), message in blocks
                ][: failures.MAX_ISSUES],
            )
        ]
        if blocks
        else []
    )
    return blockers, [message for _key, (block, message) in new if not block]


def _introduced(
    session: Session, repo: CodeRepo, files: dict[str, str], after: dict[str, str]
) -> list[Any]:

    from modules.codebase import resources

    def errors(texts: dict[str, str]) -> set[tuple[str, str]]:
        decoded, extra = _decode_tree(session, repo, texts)
        return {
            (i.path, i.message)
            for i in resources._all_issues(session, decoded, extra)
            if i.severity == "error"
        }

    return failures.file_issues(
        discover(after)[0],
        [Issue(path, message) for path, message in sorted(errors(after) - errors(files))],
    )


def _invalid(introduced: list[Any]) -> CodeApplyBlocker:
    return CodeApplyBlocker(
        kind="invalid",
        message=failures.summary(
            "这次改动新引入了问题：" if len(introduced) == 1 else "这次改动新引入了",
            [f"{i.path[0]}：{i.message}" for i in introduced],
        ),
        paths=sorted({i.path[0] for i in introduced}),
        issues=introduced[: failures.MAX_ISSUES],
    )


def _check_static(
    session: Session, principal: Principal, space: Any, repo: CodeRepo, item: CodeApplyItem
) -> CodeApplyCheck:

    main = service._ref(session, repo, service.MAIN).commit_sha
    files, after, _moves = _plan(session, principal, space, repo, [item])
    blockers: list[CodeApplyBlocker] = []
    users = _workflows_using(files, item.kind, item.code)
    flows = [item.code] if item.kind == "workflow" else users if item.kind == "script" else []
    if flows and not principal.is_admin:
        from modules.semantic_models.checks import listing

        blockers.append(
            CodeApplyBlocker(
                kind="needs_admin",
                message=f"上线要发布工作流，需要平台管理员。工作流：{listing(flows)}",
                paths=[item.code],
            )
        )
    introduced = _introduced(session, repo, files, after)
    if introduced:
        blockers.append(_invalid(introduced))

    unclean = _table_key_blocker(session, repo, item)
    if unclean is not None:
        blockers.append(unclean)
    if item.kind == "table":
        held = _row_policy_blocker(session, principal, repo, item, None)
        if held is not None:
            blockers.append(held)
    body = {
        "base": main,
        "item": item.model_dump(mode="json"),
        "blockers": [b.model_dump(mode="json") for b in blockers],
        "using": len(users),
    }
    digest = hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False).encode())
    return CodeApplyCheck(
        check_id=digest.hexdigest()[:32],
        base_commit=main,
        blockers=blockers,
        broken=[],
        using=len(users),
    )


def _row_policy_blocker(
    session: Session,
    principal: Principal,
    repo: CodeRepo,
    item: CodeApplyItem,
    entries: dict[str, Any] | None,
) -> CodeApplyBlocker | None:

    from db.models import TableAsset
    from db.tenancy import every_environment
    from modules.codebase import deploy, instances
    from modules.governance import row_policy

    kind = "dataset" if item.kind == "dataset" else "table"
    instance = instances.resolve(
        session, kind, repo.tenant_id, PRODUCTION, repo.space_id, item.code
    )

    gone: Mapping[str, set[str] | None]
    with every_environment(session):
        if kind == "dataset":
            gone = deploy.row_policy_gone(session, instance, entries)
        elif item.op == "delete":
            gone = {instance: None}
        else:
            live = session.get(TableAsset, instance)
            raw = (item.definition or {}).get("columns")
            wanted = (
                {str(c.get("column")) for c in raw if isinstance(c, dict)}
                if isinstance(raw, list)
                else None
            )
            lost = (
                {str(c.get("column")) for c in live.columns or []} - wanted
                if live is not None and wanted is not None
                else set()
            )
            gone = {instance: lost} if lost else {}
        message = row_policy.table_blockers(session, principal, gone, lock=False)
    if message is None:
        return None
    return CodeApplyBlocker(kind="row_policy", message=message, paths=[item.code])


def _table_key_blocker(
    session: Session, repo: CodeRepo, item: CodeApplyItem
) -> CodeApplyBlocker | None:

    if item.kind != "table" or item.op != "save" or item.definition is None:
        return None
    raw = item.definition.get("primary_key")
    wanted = [str(name) for name in raw] if isinstance(raw, list) else []
    if not wanted:
        return None
    from pathlib import Path

    from core.settings import get_settings
    from db.tenancy import every_environment
    from modules.codebase import instances
    from modules.data_platform import repository, sync

    instance = instances.resolve(
        session, "table", repo.tenant_id, PRODUCTION, repo.space_id, item.code
    )

    with every_environment(session):
        if not repository.dataset_exists(session, instance):
            return None
        live = repository.get_dataset(session, instance)
        message = sync.key_change_problem(session, live, wanted, Path(get_settings().data_root))
    if message is None:
        return None
    return CodeApplyBlocker(
        kind="invalid",
        message="现有数据不满足新主键",
        paths=[item.code],
        issues=[
            CodeFailureIssue(
                resource_kind="table",
                resource_code=item.code,
                resource_name=live.name,
                path=["primary_key"],
                message=message,
            )
        ],
    )


def _workflows_using(files: dict[str, str], kind: str, code: str) -> list[str]:

    if kind not in ("script", "table"):
        return []
    out: list[str] = []
    for resource in discover(files)[0]:
        if resource.kind != "workflow":
            continue
        name = MANIFEST_OF["workflow"]

        manifest = load_yaml(files_of(resource, files).get(name, ""), resource.file(name), [])
        for node in manifest.get("nodes") or []:
            config = (node or {}).get("config") or {}
            if (kind == "script" and config.get("script") == code) or (
                kind == "table" and config.get("dataset_id") == code
            ):
                out.append(resource.code)
                break
    return sorted(out)


def check(
    session: Session, principal: Principal, space_id: str, body: CodeApplyCheckRequest
) -> CodeApplyCheck:

    space, repo, level = service._peek(session, principal, space_id)
    if repo is None:
        space, repo, level = service._access(session, principal, space_id, "edit")
    if service._rank(level) < service._rank("edit"):
        raise service.code_forbidden(level, "edit")
    blocked = service.apply_blocked_reason(session, repo)
    if blocked and not service.review_required(session, repo):
        raise ConflictError(blocked, code=ErrorCode.APPLY_NOT_AVAILABLE)
    item = body.items[0]
    if item.kind not in ASYNC_KINDS:
        raise InvalidRequestError("只有模型、数据集、工作流、表资产和脚本的应用要先检查")
    _require_access(session, principal, space, body.items, body.with_reports)
    return _check(
        session,
        principal,
        space,
        repo,
        item,
        body.followers,
        body.with_reports,
        body.with_datasets,
    )


REVIEW_ALLOWED = {"needs_admin", "recreated"}
_TRAILERS = "_trailers"


def request_review(
    session: Session,
    principal: Principal,
    space_id: str,
    body: CodeApplyRequest,
    *,
    trailers: Sequence[str] = (),
) -> CodeApplyRecord:

    space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    found = _existing(session, repo, principal.actor_id, body.idempotency_key)
    if found is not None:
        return _record_out(session, found)
    blocked = service.apply_blocked_reason(session, repo)
    review = service.review_required(session, repo)
    if blocked and not review:
        raise ConflictError(blocked, code=ErrorCode.APPLY_NOT_AVAILABLE)
    keys = [(i.kind, i.code) for i in body.items]
    if len(set(keys)) != len(keys):
        raise InvalidRequestError("同一份报表在一次应用里只能出现一次")
    if len(body.model_dump_json().encode()) > MAX_BODY_BYTES:
        raise InvalidRequestError("一次应用的内容太大（上限 2 MB），请分几次应用")
    _require_access(session, principal, space, body.items, body.with_reports)
    needs_admin = False
    if any(i.kind in ASYNC_KINDS for i in body.items):
        if len(body.items) != 1:
            raise InvalidRequestError(
                "一次只能应用一个模型、数据集、工作流、表资产或脚本，和报表要分开应用"
            )
        result = _check(
            session,
            principal,
            space,
            repo,
            body.items[0],
            body.followers,
            body.with_reports,
            body.with_datasets,
        )
        if body.check_id != result.check_id:
            raise ConflictError(
                "确认之后内容或影响范围变了，请看一下新的检查结果再提交",
                code=ErrorCode.CHECK_STALE,
                params={"check": result.model_dump(mode="json")},
            )
        blocking = [
            b
            for b in result.blockers
            if b.kind not in REVIEW_ALLOWED
            or (b.kind == "recreated" and not body.confirm_recreated)
        ]
        if blocking:
            raise ConflictError(
                blocking[0].message,
                code=ErrorCode.APPLY_BLOCKED,
                params={"check": result.model_dump(mode="json")},
            )
        needs_admin = any(b.kind == "needs_admin" for b in result.blockers)

    plan = _plan(session, principal, space, repo, body.items)
    if not review and not needs_admin:
        raise ConflictError("这个空间能直接应用，不用提交审批", code=ErrorCode.APPLY_BLOCKED)
    row = CodeApply(
        id=str(uuid.uuid4()),
        tenant_id=repo.tenant_id,
        repo_id=repo.id,
        created_by=principal.actor_id,
        idempotency_key=body.idempotency_key,
        base_commit=service._ref(session, repo, service.MAIN).commit_sha,
        resources=with_names(
            plan, [{"kind": i.kind, "code": i.code, "op": i.op} for i in body.items]
        ),
        note=body.note,
        state="pending_review",
        request=body.model_dump(mode="json") | ({_TRAILERS: list(trailers)} if trailers else {}),
    )
    session.add(row)
    session.flush()
    record(
        session,
        actor=principal,
        action="code.apply.request",
        resource=row.id,
        detail={"resources": row.resources, "needs_admin": needs_admin},
    )
    return _record_out(session, row)


def _pending(session: Session, repo: CodeRepo, apply_id: str) -> CodeApply:
    row = session.scalar(
        select(CodeApply)
        .where(CodeApply.id == apply_id, CodeApply.repo_id == repo.id)
        .with_for_update()
    )
    if row is None or row.request is None:
        raise NotFoundError("没有这条提交审批")
    return row


def approve_request(
    session: Session, principal: Principal, space_id: str, apply_id: str, body: CodeApplyDecision
) -> CodeApplyRecord:

    space, repo, level = service._access(session, principal, space_id, "review", write=True)
    row = _pending(session, repo, apply_id)

    if not _sees_all(session, principal, space, row):
        raise ForbiddenError(visibility.REVIEW_BLOCKED)
    if row.state == "approved" and row.result_id:
        found = session.get(CodeApply, row.result_id)
        if found is not None:
            return _record_out(session, found)
    if row.state != "pending_review":
        raise ConflictError("这条申请已经处理过了：已批准、已退回或已撤回")
    if row.created_by == principal.actor_id and not repo.allow_self_approval:
        raise ForbiddenError("这个空间不允许批准自己的申请，请别的审批人来批")
    if "copy" in (row.request or {}):
        return _approve_copy(session, principal, space_id, row, body)
    stored = dict(row.request or {})
    trailers = [str(t) for t in stored.pop(_TRAILERS, None) or []]
    request = CodeApplyRequest.model_validate(
        {**stored, "idempotency_key": f"approve:{row.id}", "check_id": body.check_id}
    )
    message = service._with_trailers(
        f"{request.note or _title(request.items)}（申请：{row.created_by}）", []
    )
    if trailers:
        message += "\n\n" + "\n".join(trailers)

    from modules.codebase.codecs import report_id

    fresh = [
        rid
        for item in request.items
        if item.kind in REPORT_KINDS and item.op == "save"
        for rid in [report_id(space.id, item.kind, item.code)]
        if session.get(LibraryEntry, rid) is None
    ]
    savepoint = session.begin_nested()
    try:
        result = _apply_body(session, principal, space, repo, request, message=message)
    except ConflictError as error:
        savepoint.rollback()
        if error.code != ErrorCode.EDIT_CONFLICT:
            raise

        row.state, row.error = (
            "returned",
            f"审批期间别人改了它，请重新打开后再提交：{error.message}",
        )
        row.approved_by, row.finished_at = principal.actor_id, datetime.now(timezone.utc)
        notices.apply_decided(session, row)
        session.flush()
        return _record_out(session, row)
    savepoint.commit()
    applied = session.get(CodeApply, result.id)
    assert applied is not None
    applied.created_by, applied.approved_by = row.created_by, principal.actor_id
    for rid in fresh:
        entry = session.get(LibraryEntry, rid)
        if entry is not None:
            entry.created_by = row.created_by
    row.state, row.result_id = "approved", applied.id
    row.approved_by, row.finished_at = principal.actor_id, datetime.now(timezone.utc)
    notices.apply_decided(session, row)
    notices.apply_failed(session, applied.id)
    record(
        session,
        actor=principal,
        action="code.apply.approve",
        resource=row.id,
        detail={"result": applied.id, "requester": row.created_by, "comment": body.comment},
    )
    session.flush()
    return _record_out(session, applied)


def _approve_copy(
    session: Session, principal: Principal, space_id: str, row: CodeApply, body: CodeApplyDecision
) -> CodeApplyRecord:

    from contracts.code import CodeCopyRequest
    from modules.codebase import copying

    request = CodeCopyRequest.model_validate(
        {**(row.request or {})["copy"], "idempotency_key": f"approve:{row.id}"}
    )
    request.check_id = copying.check(session, principal, space_id, request, approved=True).check_id
    applied_out = copying.copy(session, principal, space_id, request, approved=True)
    applied = session.get(CodeApply, applied_out.id)
    assert applied is not None
    applied.created_by, applied.approved_by = row.created_by, principal.actor_id
    row.state, row.result_id = "approved", applied.id
    row.approved_by, row.finished_at = principal.actor_id, datetime.now(timezone.utc)
    notices.apply_decided(session, row)
    notices.apply_failed(session, applied.id)
    record(
        session,
        actor=principal,
        action="code.apply.approve",
        resource=row.id,
        detail={"result": applied.id, "requester": row.created_by, "comment": body.comment},
    )
    session.flush()
    return _record_out(session, applied)


def return_request(
    session: Session, principal: Principal, space_id: str, apply_id: str, body: CodeApplyDecision
) -> CodeApplyRecord:

    space, repo, _level = service._access(session, principal, space_id, "review", write=True)
    row = _pending(session, repo, apply_id)

    if not _sees_all(session, principal, space, row):
        raise ForbiddenError(visibility.REVIEW_BLOCKED)
    if row.state != "pending_review":
        raise ConflictError("这条申请已经处理过了：已批准、已退回或已撤回")
    row.state, row.error = "returned", body.comment.strip() or "审批人退回了这次申请"
    row.approved_by, row.finished_at = principal.actor_id, datetime.now(timezone.utc)
    notices.apply_decided(session, row)
    record(session, actor=principal, action="code.apply.return", resource=row.id,
           detail={"comment": body.comment})  # fmt: skip
    session.flush()
    return _record_out(session, row)


def withdraw_request(
    session: Session, principal: Principal, space_id: str, apply_id: str
) -> CodeApplyRecord:
    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    row = _pending(session, repo, apply_id)
    if row.created_by != principal.actor_id:
        raise ForbiddenError("只有申请人能撤回")
    if row.state != "pending_review":
        raise ConflictError("这条申请已经处理过了：已批准、已退回或已撤回")
    row.state, row.finished_at = "withdrawn", datetime.now(timezone.utc)
    session.flush()
    return _record_out(session, row)


def list_reviews(session: Session, principal: Principal, space_id: str) -> list[CodeApplyRecord]:

    space, repo, level = service._peek(session, principal, space_id)
    if repo is None:
        return []
    mine = CodeApply.created_by == principal.actor_id
    recent = datetime.now(timezone.utc) - timedelta(days=14)
    pending = CodeApply.state == "pending_review"
    if service._rank(level) < service._rank("review"):
        pending = pending & mine
    query = select(CodeApply).where(
        CodeApply.repo_id == repo.id,
        pending | ((CodeApply.state == "returned") & mine & (CodeApply.finished_at > recent)),
    )
    return [
        _record_out(session, r)
        for r in session.scalars(query.order_by(CodeApply.created_at))
        if r.created_by == principal.actor_id or _sees_all(session, principal, space, r)
    ]


def _sees_all(session: Session, principal: Principal, space: object, row: CodeApply) -> bool:
    return all(
        visibility.can_see(session, principal, space, str(r.get("kind")), str(r.get("code")))
        for r in row.resources or []
        if isinstance(r, dict)
    )
