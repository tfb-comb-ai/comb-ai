from __future__ import annotations

import hashlib
import json
import re
import uuid
from collections.abc import Iterable
from datetime import datetime, timezone

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from contracts.authorization import capability_label, missing_capability
from contracts.code import (
    CODE_CAPABILITIES,
    CODE_LEVELS,
    CodeChangeCreate,
    CodeChangeDetail,
    CodeChangeSummary,
    CodeChangeUpdate,
    CodeCommitDetail,
    CodeCommitInfo,
    CodeCommitRequest,
    CodeDiffFile,
    CodeFile,
    CodeFileChange,
    CodeFileSave,
    CodeIssue,
    CodeLevel,
    CodeMergeability,
    CodeProtection,
    CodeQuotaUsage,
    CodeRepoSummary,
    CodeReview,
    CodeReviewCreate,
    CodeSearch,
    CodeSearchMatch,
    CodeTree,
    CodeTreeEntry,
)
from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from db.authorization_models import SpaceGroupMember
from db.code_models import (
    CodeChange,
    CodeChangeFile,
    CodeEnvironment,
    CodeRef,
    CodeRemote,
    CodeRepo,
    CodeReviewRecord,
)
from db.models import AuditLog
from db.space_models import Space
from modules.codebase import codeowners, keys, quota, secret_scan, storage, visibility
from modules.codebase.merging import Merger
from modules.codebase.paths import normalize_content, normalize_path
from modules.governance import report_library, spaces
from modules.governance.audit import record
from modules.governance.tokens import Principal
from modules.repository import engine
from modules.repository.store import ObjectStore

MAIN = "refs/heads/main"
FORMAT_FILE = "shuzi.yaml"
CODEOWNERS_FILE = "CODEOWNERS"
EDITABLE = ("open", "review")
HISTORY_LIMIT = 200
_SECRET_NAMES = {
    "private_key": "私钥",
    "access_key": "云访问密钥",
    "platform_token": "平台访问令牌",
    "embed_token": "平台嵌入分享令牌",
    "openai_key": "大模型服务商 API 密钥（sk-…）",
    "github_token": "GitHub 令牌",
    "bearer_token": "Authorization 头里的令牌",
    "jwt": "JWT 令牌",
    "credential_url": "带密码的连接串",
    "assigned_secret": "密码或密钥字面量",
}


_SHA = re.compile(r"^[0-9a-f]{40}$")


def _sha(value: str) -> str:
    if not _SHA.match(value):
        raise NotFoundError("提交不存在")
    return value


def _rank(level: CodeLevel) -> int:
    return CODE_LEVELS.index(level)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def level_of(session: Session, principal: Principal, space: Space) -> CodeLevel:
    actions = set(spaces.permissions(session, principal, space))
    best: CodeLevel = "none"
    for capability, level in CODE_CAPABILITIES.items():
        if capability in actions and _rank(level) > _rank(best):
            best = level
    return best


def _store(repo: CodeRepo) -> ObjectStore:

    return storage.open_for(repo, keys.keyring(repo.tenant_id))


def _author(principal: Principal) -> str:
    def clean(text: str) -> str:
        return "".join(ch for ch in text if ch not in "<>\n\r") or "unknown"

    return f"{clean(principal.display_name or principal.actor_id)} <{clean(principal.actor_id)}>"


def _ensure_repo(session: Session, principal: Principal, space: Space) -> CodeRepo:
    repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space.id))
    if repo is not None:
        return repo
    repo = CodeRepo(
        id=str(uuid.uuid4()),
        tenant_id=space.tenant_id,
        space_id=space.id,
        default_branch="main",
        required_approvals=0,
        require_code_owner_review=False,
        allow_self_approval=True,
        created_by=principal.actor_id,
    )
    store = _store(repo)
    blob = engine.put_blob(store, b"format: 1\n")
    tree = engine.write_tree(store, {FORMAT_FILE: blob})
    head = engine.create_commit(
        store, tree=tree, parents=[], author=_author(principal), message="初始化代码仓库"
    )
    try:
        with session.begin_nested():
            session.add(repo)
            session.flush()
            session.add(
                CodeRef(
                    repo_id=repo.id,
                    name=MAIN,
                    tenant_id=space.tenant_id,
                    commit_sha=head,
                    updated_by=principal.actor_id,
                )
            )
            session.flush()
    except IntegrityError:
        existing = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space.id))
        if existing is None:
            raise
        return existing
    record(
        session,
        actor=principal,
        action="code.repo.create",
        resource=repo.id,
        detail={"space_id": space.id, "head": head},
    )
    return repo


def code_forbidden(level: CodeLevel, need: CodeLevel) -> ForbiddenError:

    have = (
        f"你现在是「{capability_label(f'code.{level}')}」"
        if level != "none"
        else "你现在没有任何代码仓库权限"
    )
    return ForbiddenError(f"{missing_capability(f'code.{need}')}。{have}")


def _access(
    session: Session, principal: Principal, space_id: str, need: CodeLevel, *, write: bool = False
) -> tuple[Space, CodeRepo, CodeLevel]:
    space = spaces.require_space(session, principal, space_id, write=write)
    level = level_of(session, principal, space)
    if _rank(level) < _rank(need):
        raise code_forbidden(level, need)
    return space, _ensure_repo(session, principal, space), level


def _peek(
    session: Session, principal: Principal, space_id: str
) -> tuple[Space, CodeRepo | None, CodeLevel]:

    space = spaces.require_space(session, principal, space_id)
    repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space.id))
    return space, repo, level_of(session, principal, space)


def _hidden(
    session: Session, principal: Principal, space: Space, *trees: Iterable[str]
) -> visibility.Hidden:

    paths: set[str] = set()
    for tree in trees:
        paths.update(tree)
    return visibility.hidden(session, principal, space, paths)


