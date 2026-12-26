import sys
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from types import FrameType
from typing import Any

import structlog
from sqlalchemy import and_, event, or_
from sqlalchemy.orm import ORMExecuteState, Session, UOWTransaction, with_loader_criteria

from contracts.errors import ForbiddenError
from db.alert_models import AlertChannel, AlertDelivery
from db.code_models import (
    CodeApply,
    CodeChange,
    CodeChangeFile,
    CodeCopy,
    CodeEnvironment,
    CodePresence,
    CodeRef,
    CodeRepo,
    CodeReviewRecord,
    CodeStash,
    FactoryImportSeed,
)
from db.models import (
    CollectionOutput,
    CollectionReference,
    CollectionRevision,
    CredentialGrant,
    CredentialVersion,
    DataConnection,
    DatasetCollection,
    DataVersion,
    FlowCredential,
    IdentityKey,
    McpCallDetail,
    McpCallLog,
    Metric,
    MetricCertifier,
    MetricDomain,
    SemanticModel,
    TableAsset,
    Workflow,
)
from db.notices import Notice
from db.portal_models import PortalNode, UserReportMark
from db.report_models import LibraryEntry
from db.row_policy_models import DataAccessGroup, DataAccessOverride, RowPolicy
from db.task_models import TaskRun, TaskRunEvent, TaskRunNode, TaskSchedule

logger = structlog.get_logger(__name__)

OWNED = (
    CollectionRevision,
    CollectionOutput,
    CollectionReference,
    TableAsset,
    DatasetCollection,
    DataConnection,
    DataVersion,
    SemanticModel,
    FlowCredential,
    CredentialVersion,
    CredentialGrant,
    Workflow,
    RowPolicy,
    DataAccessGroup,
    DataAccessOverride,
    IdentityKey,
    CodeRepo,
    CodeRef,
    CodeChange,
    CodeChangeFile,
    CodeReviewRecord,
    CodeEnvironment,
    CodePresence,
    CodeApply,
    CodeStash,
    CodeCopy,
    FactoryImportSeed,
    PortalNode,
    UserReportMark,
    Metric,
    MetricDomain,
    MetricCertifier,
    TaskSchedule,
    TaskRun,
    TaskRunNode,
    TaskRunEvent,
    AlertChannel,
    AlertDelivery,
    Notice,
    McpCallLog,
    McpCallDetail,
)


TENANT_MISSING_EVERY_SECONDS = 600.0
_reported: dict[tuple[tuple[str, ...], str], tuple[float, int]] = {}
_reported_lock = threading.Lock()


def _site() -> str:

    frame: FrameType | None = sys._getframe(2)
    while frame is not None:
        name = frame.f_code.co_filename
        if not (
            name == __file__
            or "site-packages" in name
            or "/sqlalchemy/" in name
            or name.startswith("<")
        ):
            path = Path(name)
            if path.is_relative_to(Path.cwd()):
                path = path.relative_to(Path.cwd())
            return f"{path}:{frame.f_lineno}"
        frame = frame.f_back
    return "?"


def _report_missing(models: list[str]) -> None:
    site = _site()
    key = (tuple(models), site)
    now = time.monotonic()
    with _reported_lock:
        last, repeated = _reported.get(key, (None, 0))
        if last is not None and now - last < TENANT_MISSING_EVERY_SECONDS:
            _reported[key] = (last, repeated + 1)
            return
        _reported[key] = (now, 0)
    logger.warning("tenant_missing", models=models, site=site, repeated=repeated)


def _tenant(session: Session, models: list[str]) -> str:

    tenant = session.info.get("tenant_id")
    if tenant is None:
        if models:
            _report_missing(models)
        return "default"
    return str(tenant)


ENVIRONMENT_SCOPED = (DatasetCollection, SemanticModel, TableAsset, Workflow, LibraryEntry)


def _environment(scope: tuple[str, tuple[str, ...]] | None) -> Any:
    if scope is None:
        return lambda cls: cls.environment_id.is_(None)
    environment, shadows = scope
    if not shadows:
        return lambda cls: or_(cls.environment_id == environment, cls.environment_id.is_(None))
    return lambda cls: or_(
        cls.environment_id == environment,
        and_(cls.environment_id.is_(None), cls.id.not_in(shadows)),
    )


@contextmanager
def every_environment(session: Session) -> Iterator[None]:

    missing = object()
    scope = session.info.pop("environment", missing)
    try:
        yield
    finally:
        if scope is not missing:
            session.info["environment"] = scope


@event.listens_for(Session, "do_orm_execute")
def scope_assets(state: ORMExecuteState) -> None:

    tenant = _tenant(
        state.session,
        sorted({m.class_.__name__ for m in state.all_mappers if issubclass(m.class_, OWNED)}),
    )
    if state.is_select or state.is_update or state.is_delete:
        options = _tenant_criteria(tenant)
        if "environment" in state.session.info:
            options += _environment_criteria(state.session.info["environment"])
        state.statement = state.statement.options(*options)


@lru_cache(maxsize=256)
def _tenant_criteria(tenant: str) -> tuple[Any, ...]:
    return tuple(
        with_loader_criteria(model, lambda cls: cls.tenant_id == tenant, include_aliases=True)
        for model in OWNED
    )


@lru_cache(maxsize=256)
def _environment_criteria(scope: tuple[str, tuple[str, ...]] | None) -> tuple[Any, ...]:
    criteria = _environment(scope)
    return tuple(
        with_loader_criteria(scoped, criteria, include_aliases=True)
        for scoped in ENVIRONMENT_SCOPED
    )


@event.listens_for(Session, "before_flush")
def stamp_assets(session: Session, flush_context: UOWTransaction, instances: Any) -> None:
    owned = [o for o in session.new | session.dirty | session.deleted if isinstance(o, OWNED)]
    tenant = _tenant(session, sorted({type(o).__name__ for o in owned}))
    for obj in session.new | session.dirty | session.deleted:
        if isinstance(obj, OWNED):
            if obj in session.new and obj.tenant_id is None:
                obj.tenant_id = tenant
            if obj.tenant_id != tenant:
                raise ForbiddenError("不能跨租户修改资产")
