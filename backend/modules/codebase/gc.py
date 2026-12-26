from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import structlog
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from db.code_models import (
    CodeChange,
    CodeChangeFile,
    CodeDeployment,
    CodeEnvironment,
    CodeRef,
    CodeRemote,
    CodeRepo,
    CodeReviewRecord,
)
from modules.codebase import service, storage
from modules.repository import engine

logger = structlog.get_logger(__name__)
GRACE = timedelta(days=1)


def roots(session: Session, repo_id: str) -> tuple[set[str], set[str]]:

    changes = select(CodeChange.id).where(CodeChange.repo_id == repo_id)
    envs = select(CodeEnvironment.id).where(CodeEnvironment.repo_id == repo_id)
    queries: list[Any] = [
        select(CodeRef.commit_sha).where(CodeRef.repo_id == repo_id),
        select(CodeChange.merge_commit).where(CodeChange.repo_id == repo_id),
        select(CodeChange.merge_parent).where(CodeChange.repo_id == repo_id),
        select(CodeChange.external_pushed).where(CodeChange.repo_id == repo_id),
        select(CodeReviewRecord.commit_sha).where(CodeReviewRecord.change_id.in_(changes)),
        select(CodeEnvironment.deployed_commit).where(CodeEnvironment.repo_id == repo_id),
        select(CodeDeployment.commit_sha).where(CodeDeployment.environment_id.in_(envs)),
        select(CodeRemote.fetched_sha).where(CodeRemote.repo_id == repo_id),
        select(CodeRemote.broken_sha).where(CodeRemote.repo_id == repo_id),
    ]
    commits = {sha for query in queries for sha in session.scalars(query) if sha}
    blobs = set(
        session.scalars(select(CodeChangeFile.blob).where(CodeChangeFile.change_id.in_(changes)))
    )
    return commits, {b for b in blobs if b}


def collect(session: Session, repo: CodeRepo, *, now: datetime | None = None) -> int:
    commits, blobs = roots(session, repo.id)
    store = service._store(repo)
    keep = engine.reachable(store, commits) | blobs
    before = (now or datetime.now(timezone.utc)) - GRACE
    return store.remove_unreachable(keep, before.timestamp())


def run(factory: sessionmaker[Session]) -> None:

    with factory() as session:
        repos = session.execute(select(CodeRepo.__table__.c.id, CodeRepo.__table__.c.tenant_id))
        targets = list(repos)
    for repo_id, tenant_id in targets:
        if storage.migrating(tenant_id):
            continue
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant_id
                repo = session.get(CodeRepo, repo_id)
                if repo is not None:
                    removed = collect(session, repo)
                    if removed:
                        logger.info("code_objects_collected", repo=repo_id, removed=removed)
        except Exception:  # noqa: BLE001
            logger.exception("code_object_gc_failed", repo=repo_id)