def _require_sees_all(
    session: Session,
    principal: Principal,
    space: Space,
    repo: CodeRepo,
    change: CodeChange,
    head: str,
) -> None:

    store = _store(repo)
    base = _base_files(store, head, _ref(session, repo, MAIN).commit_sha)
    now = _overlay(engine.files_at(store, head), _work(session, change))
    if visibility.touches_hidden(session, principal, space, base, now):
        raise ForbiddenError(visibility.REVIEW_BLOCKED)


def _protection(repo: CodeRepo) -> CodeProtection:
    return CodeProtection(
        required_approvals=repo.required_approvals,
        require_code_owner_review=repo.require_code_owner_review,
        allow_self_approval=repo.allow_self_approval,
        always_confirm_reports=repo.always_confirm_reports,
    )


def _protected(repo: CodeRepo) -> bool:
    return repo.required_approvals > 0 or repo.require_code_owner_review


def usage(session: Session, principal: Principal, space_id: str) -> CodeQuotaUsage:
    _space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    main = _ref(session, repo, MAIN).commit_sha
    return quota.usage(session, repo, store, engine.files_at(store, main))


def apply_blocked_reason(session: Session, repo: CodeRepo) -> str | None:

    if _protected(repo):
        return "这个空间要求发布前有人批准，报表照旧走草稿与发布"
    env = session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == "production"
        )
    )
    if env is not None and not env.auto_deploy:
        return "生产环境没有跟随最新版本自动上线，报表照旧走草稿与发布"
    if env is not None and env.approvers:
        return "生产环境上线前要部署审批人批准，报表照旧走草稿与发布"
    if session.scalar(
        select(CodeRemote.repo_id).where(
            CodeRemote.repo_id == repo.id, CodeRemote.mode == "upstream", CodeRemote.enabled
        )
    ):
        return "这个空间以外部 Git 仓库为主，改动在外部仓库里做"
    return None


def review_required(session: Session, repo: CodeRepo) -> bool:

    env = session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == "production"
        )
    )
    if env is not None and not env.auto_deploy:
        return False
    if session.scalar(
        select(CodeRemote.repo_id).where(
            CodeRemote.repo_id == repo.id, CodeRemote.mode == "upstream", CodeRemote.enabled
        )
    ):
        return False
    return _protected(repo) or bool(env is not None and env.approvers)


def summary(session: Session, principal: Principal, space_id: str) -> CodeRepoSummary:
    space, repo, level = _access(session, principal, space_id, "view")
    blocked = apply_blocked_reason(session, repo)
    return CodeRepoSummary(
        id=repo.id,
        space_id=space.id,
        default_branch=repo.default_branch,
        head=_ref(session, repo, MAIN).commit_sha,
        level=level,
        protection=_protection(repo),
        protected=_protected(repo),
        apply_ready=blocked is None,
        apply_blocked_reason=blocked,
        model_apply_ready=blocked is None,
        review_required=blocked is not None and review_required(session, repo),
    )


def update_settings(
    session: Session, principal: Principal, space_id: str, body: CodeProtection
) -> CodeRepoSummary:
    _space, repo, _level = _access(session, principal, space_id, "admin", write=True)
    before = _protection(repo).model_dump()
    repo.required_approvals = body.required_approvals
    repo.require_code_owner_review = body.require_code_owner_review
    repo.allow_self_approval = body.allow_self_approval
    repo.always_confirm_reports = body.always_confirm_reports
    repo.updated_at = _now()
    record(
        session,
        actor=principal,
        action="code.settings.update",
        resource=repo.id,
        detail={"before": before, "after": body.model_dump()},
    )
    session.flush()
    return summary(session, principal, space_id)


def _ref(session: Session, repo: CodeRepo, name: str) -> CodeRef:
    ref = session.scalar(
        select(CodeRef)
        .where(CodeRef.repo_id == repo.id, CodeRef.name == name)
        .execution_options(populate_existing=True)
    )
    if ref is None:
        raise NotFoundError("分支不存在")
    return ref


def _move_ref(
    session: Session, repo: CodeRepo, ref: CodeRef, new: str, principal: Principal
) -> None:
    moved = session.execute(
        update(CodeRef)
        .where(
            CodeRef.repo_id == repo.id, CodeRef.name == ref.name, CodeRef.revision == ref.revision
        )
        .values(
            commit_sha=new,
            revision=ref.revision + 1,
            updated_by=principal.actor_id,
            updated_at=_now(),
        )
        .execution_options(synchronize_session=False)
    )
    if moved.rowcount != 1:  # type: ignore[attr-defined]
        raise ConflictError("分支已被其他人更新，请刷新后重试")

    record(
        session,
        actor=principal,
        action="code.ref.move",
        resource=repo.id,
        detail={"ref": ref.name, "before": ref.commit_sha, "after": new},
    )


def _change(session: Session, repo: CodeRepo, change_id: str, *, lock: bool = False) -> CodeChange:
    query = select(CodeChange).where(CodeChange.id == change_id, CodeChange.repo_id == repo.id)
    if lock:
        query = query.with_for_update()
    change = session.scalar(query.execution_options(populate_existing=True))
    if change is None:
        raise NotFoundError("变更不存在")
    return change


def _editable(change: CodeChange) -> None:
    if change.status not in EDITABLE:
        raise ConflictError("变更已合并或已关闭，不能再修改")


def _work(session: Session, change: CodeChange) -> dict[str, str | None]:
    return {
        row.path: row.blob
        for row in session.scalars(
            select(CodeChangeFile)
            .where(CodeChangeFile.change_id == change.id)
            .execution_options(populate_existing=True)
        )
    }


