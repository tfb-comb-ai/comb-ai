from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from contracts.code import CodeQuotaUsage
from contracts.errors import InvalidRequestError
from db.code_models import CodeChange, CodeRepo, TenantQuota
from modules.codebase.paths import MAX_FILES
from modules.repository import engine
from modules.repository.store import ObjectStore

DEFAULT_BYTES = 200 * 1024 * 1024
DEFAULT_OPEN_CHANGES = 200
OPEN = ("open", "review")


_SIZES: dict[str, int] = {}
_SIZES_CAP = 200_000
_HINT = "删掉不用的文件，或请平台运营方调整配额"


@dataclass(frozen=True)
class Quota:
    files: int
    bytes: int
    open_changes: int


def of(session: Session, tenant_id: str) -> Quota:
    row = session.get(TenantQuota, tenant_id)
    return Quota(
        files=(row.max_repo_files if row and row.max_repo_files is not None else MAX_FILES),
        bytes=(row.max_repo_bytes if row and row.max_repo_bytes is not None else DEFAULT_BYTES),
        open_changes=(
            row.max_open_changes
            if row and row.max_open_changes is not None
            else DEFAULT_OPEN_CHANGES
        ),
    )


def tree_bytes(store: ObjectStore, files: engine.Files) -> int:
    total = 0
    for sha in files.values():
        size = _SIZES.get(sha)
        if size is None:
            size = len(engine.get_blob(store, sha))
            if len(_SIZES) < _SIZES_CAP:
                _SIZES[sha] = size
        total += size
    return total


def _mib(value: int) -> str:
    return f"{value / 1024 / 1024:.1f} MiB"


def check_growth(
    session: Session,
    repo: CodeRepo,
    store: ObjectStore,
    before: engine.Files,
    after: engine.Files,
) -> None:

    quota = of(session, repo.tenant_id)
    if len(after) > quota.files and len(after) > len(before):
        raise InvalidRequestError(
            f"仓库文件数会到 {len(after)} 个，超过上限 {quota.files} 个。{_HINT}"
        )
    used = tree_bytes(store, after)
    if used > quota.bytes and used > tree_bytes(store, before):
        raise InvalidRequestError(
            f"仓库大小会到 {_mib(used)}，超过上限 {_mib(quota.bytes)}。{_HINT}"
        )


def check_open_changes(session: Session, repo: CodeRepo) -> None:
    quota = of(session, repo.tenant_id)
    count = session.scalar(
        select(func.count())
        .select_from(CodeChange)
        .where(CodeChange.repo_id == repo.id, CodeChange.status.in_(OPEN))
    )
    if (count or 0) >= quota.open_changes:
        raise InvalidRequestError(
            f"这个仓库已有 {count} 个未关闭的变更，到了上限 {quota.open_changes} 个。"
            "先合并或关闭一些"
        )


def usage(
    session: Session, repo: CodeRepo, store: ObjectStore, files: engine.Files
) -> CodeQuotaUsage:

    quota = of(session, repo.tenant_id)
    opened = session.scalar(
        select(func.count())
        .select_from(CodeChange)
        .where(CodeChange.repo_id == repo.id, CodeChange.status.in_(OPEN))
    )
    return CodeQuotaUsage(
        files=len(files),
        max_files=quota.files,
        bytes=tree_bytes(store, files),
        max_bytes=quota.bytes,
        open_changes=int(opened or 0),
        max_open_changes=quota.open_changes,
    )