def _overlay(files: engine.Files, work: dict[str, str | None]) -> engine.Files:
    merged = dict(files)
    for path, blob in work.items():
        if blob is None:
            merged.pop(path, None)
        else:
            merged[path] = blob
    return merged


def _base_files(store: ObjectStore, head: str, main: str) -> engine.Files:

    bases = engine.merge_bases(store, head, main)
    return engine.files_at(store, bases[0]) if bases else {}


def _contributed(change: CodeChange, principal: Principal) -> None:
    if principal.actor_id not in change.contributors:
        change.contributors = [*change.contributors, principal.actor_id]


def _pending(session: Session, change_id: str) -> int:
    return int(
        session.scalar(
            select(func.count())
            .select_from(CodeChangeFile)
            .where(CodeChangeFile.change_id == change_id)
        )
        or 0
    )


def _summary(session: Session, repo: CodeRepo, change: CodeChange) -> CodeChangeSummary:
    return CodeChangeSummary(
        id=change.id,
        title=change.title,
        status=change.status,
        created_by=change.created_by,
        created_at=change.created_at,
        updated_at=change.updated_at,
        head=_ref(session, repo, change.branch).commit_sha,
        pending_files=_pending(session, change.id),
        conflicts=list(change.conflicts),
        updating=change.merge_parent is not None,
        external_url=change.external_url,
        origin=change.origin,
    )


def list_changes(
    session: Session, principal: Principal, space_id: str, status: str | None
) -> list[CodeChangeSummary]:
    _space, repo, _level = _access(session, principal, space_id, "view")
    query = select(CodeChange).where(CodeChange.repo_id == repo.id)
    if status:
        query = query.where(CodeChange.status == status)
    rows = session.scalars(query.order_by(CodeChange.updated_at.desc()).limit(200))
    return [_summary(session, repo, row) for row in rows]


def create_change(
    session: Session, principal: Principal, space_id: str, body: CodeChangeCreate
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _new_change(session, principal, space, repo, body.title, body.description)
    return _detail(session, space, repo, change, level)


def _new_change(
    session: Session,
    principal: Principal,
    space: Space,
    repo: CodeRepo,
    title: str,
    description: str = "",
    *,
    origin: str = "manual",
) -> CodeChange:

    quota.check_open_changes(session, repo)
    change_id = str(uuid.uuid4())
    change = CodeChange(
        id=change_id,
        tenant_id=space.tenant_id,
        repo_id=repo.id,
        title=title,
        description=description,
        status="open",
        branch=f"refs/heads/changes/{change_id}",
        conflicts=[],
        contributors=[],
        created_by=principal.actor_id,
        origin=origin,
    )
    session.add(change)
    session.add(
        CodeRef(
            repo_id=repo.id,
            name=change.branch,
            tenant_id=space.tenant_id,
            commit_sha=_ref(session, repo, MAIN).commit_sha,
            updated_by=principal.actor_id,
        )
    )
    session.flush()
    record(
        session,
        actor=principal,
        action="code.change.create",
        resource=change.id,
        detail={"title": title, "origin": origin},
    )
    return change


def update_change(
    session: Session, principal: Principal, space_id: str, change_id: str, body: CodeChangeUpdate
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    if body.title is not None:
        change.title = body.title
    if body.description is not None:
        change.description = body.description
    change.updated_at = _now()
    session.flush()
    return _detail(session, space, repo, change, level)


def get_change(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "view")
    change = _change(session, repo, change_id)
    detail = _detail(session, space, repo, change, level)
    store = _store(repo)
    hidden = _hidden(
        session,
        principal,
        space,
        engine.files_at(store, _ref(session, repo, change.branch).commit_sha),
        engine.files_at(store, _ref(session, repo, MAIN).commit_sha),
        _work(session, change),
    )
    if hidden:
        detail.changes = [c for c in detail.changes if not hidden.path(c.path)]
    return detail


def _current(
    session: Session, repo: CodeRepo, store: ObjectStore, change_id: str | None
) -> tuple[engine.Files, dict[str, str | None], CodeChange | None]:
    if change_id is None:
        return engine.files_at(store, _ref(session, repo, MAIN).commit_sha), {}, None
    change = _change(session, repo, change_id)
    head = _ref(session, repo, change.branch).commit_sha
    return engine.files_at(store, head), _work(session, change), change


def tree(session: Session, principal: Principal, space_id: str, change_id: str | None) -> CodeTree:
    space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    files, work, change = _current(session, repo, store, change_id)
    current = _overlay(files, work)
    if change is None:
        head = _ref(session, repo, MAIN).commit_sha
        hidden = _hidden(session, principal, space, current)
        return CodeTree(
            commit=head,
            files=[
                CodeTreeEntry(path=p, blob=b)
                for p, b in sorted(current.items())
                if not hidden.path(p)
            ],
        )
    head = _ref(session, repo, change.branch).commit_sha
    base = _base_files(store, head, _ref(session, repo, MAIN).commit_sha)
    hidden = _hidden(session, principal, space, current, base)
    status = dict(engine.diff(base, current))
    entries = [
        CodeTreeEntry(path=p, blob=current.get(p), status=status.get(p), uncommitted=p in work)
        for p in sorted(current.keys() | {p for p, s in status.items() if s == "deleted"})
        if not hidden.path(p)
    ]
    return CodeTree(commit=head, files=entries)


def read_file(
    session: Session,
    principal: Principal,
    space_id: str,
    path: str,
    *,
    change_id: str | None = None,
    commit: str | None = None,
) -> CodeFile:
    space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    path = normalize_path(path)
    work: dict[str, str | None] = {}
    if commit is not None:
        try:
            files = engine.files_at(store, _sha(commit))
        except KeyError:
            raise NotFoundError("提交不存在") from None
    else:
        files, work, _change_row = _current(session, repo, store, change_id)
    current = _overlay(files, work)
    blob = current.get(path)

    if blob is None or _hidden(session, principal, space, current).path(path):
        raise NotFoundError("文件不存在")
    return CodeFile(
        path=path,
        blob=blob,
        content=engine.get_blob(store, blob).decode(),
        uncommitted=path in work,
    )


def require_visible_path(
    session: Session, principal: Principal, space_id: str, change_id: str, path: str
) -> None:

    space, repo, _level = _access(session, principal, space_id, "edit")
    files, work, _change = _current(session, repo, _store(repo), change_id)
    if _hidden(session, principal, space, _overlay(files, work)).path(normalize_path(path)):
        raise NotFoundError("文件不存在")


def _check_secrets(text: str) -> None:
    hits = secret_scan.scan(text)
    if hits:
        where = "、".join(f"第 {h.line} 行（{_SECRET_NAMES[h.kind]}）" for h in hits[:5])
        raise InvalidRequestError(
            f"内容里疑似包含密钥，已拒绝保存：{where}。请改用凭据引用，不要把密钥写进代码"
        )


def _upsert_work(
    session: Session, change: CodeChange, path: str, blob: str | None, principal: Principal
) -> None:
    row = session.get(CodeChangeFile, (change.id, path))
    if row is None:
        session.add(
            CodeChangeFile(
                change_id=change.id,
                path=path,
                tenant_id=change.tenant_id,
                blob=blob,
                updated_by=principal.actor_id,
            )
        )
    else:
        row.blob = blob
        row.updated_by = principal.actor_id
        row.updated_at = _now()


def _drop_work(session: Session, change: CodeChange, path: str) -> None:
    session.execute(
        delete(CodeChangeFile).where(
            CodeChangeFile.change_id == change.id, CodeChangeFile.path == path
        )
    )


def _resolved(change: CodeChange, path: str) -> None:
    if path in change.conflicts:
        change.conflicts = [p for p in change.conflicts if p != path]


def _is_graphic_path(path: str, files: dict[str, str]) -> bool:

    if path == "graphic.yaml" or path.endswith("/graphic.yaml"):
        return True
    parent = path.rpartition("/")[0]
    while True:
        manifest = f"{parent}/graphic.yaml" if parent else "graphic.yaml"
        if manifest in files:
            return True
        if not parent:
            return False
        parent = parent.rpartition("/")[0]


def save_file(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    body: CodeFileSave,
    *,
    allow_graphic: bool = False,
) -> CodeFile:

    _space, repo, _level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    path = normalize_path(body.path)
    data = normalize_content(body.content)
    _check_secrets(data.decode())
    store = _store(repo)
    committed = engine.files_at(store, _ref(session, repo, change.branch).commit_sha)
    work = _work(session, change)
    current = work[path] if path in work else committed.get(path)
    if body.expected_blob != current:
        raise ConflictError("文件已被其他人修改，请重新读取后再保存", code=ErrorCode.EDIT_CONFLICT)
    files = _overlay(committed, work)
    if not allow_graphic and _is_graphic_path(path, files):
        raise InvalidRequestError(report_library.GRAPHIC_RETIRED)
    if any(p.startswith(path + "/") or path.startswith(p + "/") for p in files if p != path):
        raise InvalidRequestError("路径和已有的文件或目录重名")
    blob = engine.put_blob(store, data)
    quota.check_growth(session, repo, store, files, {**files, path: blob})
    if blob == committed.get(path):
        _drop_work(session, change, path)
    else:
        _upsert_work(session, change, path, blob, principal)
    _resolved(change, path)
    _contributed(change, principal)
    change.updated_at = _now()
    session.flush()
    return CodeFile(
        path=path, blob=blob, content=data.decode(), uncommitted=blob != committed.get(path)
    )


def delete_file(
    session: Session,
    principal: Principal,
    space_id: str,
    change_id: str,
    path: str,
    expected_blob: str | None,
) -> None:
    _space, repo, _level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    path = normalize_path(path)
    store = _store(repo)
    committed = engine.files_at(store, _ref(session, repo, change.branch).commit_sha)
    work = _work(session, change)
    current = work[path] if path in work else committed.get(path)
    if current is None:
        if path in change.conflicts:
            _resolved(change, path)
            session.flush()
            return
        raise NotFoundError("文件不存在")
    if expected_blob != current:
        raise ConflictError("文件已被其他人修改，请重新读取后再删除", code=ErrorCode.EDIT_CONFLICT)
    if path in committed:
        _upsert_work(session, change, path, None, principal)
    else:
        _drop_work(session, change, path)
    _resolved(change, path)
    _contributed(change, principal)
    change.updated_at = _now()
    session.flush()


def _with_trailers(message: str, conversations: list[str]) -> str:

    if not conversations:
        return message
    return message + "\n\n" + "\n".join(f"AI-Assisted: {c}" for c in conversations)


def _assistant_sessions(session: Session, change_id: str) -> list[str]:

    last = (
        session.scalar(
            select(func.max(AuditLog.id)).where(
                AuditLog.action == "code.commit", AuditLog.resource == change_id
            )
        )
        or 0
    )
    details = session.scalars(
        select(AuditLog.detail)
        .where(
            AuditLog.action == "code.resource.assistant_write",
            AuditLog.resource == change_id,
            AuditLog.id > last,
        )
        .order_by(AuditLog.id)
    )
    found: list[str] = []
    for detail in details:
        conversation = (detail or {}).get("session")
        if conversation and conversation not in found:
            found.append(conversation)
    return found


def _commit_work(
    session: Session,
    repo: CodeRepo,
    change: CodeChange,
    store: ObjectStore,
    principal: Principal,
    message: str,
) -> str | None:
    work = _work(session, change)
    if not work and change.merge_parent is None:
        return None
    if change.conflicts:
        raise ConflictError("还有未解决的冲突：" + "、".join(change.conflicts[:10]))
    ref = _ref(session, repo, change.branch)
    head = engine.read_commit(store, ref.commit_sha)
    tree = engine.write_tree(store, _overlay(engine.read_tree(store, head.tree), work))
    parents = [ref.commit_sha, *([change.merge_parent] if change.merge_parent else [])]
    if tree == head.tree and change.merge_parent is None:
        session.execute(delete(CodeChangeFile).where(CodeChangeFile.change_id == change.id))
        return None
    sha = engine.create_commit(
        store,
        tree=tree,
        parents=parents,
        author=_author(principal),
        message=_with_trailers(
            message or ("从主线更新" if change.merge_parent else f"更新 {len(work)} 个文件"),
            _assistant_sessions(session, change.id),
        ),
    )
    _move_ref(session, repo, ref, sha, principal)
    session.execute(delete(CodeChangeFile).where(CodeChangeFile.change_id == change.id))
    change.merge_parent = None
    _contributed(change, principal)
    change.updated_at = _now()
    record(
        session,
        actor=principal,
        action="code.commit",
        resource=change.id,
        detail={"before": ref.commit_sha, "after": sha},
    )
    return sha


def commit(
    session: Session, principal: Principal, space_id: str, change_id: str, body: CodeCommitRequest
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    if _commit_work(session, repo, change, _store(repo), principal, body.message) is None:
        raise InvalidRequestError("工作区没有需要提交的修改")
    session.flush()
    return _detail(session, space, repo, change, level)


def submit(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    store = _store(repo)
    _commit_work(session, repo, change, store, principal, "")
    head = _ref(session, repo, change.branch).commit_sha
    main = _ref(session, repo, MAIN).commit_sha
    if not engine.diff(_base_files(store, head, main), engine.files_at(store, head)):
        raise InvalidRequestError("变更里还没有任何改动")
    change.status = "review"
    change.updated_at = _now()
    record(
        session,
        actor=principal,
        action="code.change.submit",
        resource=change.id,
        detail={"head": head},
    )
    session.flush()
    return _detail(session, space, repo, change, level)


def update_from_main(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    if change.merge_parent is not None:
        raise ConflictError("上一次从主线更新还没完成：先解决冲突并提交，或放弃这次更新")
    store = _store(repo)
    _commit_work(session, repo, change, store, principal, "")
    ref = _ref(session, repo, change.branch)
    main = _ref(session, repo, MAIN).commit_sha
    if main in engine.merge_bases(store, ref.commit_sha, main):
        return _detail(session, space, repo, change, level)
    result = engine.merge_commits(
        store, ref.commit_sha, main, ours_label="当前变更", theirs_label="主线"
    )
    if not result.conflicts:
        sha = engine.create_commit(
            store,
            tree=engine.write_tree(store, result.files),
            parents=[ref.commit_sha, main],
            author=_author(principal),
            message="从主线更新",
        )
        _move_ref(session, repo, ref, sha, principal)
        record(
            session,
            actor=principal,
            action="code.change.update",
            resource=change.id,
            detail={"before": ref.commit_sha, "after": sha, "main": main},
        )
    else:
        committed = engine.files_at(store, ref.commit_sha)
        for path in sorted(committed.keys() | result.files.keys()):
            if result.files.get(path) != committed.get(path):
                _upsert_work(session, change, path, result.files.get(path), principal)
        change.merge_parent = main
        change.conflicts = result.conflicts
        record(
            session,
            actor=principal,
            action="code.change.update",
            resource=change.id,
            detail={"main": main, "conflicts": result.conflicts},
        )
    _contributed(change, principal)
    change.updated_at = _now()
    session.flush()
    return _detail(session, space, repo, change, level)


def abort_update(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    _editable(change)
    if change.merge_parent is not None:
        session.execute(delete(CodeChangeFile).where(CodeChangeFile.change_id == change.id))
        change.merge_parent = None
        change.conflicts = []
        change.updated_at = _now()
        session.flush()
    return _detail(session, space, repo, change, level)


def _authors(change: CodeChange) -> set[str]:
    return {change.created_by, *change.contributors}


def review(
    session: Session, principal: Principal, space_id: str, change_id: str, body: CodeReviewCreate
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "review", write=True)
    change = _change(session, repo, change_id, lock=True)
    if change.status != "review":
        raise ConflictError("变更还没提交审核")
    if (
        body.state == "approved"
        and not repo.allow_self_approval
        and principal.actor_id in _authors(change)
    ):
        raise ForbiddenError("不能批准自己参与修改的变更")
    head = _ref(session, repo, change.branch).commit_sha
    if body.state == "approved":
        _require_sees_all(session, principal, space, repo, change, head)
    review_id = str(uuid.uuid4())
    session.add(
        CodeReviewRecord(
            id=review_id,
            tenant_id=space.tenant_id,
            change_id=change.id,
            reviewer_id=principal.actor_id,
            state=body.state,
            commit_sha=head,
            comment=body.comment,
        )
    )
    change.updated_at = _now()
    session.flush()
    record(
        session,
        actor=principal,
        action="code.change.review",
        resource=change.id,
        detail={"state": body.state, "commit": head},
    )
    from modules.codebase import notices

    if body.state == "changes_requested":
        notices.change_decided(
            session,
            repo,
            change,
            kind="returned",
            actor=principal.actor_id,
            key=review_id,
            detail=body.comment,
        )
    elif body.state == "approved" and change.origin != "draft":
        notices.change_decided(
            session, repo, change, kind="approved", actor=principal.actor_id, key=head
        )
    return _detail(session, space, repo, change, level)


def _reviews(session: Session, change: CodeChange) -> list[CodeReviewRecord]:
    return list(
        session.scalars(
            select(CodeReviewRecord)
            .where(CodeReviewRecord.change_id == change.id)
            .order_by(CodeReviewRecord.created_at, CodeReviewRecord.id)
        )
    )


def _member_of(session: Session, space: Space, user_id: str, group_id: str) -> bool:
    return (
        session.get(
            SpaceGroupMember, {"space_id": space.id, "group_id": group_id, "user_id": user_id}
        )
        is not None
    )


def _owns(session: Session, space: Space, user_id: str, owner: str) -> bool:
    kind, _, ident = owner.partition(":")
    return ident == user_id if kind == "user" else _member_of(session, space, user_id, ident)


_TREE_ERRORS: dict[tuple[str, str], list[tuple[str, str]]] = {}


def _tree_errors(
    session: Session, repo: CodeRepo, store: ObjectStore, files: engine.Files, *, fresh: bool
) -> list[tuple[str, str]]:
    from modules.codebase import resources

    key = (repo.id, hashlib.sha256(json.dumps(sorted(files.items())).encode()).hexdigest())
    if fresh or key not in _TREE_ERRORS:
        texts = {path: engine.get_blob(store, blob).decode() for path, blob in files.items()}
        issues = resources.validate_files(session, repo, texts)
        if len(_TREE_ERRORS) > 500:
            _TREE_ERRORS.clear()
        _TREE_ERRORS[key] = [(i.path, i.message) for i in issues if i.severity == "error"]
    return _TREE_ERRORS[key]


_TEXT_ERRORS: dict[tuple[str, str, str], list[tuple[str, str]]] = {}


def _text_errors(
    session: Session,
    repo: CodeRepo,
    store: ObjectStore,
    before: engine.Files,
    after: engine.Files,
    *,
    fresh: bool,
) -> list[tuple[str, str]]:
    from modules.codebase import applying

    def digest(files: engine.Files) -> str:
        return hashlib.sha256(json.dumps(sorted(files.items())).encode()).hexdigest()

    key = (repo.id, digest(before), digest(after))
    if fresh or key not in _TEXT_ERRORS:

        def texts(files: engine.Files) -> dict[str, str]:
            return {path: engine.get_blob(store, blob).decode() for path, blob in files.items()}

        blockers, _warnings = applying._text_checks(session, repo, texts(before), texts(after))
        if len(_TEXT_ERRORS) > 500:
            _TEXT_ERRORS.clear()
        _TEXT_ERRORS[key] = [
            (f"模型 {issue.resource_code}", issue.message)
            for blocker in blockers
            for issue in blocker.issues
        ]
    return _TEXT_ERRORS[key]


def _new_errors(
    session: Session,
    repo: CodeRepo,
    store: ObjectStore,
    before: engine.Files,
    after: engine.Files,
    *,
    fresh: bool = False,
) -> list[CodeIssue]:
    old = set(_tree_errors(session, repo, store, before, fresh=fresh))
    return [
        CodeIssue(path=path, message=message, severity="error")
        for path, message in _tree_errors(session, repo, store, after, fresh=fresh)
        if (path, message) not in old
    ] + [
        CodeIssue(path=path, message=message, severity="error")
        for path, message in _text_errors(session, repo, store, before, after, fresh=fresh)
    ]


def _mergeability(
    session: Session,
    space: Space,
    repo: CodeRepo,
    change: CodeChange,
    store: ObjectStore,
    level: CodeLevel,
) -> tuple[CodeMergeability, engine.MergeResult | None]:
    reasons: list[str] = []
    protected = _protected(repo)
    head = _ref(session, repo, change.branch).commit_sha
    main = _ref(session, repo, MAIN).commit_sha
    if change.status not in EDITABLE:
        return (
            CodeMergeability(
                can_merge=False,
                reasons=["变更已合并或已关闭"],
                approvals=0,
                required_approvals=repo.required_approvals,
                owners_missing=[],
                conflicts_with_main=[],
            ),
            None,
        )
    if session.scalar(
        select(CodeRemote.repo_id).where(
            CodeRemote.repo_id == repo.id, CodeRemote.mode == "upstream", CodeRemote.enabled
        )
    ):
        reasons.append("外部仓库为主：提交审核后在外部的合并请求里评审、合并")
    if protected and change.status != "review":
        reasons.append("需要先提交审核")
    if _rank(level) < _rank("review" if protected else "edit"):
        reasons.append("主线受保护，需要维护者合并" if protected else "没有合并权限")
    if _pending(session, change.id):
        reasons.append("还有未提交的修改")
    if change.merge_parent is not None:
        reasons.append("从主线更新还没完成")
    result = engine.merge_commits(
        store,
        main,
        head,
        ours_label="主线",
        theirs_label="当前变更",
        merger=Merger.for_commits(store, main, head, mine_is_ours=False),
    )
    main_files = engine.files_at(store, main)
    changed = [path for path, _kind in engine.diff(main_files, result.files)]
    if result.conflicts:
        reasons.append("和主线有冲突，请先从主线更新")
    elif not changed:
        reasons.append("没有可合并的改动")
    else:
        introduced = _new_errors(session, repo, store, main_files, result.files)
        if introduced:
            where = "、".join(dict.fromkeys(i.path for i in introduced[:5]))
            reasons.append(f"合并后有 {len(introduced)} 个错误（{where}），先在变更里修好")

    latest: dict[str, CodeReviewRecord] = {}
    for row in _reviews(session, change):
        latest[row.reviewer_id] = row
    authors = _authors(change)
    approvers: list[str] = []
    for reviewer, row in latest.items():
        if row.state == "changes_requested":
            if change.origin != "draft" or row.commit_sha == head:
                reasons.append("有评审人要求修改")
            continue
        if row.commit_sha != head:
            continue
        if not repo.allow_self_approval and reviewer in authors:
            continue
        peer = Principal(
            actor_type="user", actor_id=reviewer, role="viewer", tenant_id=space.tenant_id
        )
        if _rank(level_of(session, peer, space)) >= _rank("review"):
            approvers.append(reviewer)
    if protected and len(approvers) < repo.required_approvals:
        reasons.append(f"批准数不足（{len(approvers)}/{repo.required_approvals}）")

    owners_missing: list[str] = []
    if repo.require_code_owner_review and CODEOWNERS_FILE in main_files:
        rules = codeowners.parse(engine.get_blob(store, main_files[CODEOWNERS_FILE]).decode())
        for path in changed:
            owners = codeowners.owners_for(rules, path)
            if owners and not any(_owns(session, space, a, o) for a in approvers for o in owners):
                owners_missing.append(path)
        if owners_missing:
            reasons.append("还缺代码负责人批准")
    return (
        CodeMergeability(
            can_merge=not reasons,
            reasons=list(dict.fromkeys(reasons)),
            approvals=len(approvers),
            required_approvals=repo.required_approvals,
            owners_missing=owners_missing,
            conflicts_with_main=result.conflicts,
        ),
        result,
    )


def merge(
    session: Session, principal: Principal, space_id: str, change_id: str
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    store = _store(repo)
    check, result = _mergeability(session, space, repo, change, store, level)
    if not check.can_merge or result is None:
        raise ConflictError("当前不能合并：" + "；".join(check.reasons))
    main = _ref(session, repo, MAIN)
    main_files = engine.files_at(store, main.commit_sha)
    _require_sees_all(
        session, principal, space, repo, change, _ref(session, repo, change.branch).commit_sha
    )
    if principal.actor_id in _authors(change):
        from modules.codebase import access, publishing

        mine = engine.files_at(store, _ref(session, repo, change.branch).commit_sha)
        base = _base_files(store, _ref(session, repo, change.branch).commit_sha, main.commit_sha)
        changed = publishing.changed_items(engine.diff(base, mine), [*base, *mine])
        access.require(session, principal, space, [(k, c, s) for k, c, s, _dir in changed])
    from modules.governance import metric_code

    tip = _ref(session, repo, change.branch).commit_sha
    certified = metric_code.certified_denied(
        session,
        principal,
        repo.tenant_id,
        _base_files(store, tip, main.commit_sha),
        engine.files_at(store, tip),
    )
    if certified:
        raise ForbiddenError("；".join(certified[:5]))

    introduced = _new_errors(session, repo, store, main_files, result.files, fresh=True)
    if introduced:
        raise ConflictError(
            "当前不能合并：合并后有错误："
            + "；".join(f"{i.path} {i.message}" for i in introduced[:5])
        )
    quota.check_growth(session, repo, store, main_files, result.files)
    head = _ref(session, repo, change.branch).commit_sha
    sha = engine.create_commit(
        store,
        tree=engine.write_tree(store, result.files),
        parents=[main.commit_sha, head],
        author=_author(principal),
        message=f"合并变更：{change.title}",
    )
    _move_ref(session, repo, main, sha, principal)
    change.status = "merged"
    change.merge_commit = sha
    change.merged_by = principal.actor_id
    change.merged_at = change.updated_at = _now()
    record(
        session,
        actor=principal,
        action="code.change.merge",
        resource=change.id,
        detail={"before": main.commit_sha, "after": sha, "head": head},
    )
    from modules.codebase import notices

    notices.change_decided(
        session, repo, change, kind="approved", actor=principal.actor_id, key=head
    )
    session.flush()
    return _detail(session, space, repo, change, level)


def set_closed(
    session: Session, principal: Principal, space_id: str, change_id: str, closed: bool
) -> CodeChangeDetail:
    space, repo, level = _access(session, principal, space_id, "edit", write=True)
    change = _change(session, repo, change_id, lock=True)
    if change.created_by != principal.actor_id and _rank(level) < _rank("review"):
        raise ForbiddenError("只能关闭或重新打开自己创建的变更")
    if closed and change.status not in EDITABLE:
        raise ConflictError("变更已合并或已关闭")
    if not closed and change.status != "closed":
        raise ConflictError("只有已关闭的变更可以重新打开")
    if (
        not closed
        and change.origin == "draft"
        and session.scalar(
            select(CodeChange.id).where(
                CodeChange.repo_id == repo.id,
                CodeChange.created_by == change.created_by,
                CodeChange.origin == "draft",
                CodeChange.status.in_(EDITABLE),
            )
        )
    ):
        raise ConflictError("你已经有一份草稿了：先发布或放弃它，才能重新打开这一份")
    change.status = "closed" if closed else "open"
    change.updated_at = _now()
    record(
        session,
        actor=principal,
        action="code.change.close" if closed else "code.change.reopen",
        resource=change.id,
        detail={},
    )
    session.flush()
    return _detail(session, space, repo, change, level)


def _changes(
    store: ObjectStore,
    base: engine.Files,
    committed: engine.Files,
    work: dict[str, str | None],
) -> list[CodeFileChange]:
    return [
        CodeFileChange(path=path, status=kind, uncommitted=path in work)
        for path, kind in engine.diff(base, _overlay(committed, work))
    ]


def _detail(
    session: Session, space: Space, repo: CodeRepo, change: CodeChange, level: CodeLevel
) -> CodeChangeDetail:
    store = _store(repo)
    head = _ref(session, repo, change.branch).commit_sha
    main = _ref(session, repo, MAIN).commit_sha
    work = _work(session, change)

    base = (
        engine.files_at(store, engine.read_commit(store, change.merge_commit).parents[0])
        if change.merge_commit
        else _base_files(store, head, main)
    )
    check, _result = _mergeability(session, space, repo, change, store, level)
    reviews = [
        CodeReview(
            reviewer_id=row.reviewer_id,
            state=row.state,
            commit=row.commit_sha,
            comment=row.comment,
            created_at=row.created_at,
            current=row.commit_sha == head,
        )
        for row in _reviews(session, change)
    ]
    return CodeChangeDetail(
        **_summary(session, repo, change).model_dump(),
        description=change.description,
        contributors=list(change.contributors),
        reviews=reviews,
        changes=_changes(store, base, engine.files_at(store, head), work),
        mergeability=check,
        merge_commit=change.merge_commit,
    )


def diff_file(
    session: Session, principal: Principal, space_id: str, change_id: str, path: str
) -> CodeDiffFile:
    space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    path = normalize_path(path)
    change = _change(session, repo, change_id)
    head = _ref(session, repo, change.branch).commit_sha
    base = (
        engine.files_at(store, engine.read_commit(store, change.merge_commit).parents[0])
        if change.merge_commit
        else _base_files(store, head, _ref(session, repo, MAIN).commit_sha)
    )
    current = _overlay(engine.files_at(store, head), _work(session, change))
    if _hidden(session, principal, space, current, base).path(path):
        raise NotFoundError("文件不存在")
    status = dict(engine.diff(base, current)).get(path)

    def text(blob: str | None) -> str | None:
        return None if blob is None else engine.get_blob(store, blob).decode()

    return CodeDiffFile(
        path=path, status=status, original=text(base.get(path)), modified=text(current.get(path))
    )


def _info(store: ObjectStore, commit: engine.CommitInfo) -> CodeCommitInfo:
    return CodeCommitInfo(
        sha=commit.sha,
        parents=commit.parents,
        author=commit.author,
        message=commit.message,
        time=datetime.fromtimestamp(commit.time, tz=timezone.utc),
    )


def history(
    session: Session, principal: Principal, space_id: str, change_id: str | None
) -> list[CodeCommitInfo]:
    _space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    name = MAIN if change_id is None else _change(session, repo, change_id).branch

    return [
        _info(store, c)
        for c in engine.log(store, _ref(session, repo, name).commit_sha, HISTORY_LIMIT)
    ]


def commit_detail(
    session: Session, principal: Principal, space_id: str, sha: str
) -> CodeCommitDetail:
    space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    try:
        info = engine.read_commit(store, _sha(sha))
    except KeyError:
        raise NotFoundError("提交不存在") from None
    before = engine.files_at(store, info.parents[0]) if info.parents else {}
    after = engine.read_tree(store, info.tree)
    hidden = _hidden(session, principal, space, before, after)
    return CodeCommitDetail(
        **_info(store, info).model_dump(),
        changes=[
            CodeFileChange(path=p, status=k)
            for p, k in engine.diff(before, after)
            if not hidden.path(p)
        ],
    )


def commit_to_main(
    session: Session,
    repo: CodeRepo,
    files: dict[str, str],
    principal: Principal,
    message: str,
    remove: Iterable[str] = (),
) -> str:

    store = _store(repo)
    ref = _ref(session, repo, MAIN)
    current = engine.files_at(store, ref.commit_sha)
    for raw in remove:
        current.pop(normalize_path(raw), None)
    for raw, text in files.items():
        path = normalize_path(raw)
        data = normalize_content(text)
        _check_secrets(data.decode())
        current[path] = engine.put_blob(store, data)
    sha = engine.create_commit(
        store,
        tree=engine.write_tree(store, current),
        parents=[ref.commit_sha],
        author=_author(principal),
        message=message,
    )
    _move_ref(session, repo, ref, sha, principal)
    record(
        session,
        actor=principal,
        action="code.commit.system",
        resource=repo.id,
        detail={"before": ref.commit_sha, "after": sha, "files": len(files)},
    )
    return sha


_TEXTS: dict[str, str] = {}
_TEXTS_CAP = 64 * 1024 * 1024
_texts_size = 0
SEARCH_LIMIT = 200


def _text(store: ObjectStore, sha: str) -> str:
    global _texts_size
    hit = _TEXTS.get(sha)
    if hit is not None:
        return hit
    text = engine.get_blob(store, sha).decode(errors="replace")
    if _texts_size + len(text) > _TEXTS_CAP:
        _TEXTS.clear()
        _texts_size = 0
    _TEXTS[sha] = text
    _texts_size += len(text)
    return text


def search(
    session: Session, principal: Principal, space_id: str, change_id: str | None, query: str
) -> CodeSearch:

    needle = query.strip().lower()
    if len(needle) < 2:
        raise InvalidRequestError("至少输入两个字符")
    space, repo, _level = _access(session, principal, space_id, "view")
    store = _store(repo)
    files, work, _change = _current(session, repo, store, change_id)
    current = _overlay(files, work)
    hidden = _hidden(session, principal, space, current)
    matches: list[CodeSearchMatch] = []
    for path, blob in sorted(current.items()):
        if hidden.path(path):
            continue
        if needle in path.lower():
            matches.append(CodeSearchMatch(path=path, line=0, text=path))
        for number, line in enumerate(_text(store, blob).splitlines(), start=1):
            if needle in line.lower():
                matches.append(CodeSearchMatch(path=path, line=number, text=line.strip()[:300]))
        if len(matches) > SEARCH_LIMIT:
            return CodeSearch(matches=matches[:SEARCH_LIMIT], truncated=True)
    return CodeSearch(matches=matches, truncated=False)
