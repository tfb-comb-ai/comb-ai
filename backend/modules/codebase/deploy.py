from __future__ import annotations

import hashlib
import json
import time
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Literal

import structlog
from pydantic import ValidationError
from sqlalchemy import delete, func, or_, select, text, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session, sessionmaker

from contracts.authorization import missing_capability
from contracts.code import (
    CodeDeploymentDetail,
    CodeDeploymentLog,
    CodeDeploymentPhaseTiming,
    CodeDeploymentRequest,
    CodeDeploymentSummary,
    CodeEnvironmentCreate,
    CodeEnvironmentOut,
    CodeEnvironmentSave,
    CodeFailureIssue,
    CodeLevel,
    CodeRefreshSchedule,
    CodeRowPolicyMapping,
    CodeRowPolicySaved,
    CodeUploadMapping,
)
from contracts.dataset import DatasetSpec
from contracts.dataset_collection import DatasetCollectionDraft, DatasetTableEntry
from contracts.errors import (
    AppError,
    ConflictError,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
)
from contracts.flow import LandConfig, WorkflowDefinition
from contracts.report_library import LibraryCreate, ReportDocument
from contracts.row_policy import RowPolicyChoice
from contracts.semantic_model import (
    PublishedSemanticModel,
    SemanticModelDraft,
    SemanticModelSave,
    SemanticModelValidation,
)
from core.cron import trigger as cron_trigger
from core.settings import Settings, get_settings
from db.code_models import (
    CodeApply,
    CodeChange,
    CodeDeployment,
    CodeEnvironment,
    CodeRepo,
    FactoryImportSeed,
)
from db.models import (
    CollectionJob,
    CollectionRevision,
    CollectionSnapshot,
    CubeModelArtifact,
    CubeSnapshotPublication,
    DataConnection,
    DatasetCollection,
    DataVersion,
    LandingJob,
    SemanticModel,
    TableAsset,
    Workflow,
)
from db.notices import add_for_seeds, best_effort
from db.report_models import LibraryEntry
from db.space_models import Space
from db.tenancy import every_environment
from db.version_references import VersionReference
from modules.codebase import (
    failures,
    instances,
    notices,
    references,
    row_policy_quota,
    service,
)
from modules.codebase.codecs import (
    INSTANCE_SUFFIX,
    MANIFEST_OF,
    Context,
    Issue,
    Resource,
    discover,
    files_of,
)
from modules.codebase.codecs import dataset as dataset_codec
from modules.codebase.codecs import model as model_codec
from modules.codebase.codecs import report as report_codec
from modules.codebase.codecs import script as script_codec
from modules.codebase.codecs import table as table_codec
from modules.codebase.codecs import workflow as workflow_codec
from modules.codebase.resources import Decoded, _cross_check, _published_model
from modules.cube_gateway import cluster, versions, view_access
from modules.data_platform import (
    analytical_snapshot,
    collection_builds,
    collection_jobs,
    collection_snapshots,
    collections,
    repository,
    sync,
    version_references,
)
from modules.data_platform import credentials as credential_store
from modules.data_platform.collection_plan import TablePlan, plan_build, source_reads
from modules.data_platform.materialize import internal_asset_id, published_assets
from modules.flow import graph as flow_graph
from modules.flow import repository as flows
from modules.governance import (
    access_groups,
    collection_execution,
    cube_context,
    native_sql,
    recycle,
    report_library,
    row_policy,
    space_connections,
    users,
)
from modules.governance.audit import record
from modules.governance.authorization import cleanup_resource_access
from modules.governance.execution import bind_credential_use
from modules.governance.spaces import permissions as space_permissions
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal
from modules.repository import engine
from modules.semantic_models import service as models
from modules.semantic_models.checks import listing

logger = structlog.get_logger(__name__)

PRODUCTION = "production"

PREVIEW = "preview"
ACTIVE = ("queued", "running")
REPLICA_TIMEOUT = timedelta(minutes=30)


CHAIN_BUDGET_SECONDS = 30.0


COMPILE_EPOCH = 1

_PROJECTION_TABLES = {
    "dataset": ("dataset_collection", "数据集"),
    "model": ("semantic_model", "模型"),
    "table": ("table_asset", "表资产"),
    "workflow": ("workflow", "工作流"),
}
_REPORT_ORDER = {"chart": 0, "dashboard": 1, "dataapp": 2, "graphic": 3, "perspective": 4}


class DeploymentFailedError(AppError): ...


def _failed(
    lead: str, found: list[CodeFailureIssue], *, with_path: bool = False
) -> DeploymentFailedError:

    errors = [i for i in found if i.severity == "error"] or found
    messages = [f"{i.path[0]}：{i.message}" if with_path and i.path else i.message for i in errors]
    return DeploymentFailedError(
        failures.summary(lead, messages), params={"issues": failures.dump(errors)}
    )


class StaleApplyError(DeploymentFailedError): ...


def ensure_environment(session: Session, repo: CodeRepo, name: str = PRODUCTION) -> CodeEnvironment:
    env = session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == name
        )
    )
    if env is not None:
        return env
    env = CodeEnvironment(
        id=str(uuid.uuid4()),
        tenant_id=repo.tenant_id,
        repo_id=repo.id,
        name=name,
        auto_deploy=True,
        connections={},
        uploads={},
        row_policies={},
    )
    try:
        with session.begin_nested():
            session.add(env)
            session.flush()
    except IntegrityError:
        return ensure_environment(session, repo, name)
    return env


def production_environment(session: Session, repo: CodeRepo) -> CodeEnvironment | None:

    return session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id, CodeEnvironment.name == PRODUCTION
        )
    )


def deployment_for(session: Session, repo: CodeRepo, commit: str) -> CodeDeployment | None:

    env = production_environment(session, repo)
    if env is None:
        return None
    return session.scalar(
        select(CodeDeployment)
        .where(
            CodeDeployment.environment_id == env.id,
            CodeDeployment.commit_sha == commit,
            CodeDeployment.kind == "deploy",
        )
        .order_by(CodeDeployment.created_at.desc())
        .limit(1)
    )


@dataclass(frozen=True)
class Viewer:
    actor_id: str
    closed: bool

    def hides(self, row: CodeDeployment) -> bool:
        return self.closed and row.created_by != self.actor_id


def viewer(session: Session, principal: Principal, space_id: str) -> Viewer:
    from modules.codebase import visibility

    space = session.get(Space, space_id)
    closed = space is None or bool(visibility.closed_kinds(session, principal, space))
    return Viewer(principal.actor_id, closed)


def _summary(row: CodeDeployment, who: Viewer) -> CodeDeploymentSummary:
    hidden = who.hides(row)
    return CodeDeploymentSummary(
        id=row.id,
        commit=row.commit_sha,
        kind=row.kind,
        status=row.status,
        phase=row.phase,
        error="" if hidden else row.error,
        created_by=row.created_by,
        created_at=row.created_at,
        started_at=row.started_at,
        finished_at=row.finished_at,
        approved_by=row.approved_by,
        issues=failures_of(row.state) if row.status == "failed" and not hidden else [],
        error_hidden=hidden and row.status == "failed",
    )


def failures_of(state: dict[str, Any] | None) -> list[CodeFailureIssue]:

    out: list[CodeFailureIssue] = []
    for item in (state or {}).get("issues") or []:
        try:
            out.append(CodeFailureIssue.model_validate(item))
        except ValidationError:
            continue
    return out


def _environment_out(
    session: Session, env: CodeEnvironment, who: Viewer, manage: bool = False
) -> CodeEnvironmentOut:

    last = session.get(CodeDeployment, env.deployment_id) if env.deployment_id else None
    following = (
        sorted(code for kind, code in _inherited(last.state) if kind == "model")
        if manage and last is not None and env.name != PRODUCTION
        else None
    )
    active = session.scalar(
        select(CodeDeployment).where(
            CodeDeployment.environment_id == env.id, CodeDeployment.status.in_(ACTIVE)
        )
    )
    pending = session.scalar(
        select(CodeDeployment).where(
            CodeDeployment.environment_id == env.id, CodeDeployment.status == "pending"
        )
    )
    return CodeEnvironmentOut(
        id=env.id,
        name=env.name,
        auto_deploy=env.auto_deploy,
        connections=dict(env.connections),
        uploads=dict(env.uploads),
        row_policies={k: RowPolicyChoice.model_validate(v) for k, v in env.row_policies.items()},
        deployed_commit=env.deployed_commit,
        deployment=_summary(last, who) if last else None,
        active=_summary(active, who) if active else None,
        refresh_cron=_refresh_cron(session, env),
        approvers=list(env.approvers),
        separate_author=env.separate_author,
        pending=_summary(pending, who) if pending else None,
        revision=env.revision,
        inherit=env.inherit,
        row_policy_production=following,
        row_policy_ineffective=(
            _ineffective(session, env, last.state) if following is not None and last else None
        ),
    )


def _ineffective(session: Session, env: CodeEnvironment, state: dict[str, Any]) -> list[str]:

    table = _instance_table(state)
    models = {
        code: table[("model", code)]
        for kind, code in _inherited(state)
        if kind == "model" and ("model", code) in table
    }
    if not models:
        return []

    with every_environment(session):
        published = {
            model_id: (row_policy, bool(view_access))
            for model_id, row_policy, view_access in session.execute(
                select(
                    SemanticModel.id,
                    CubeModelArtifact.definition["row_policy"],
                    CubeModelArtifact.definition.has_key("view_access"),
                )
                .join(
                    CubeModelArtifact, CubeModelArtifact.id == SemanticModel.published_artifact_id
                )
                .where(SemanticModel.id.in_(list(models.values())))
            ).tuples()
        }

    return sorted(
        code
        for code, model_id in models.items()
        if code in env.row_policies and _effect(env.row_policies[code]) != published.get(model_id)
    )


def _effect(raw: object) -> tuple[object, bool] | None:

    try:
        choice = RowPolicyChoice.model_validate(raw)
    except (ValueError, TypeError):
        return None
    draft = SimpleNamespace(row_policy=choice)
    return models.semantic_extras(draft).get("row_policy"), choice.view_access  # type: ignore[arg-type]


def environments(session: Session, principal: Principal, space_id: str) -> list[CodeEnvironmentOut]:

    space, repo, level = service._access(session, principal, space_id, "view")
    production = ensure_environment(session, repo)
    manage = can_bind_row_policies(session, principal, space, level)
    named = session.scalars(
        select(CodeEnvironment)
        .where(
            CodeEnvironment.repo_id == repo.id,
            CodeEnvironment.name != PRODUCTION,
            CodeEnvironment.change_id.is_(None),
        )
        .order_by(CodeEnvironment.name)
    )
    who = viewer(session, principal, space_id)
    return [_environment_out(session, env, who, manage) for env in (production, *named)]


def create_environment(
    session: Session, principal: Principal, space_id: str, body: CodeEnvironmentCreate
) -> CodeEnvironmentOut:

    _space, repo, _level = service._access(session, principal, space_id, "admin", write=True)
    if body.name == PRODUCTION or body.name.startswith(PREVIEW):
        raise InvalidRequestError(f"环境名不能是 {PRODUCTION}，也不能以 {PREVIEW} 开头")
    production = ensure_environment(session, repo)
    env = CodeEnvironment(
        id=str(uuid.uuid4()),
        tenant_id=repo.tenant_id,
        repo_id=repo.id,
        name=body.name,
        auto_deploy=False,
        inherit=body.inherit,
        connections=dict(production.connections),
        uploads=dict(production.uploads),
        row_policies=dict(production.row_policies),
    )
    try:
        with session.begin_nested():
            session.add(env)
            session.flush()
    except IntegrityError:
        raise ConflictError(f"环境 {body.name} 已存在") from None

    row_policy_quota.claim(session, principal, env, {})
    record(
        session,
        actor=principal,
        action="code.environment.create",
        resource=env.id,
        detail={"name": body.name, "inherit": body.inherit},
    )
    return _environment_out(session, env, viewer(session, principal, space_id))


def delete_environment(session: Session, principal: Principal, space_id: str, name: str) -> None:

    _space, repo, _level = service._access(session, principal, space_id, "admin", write=True)
    if name == PRODUCTION:
        raise InvalidRequestError("生产环境不能删除")
    env = _environment(session, repo, name, lock=True)
    with every_environment(session):
        _drop_environment(session, principal, env)
    record(session, actor=principal, action="code.environment.delete", resource=env.id, detail={})


def _drop_environment(session: Session, principal: Principal, env: CodeEnvironment) -> None:
    if session.scalar(
        select(CodeDeployment.id).where(
            CodeDeployment.environment_id == env.id, CodeDeployment.status.in_(ACTIVE)
        )
    ):
        raise ConflictError("这个环境有部署在进行，等它结束再删除")
    drop_environment_rows(session, principal, env)
    session.execute(delete(CodeDeployment).where(CodeDeployment.environment_id == env.id))
    from modules.tasks import schedules

    schedules.remove(session, "environment", env.id)
    session.delete(env)
    session.flush()


def drop_environment_rows(session: Session, principal: Principal, env: CodeEnvironment) -> None:

    assert env.name != PRODUCTION
    _drop_reports(
        session,
        env.tenant_id,
        list(session.scalars(select(LibraryEntry).where(LibraryEntry.environment_id == env.id))),
    )
    for kind, model in (
        ("workflow", Workflow),
        ("model", SemanticModel),
        ("collection", DatasetCollection),
        ("table", TableAsset),
    ):
        for identifier in session.scalars(
            select(model.id).where(
                model.environment_id == env.id,
                *([TableAsset.origin != "dataset_internal"] if model is TableAsset else []),
            )
        ).all():
            recycle.drop(session, principal, kind, identifier)


def _drop_reports(session: Session, tenant_id: str, rows: list[LibraryEntry]) -> None:
    for row in rows:
        cleanup_resource_access(session, tenant_id, "report", row.id)
        version_references.release(session, kind="report", owner_id=row.id)
    if rows:
        session.execute(delete(LibraryEntry).where(LibraryEntry.id.in_([r.id for r in rows])))
        session.flush()


def _require_own_connections(
    session: Session, env: CodeEnvironment, space_id: str, wanted: dict[str, str]
) -> None:

    changed = {cid for name, cid in wanted.items() if env.connections.get(name) != cid}
    if not changed:
        return
    usable = set(
        session.scalars(
            select(DataConnection.id).where(
                DataConnection.id.in_(changed),
                DataConnection.tenant_id == env.tenant_id,
                DataConnection.deleted_at.is_(None),
                or_(DataConnection.space_id.is_(None), DataConnection.space_id == space_id),
            )
        )
    )
    if missing := sorted(changed - usable):
        raise InvalidRequestError(
            f"连接 {'、'.join(missing)} 不存在或不属于本空间："
            "请在本空间新建一条，或改用本空间、平台级的连接"
        )


def save_environment(
    session: Session, principal: Principal, space_id: str, name: str, body: CodeEnvironmentSave
) -> CodeEnvironmentOut:
    _space, repo, _level = service._access(session, principal, space_id, "admin", write=True)
    env = _environment(session, repo, name, lock=True)
    if env.revision != body.expected_revision:
        raise ConflictError("环境设置已被其他人修改，请刷新后重试")
    _require_own_connections(session, env, space_id, body.connections)
    before: dict[str, Any] = {
        "connections": env.connections,
        "uploads": env.uploads,
        "row_policies": env.row_policies,
        "approvers": env.approvers,
        "separate_author": env.separate_author,
    }
    env.auto_deploy = body.auto_deploy
    if body.approvers is not None:
        env.approvers = sorted({a.strip() for a in body.approvers if a.strip()})
    if body.separate_author is not None:
        env.separate_author = body.separate_author
    env.connections = dict(body.connections)
    env.uploads = dict(body.uploads)
    env.row_policies = {k: v.model_dump(mode="json") for k, v in body.row_policies.items()}
    row_policy_quota.claim(session, principal, env, before["row_policies"])
    _set_refresh(session, principal, space_id, env, body.refresh_cron)
    env.revision += 1
    env.updated_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="code.environment.update",
        resource=env.id,
        detail={
            "before": before,
            "after": body.model_dump(mode="json", exclude={"expected_revision"}),
        },
    )
    session.flush()

    return _environment_out(session, env, viewer(session, principal, space_id), True)


def _refresh_cron(session: Session, env: CodeEnvironment) -> str | None:

    from modules.tasks import schedules

    return schedules.environment_cron(session, env.id)


def _set_refresh(
    session: Session, principal: Principal, space_id: str, env: CodeEnvironment, value: str | None
) -> None:

    from modules.tasks import schedules

    cron = (value or "").strip() or None
    if cron == _refresh_cron(session, env):
        return
    collection_execution.require_dataset_action(session, principal, space_id, "schedule")
    if cron is not None:
        try:
            cron_trigger(cron, "UTC")
        except ValueError:
            raise InvalidRequestError("定时刷新的 cron 表达式不合法（五段，按 UTC）") from None
    schedules.environment_save(
        session,
        environment_id=env.id,
        tenant_id=env.tenant_id,
        space_id=space_id,
        cron=cron,
        actor_id=principal.actor_id,
        owner=collection_execution.identity_proof(principal) if cron else None,
    )


def save_upload(
    session: Session, principal: Principal, space_id: str, name: str, body: CodeUploadMapping
) -> CodeEnvironmentOut:

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    collection_execution.require_dataset_action(session, principal, space_id, "edit")
    from db.models import CollectionUpload

    upload = session.get(CollectionUpload, body.upload_id)
    if (
        upload is None
        or upload.tenant_id != repo.tenant_id
        or (upload.created_by != principal.actor_id and upload.space_id != space_id)
    ):
        raise NotFoundError("上传的文件不存在或不可访问")
    env = _environment(session, repo, name, lock=True)
    before = (env.uploads or {}).get(body.key)
    env.uploads = {**(env.uploads or {}), body.key: body.upload_id}
    env.revision += 1
    env.updated_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="code.environment.upload",
        resource=env.id,
        detail={"key": body.key, "before": before, "after": body.upload_id},
    )
    session.flush()
    return _environment_out(session, env, viewer(session, principal, space_id))


def row_policy_missing(
    codes: Sequence[str], *, new: bool, holders: Sequence[str] = (), then: str = "上线"
) -> str:

    names = "、".join(codes)
    where = (
        "它还没上线过，请在应用确认框里直接选，或在模型编辑页「模型设置 → 行权限」里选"
        if new
        else "请在模型编辑页「模型设置 → 行权限」，或「代码仓库（高级）」的「部署」→ 环境头部的"
        "「模型的数据权限」里为它选择规则或标记不受限"
    )
    who = (
        "；能选的人："
        + "、".join(holders[:5])
        + (f" 等 {len(holders)} 人" if len(holders) > 5 else "")
        if holders
        else "；要有「设置模型的数据权限」权限"
    )
    return f"模型 {names} 还没有选择行权限，选好之后才能{then}：{where}{who}"


def can_bind_row_policies(
    session: Session, principal: Principal, space: Space, level: CodeLevel
) -> bool:

    return service._rank(level) >= service._rank("admin") or "rowpolicy.bind" in set(
        space_permissions(session, principal, space)
    )


_BEFORE_MODELS = ("compile", "build", "wait_builds", "replicas")


def _redeploy_for_row_policies(
    session: Session, principal: Principal, env: CodeEnvironment
) -> tuple[CodeDeployment | None, Literal["never_deployed", "protected"] | None]:

    commit = env.deployed_commit
    if not commit:
        return None, "never_deployed"
    if env.approvers:
        return None, "protected"

    try:
        with session.begin_nested():
            active = session.scalar(
                select(CodeDeployment)
                .where(CodeDeployment.environment_id == env.id, CodeDeployment.status.in_(ACTIVE))
                .with_for_update(nowait=True)
                .execution_options(populate_existing=True)
            )
    except OperationalError as error:
        if getattr(getattr(error, "orig", None), "sqlstate", None) == "55P03":
            raise ConflictError("部署正在推进，稍后再试（选择没有保存）") from None
        raise
    if active is not None:
        if (
            active.kind == "deploy"
            and active.commit_sha == commit
            and active.phase in _BEFORE_MODELS
        ):
            return active, None
        raise ConflictError(
            "环境上有一次部署正在进行，选择没有保存：等它结束后再保存。"
            "也可以先到「代码仓库（高级）」的「模型的数据权限」里只保存、不立即生效"
        )
    row = _enqueue(session, env, commit, "deploy", principal.actor_id)
    row.state = {
        "requester": collection_execution.identity_proof(principal),
        "trigger": "row_policy",
    }
    record(
        session,
        actor=principal,
        action="code.deployment.request",
        resource=row.id,
        detail={
            "environment": env.id,
            "commit": commit,
            "kind": "deploy",
            "trigger": "row_policy",
        },
    )
    return row, None


def redeploy_for_access_groups(
    session: Session, principal: Principal, space_id: str
) -> CodeDeployment | None:

    repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == space_id))
    if repo is None:
        return None
    env = session.scalar(
        select(CodeEnvironment)
        .where(
            CodeEnvironment.repo_id == repo.id,
            CodeEnvironment.name == PRODUCTION,
            CodeEnvironment.change_id.is_(None),
        )
        .with_for_update()
    )
    if env is None or not any(
        isinstance(choice, dict) and choice.get("view_access")
        for choice in (env.row_policies or {}).values()
    ):
        return None
    queued, _skipped = _redeploy_for_row_policies(session, principal, env)
    return queued


def save_row_policies(
    session: Session, principal: Principal, space_id: str, name: str, body: CodeRowPolicyMapping
) -> CodeRowPolicySaved:

    space, repo, level = service._access(session, principal, space_id, "edit", write=True)
    if not can_bind_row_policies(session, principal, space, level):
        raise ForbiddenError(missing_capability("rowpolicy.bind"))
    env = _environment(session, repo, name, lock=True)
    if env.revision != body.expected_revision:
        raise ConflictError("环境设置已被其他人修改，请刷新后重试")
    queued: CodeDeployment | None = None
    skipped: Literal["never_deployed", "protected"] | None = None
    if body.deploy:
        queued, skipped = _redeploy_for_row_policies(session, principal, env)
    before = env.row_policies
    env.row_policies = {k: v.model_dump(mode="json") for k, v in body.row_policies.items()}
    row_policy_quota.claim(session, principal, env, before)
    env.revision += 1
    env.updated_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="code.environment.row_policies",
        resource=env.id,
        detail={
            "before": before,
            "after": env.row_policies,
            "deployment": queued.id if queued else None,
            "deploy_skipped": skipped,
        },
    )
    session.flush()
    return CodeRowPolicySaved(
        **_environment_out(session, env, viewer(session, principal, space_id), True).model_dump(),
        deployment_id=queued.id if queued else None,
        deploy_skipped=skipped,
    )


def save_refresh_schedule(
    session: Session, principal: Principal, space_id: str, name: str, body: CodeRefreshSchedule
) -> CodeEnvironmentOut:

    _space, repo, _level = service._access(session, principal, space_id, "edit", write=True)
    env = _environment(session, repo, name, lock=True)
    if env.revision != body.expected_revision:
        raise ConflictError("环境设置已被其他人修改，请刷新后重试")
    before = _refresh_cron(session, env)
    _set_refresh(session, principal, space_id, env, body.refresh_cron)
    env.revision += 1
    env.updated_at = datetime.now(timezone.utc)
    record(
        session,
        actor=principal,
        action="code.environment.refresh_schedule",
        resource=env.id,
        detail={"before": before, "after": _refresh_cron(session, env)},
    )
    session.flush()
    return _environment_out(session, env, viewer(session, principal, space_id))


def preview_environment(session: Session, repo: CodeRepo, change_id: str) -> CodeEnvironment:

    production = ensure_environment(session, repo)
    env = session.scalar(
        select(CodeEnvironment).where(
            CodeEnvironment.repo_id == repo.id, CodeEnvironment.change_id == change_id
        )
    )
    if env is None:
        env = CodeEnvironment(
            id=str(uuid.uuid4()),
            tenant_id=repo.tenant_id,
            repo_id=repo.id,
            name=f"{PREVIEW}-{change_id}",
            auto_deploy=False,
            inherit=True,
            change_id=change_id,
            connections={},
            uploads={},
            row_policies={},
        )
        try:
            with session.begin_nested():
                session.add(env)
                session.flush()
        except IntegrityError:
            return preview_environment(session, repo, change_id)
    env.connections = dict(production.connections)
    env.uploads = dict(production.uploads)
    env.row_policies = dict(production.row_policies)
    return env


def request_preview(
    session: Session, principal: Principal, env: CodeEnvironment, commit: str, dataset: str
) -> CodeDeployment:

    try:
        row = _enqueue(session, env, commit, "deploy", principal.actor_id)
    except ConflictError:
        raise ConflictError("这个变更已经有一单预览构建在进行，等它结束再发起") from None
    row.state = {"requester": collection_execution.identity_proof(principal), "requested": dataset}
    record(
        session,
        actor=principal,
        action="code.preview.build",
        resource=row.id,
        detail={"change": env.change_id, "dataset": dataset, "commit": commit},
    )
    return row


def viewing_scope(
    session: Session, principal: Principal, environment_id: str
) -> tuple[str, tuple[str, ...]]:

    environments, repos = CodeEnvironment.__table__, CodeRepo.__table__
    found = session.execute(
        select(
            environments.c.id, environments.c.name, environments.c.deployment_id, repos.c.space_id
        )
        .join(repos, repos.c.id == environments.c.repo_id)
        .where(
            environments.c.id == environment_id,
            environments.c.tenant_id == principal.tenant_id,
        )
    ).first()
    if found is None or found.name == PRODUCTION:
        raise NotFoundError("环境不存在")
    space = session.get(Space, found.space_id)
    if space is None or service._rank(service.level_of(session, principal, space)) < service._rank(
        "view"
    ):
        raise ForbiddenError("查看这个环境要是这个空间代码仓库的成员")
    last = session.get(CodeDeployment, found.deployment_id) if found.deployment_id else None
    return found.id, tuple((last.state if last else {}).get("shadows") or ())


def _environment(
    session: Session, repo: CodeRepo, name: str, *, lock: bool = False
) -> CodeEnvironment:

    if name == PRODUCTION:
        env = ensure_environment(session, repo, name)
    else:
        found = session.scalar(
            select(CodeEnvironment).where(
                CodeEnvironment.repo_id == repo.id,
                CodeEnvironment.name == name,
                CodeEnvironment.change_id.is_(None),
            )
        )
        if found is None:
            raise NotFoundError("环境不存在")
        env = found
    if lock:
        session.execute(
            select(CodeEnvironment.id).where(CodeEnvironment.id == env.id).with_for_update()
        )
        session.refresh(env)
    return env


def _enqueue(
    session: Session, env: CodeEnvironment, commit: str, kind: str, actor: str
) -> CodeDeployment:

    approval = bool(env.approvers) and kind == "deploy"
    if approval:
        for old in session.scalars(
            select(CodeDeployment).where(
                CodeDeployment.environment_id == env.id, CodeDeployment.status == "pending"
            )
        ):
            old.status = "cancelled"
            old.finished_at = datetime.now(timezone.utc)
            _log(old, "被更新的部署请求顶替")
    row = CodeDeployment(
        id=str(uuid.uuid4()),
        tenant_id=env.tenant_id,
        environment_id=env.id,
        commit_sha=commit,
        kind=kind,
        status="pending" if approval else "queued",
        phase="compile",
        state={},
        log=[],
        error="",
        created_by=actor,
    )
    try:
        with session.begin_nested():
            session.add(row)
            session.flush()
    except IntegrityError:
        raise ConflictError("这个环境已有部署在进行，请等它结束") from None
    if approval:
        _log(row, f"受保护环境：等 {'、'.join(env.approvers)} 中的一位批准")
    return row


def active_deployment(session: Session, env: CodeEnvironment) -> CodeDeployment | None:

    return session.scalar(
        select(CodeDeployment)
        .where(
            CodeDeployment.environment_id == env.id,
            CodeDeployment.status.in_(("pending", "queued", "running")),
        )
        .order_by(CodeDeployment.created_at.desc())
        .limit(1)
    )


def _pending(
    session: Session, principal: Principal, space_id: str, name: str, deployment_id: str
) -> tuple[CodeRepo, CodeEnvironment, CodeDeployment]:
    _space, repo, _level = service._access(session, principal, space_id, "view", write=True)
    env = _environment(session, repo, name, lock=True)
    row = session.get(CodeDeployment, deployment_id, populate_existing=True)
    if row is None or row.environment_id != env.id:
        raise NotFoundError("部署不存在")
    if row.status != "pending":
        raise ConflictError("这次部署不在等批准")
    return repo, env, row


def _authors(session: Session, repo: CodeRepo, since: str | None, until: str) -> set[str]:

    store = service._store(repo)
    shipped = engine.ancestors(store, until) - (engine.ancestors(store, since) if since else set())
    merged = session.scalars(
        select(CodeChange).where(
            CodeChange.repo_id == repo.id,
            CodeChange.status == "merged",
            CodeChange.merge_commit.in_(shipped),
        )
    )
    return {person for change in merged for person in (change.created_by, *change.contributors)}


def approve_deployment(
    session: Session, principal: Principal, space_id: str, name: str, deployment_id: str
) -> CodeDeploymentDetail:
    repo, env, row = _pending(session, principal, space_id, name, deployment_id)
    if principal.actor_id not in env.approvers:
        raise ForbiddenError("你不是这个环境的审批人")
    if env.separate_author and principal.actor_id in _authors(
        session, repo, env.deployed_commit, row.commit_sha
    ):
        raise ForbiddenError("这次上线的变更里有你写的或改过的，按环境设置要请别的审批人批准")
    row.status = "queued"
    row.approved_by = principal.actor_id
    row.approved_at = datetime.now(timezone.utc)
    _log(row, f"{principal.actor_id} 批准")
    try:
        with session.begin_nested():
            session.flush()
    except IntegrityError:
        raise ConflictError("这个环境已有部署在进行，请等它结束再批准") from None
    record(
        session,
        actor=principal,
        action="code.deployment.approve",
        resource=row.id,
        detail={"environment": env.id, "commit": row.commit_sha},
    )
    return _detail(row, viewer(session, principal, space_id))


def reject_deployment(
    session: Session, principal: Principal, space_id: str, name: str, deployment_id: str
) -> CodeDeploymentDetail:
    repo, env, row = _pending(session, principal, space_id, name, deployment_id)
    if principal.actor_id not in env.approvers and principal.actor_id != row.created_by:
        raise ForbiddenError("只有审批人或发起人能驳回")
    row.status = "cancelled"
    row.finished_at = datetime.now(timezone.utc)
    _log(row, f"{principal.actor_id} 驳回")
    notices.deployment_finished(
        session,
        row,
        env,
        repo,
        None,
        since=env.deployed_commit,
        error="",
        rejected_by=principal.actor_id,
    )
    record(
        session,
        actor=principal,
        action="code.deployment.reject",
        resource=row.id,
        detail={"environment": env.id, "commit": row.commit_sha},
    )
    session.flush()
    return _detail(row, viewer(session, principal, space_id))


def request_deployment(
    session: Session, principal: Principal, space_id: str, name: str, body: CodeDeploymentRequest
) -> CodeDeploymentDetail:

    _space, repo, _level = service._access(session, principal, space_id, "review", write=True)
    env = _environment(session, repo, name, lock=True)
    store = service._store(repo)
    if body.kind == "refresh":
        if not env.deployed_commit:
            raise ConflictError("环境还没有部署过，不能只刷新数据")
        commit = env.deployed_commit
    else:
        commit = body.commit or service._ref(session, repo, service.MAIN).commit_sha
        try:
            engine.read_commit(store, service._sha(commit))
        except KeyError:
            raise NotFoundError("提交不存在") from None
    same = active_deployment(session, env)
    if same is not None and same.commit_sha == commit and same.kind == body.kind:
        return _detail(same, viewer(session, principal, space_id))
    row = _enqueue(session, env, commit, body.kind, principal.actor_id)

    row.state = {
        "requester": collection_execution.identity_proof(principal),
        **({"pinned": True} if body.commit else {}),
    }
    record(
        session,
        actor=principal,
        action="code.deployment.request",
        resource=row.id,
        detail={"environment": env.id, "commit": commit, "kind": body.kind},
    )
    return _detail(row, viewer(session, principal, space_id))


def after_merge(session: Session, principal: Principal, space_id: str) -> None:

    _space, repo, _level = service._access(session, principal, space_id, "view")
    _follow_main(session, repo, collection_execution.identity_proof(principal), "merge")


def after_upstream(session: Session, repo: CodeRepo, owner: dict | None) -> None:

    if not owner or not owner.get("actor_id"):
        return
    _follow_main(session, repo, owner, "upstream")


def _follow_main(session: Session, repo: CodeRepo, requester: dict, trigger: str) -> None:
    env = ensure_environment(session, repo)
    if not env.auto_deploy:
        return
    head = service._ref(session, repo, service.MAIN).commit_sha
    busy = session.scalar(
        select(CodeDeployment.id).where(
            CodeDeployment.environment_id == env.id, CodeDeployment.status.in_(ACTIVE)
        )
    )
    if busy is None and env.deployed_commit != head:
        row = _enqueue(session, env, head, "deploy", str(requester["actor_id"]))
        row.state = {"requester": requester, "trigger": trigger}


@dataclass(frozen=True)
class RefreshRequest:
    deployment_id: str | None
    outcome: str
    reason: str = ""


def enqueue_scheduled_refresh(session: Session, environment_id: str, owner: dict) -> RefreshRequest:

    env = session.get(CodeEnvironment, environment_id)
    if env is None:
        return RefreshRequest(None, "gone", "环境已不存在")
    if not env.deployed_commit:
        return RefreshRequest(None, "skipped", "环境还没有上线过，没有可刷新的数据")
    if not owner.get("actor_id"):
        return RefreshRequest(None, "skipped", "定时刷新没有记下设置人，请重新保存一次定时")
    busy = session.scalar(
        select(CodeDeployment.id).where(
            CodeDeployment.environment_id == env.id, CodeDeployment.status.in_(ACTIVE)
        )
    )
    if busy is not None:
        logger.info("code_refresh_skipped_busy", environment=env.id)
        return RefreshRequest(None, "skipped", f"环境里已有部署（{busy}）在进行，这一次不排")
    try:
        row = _enqueue(session, env, env.deployed_commit, "refresh", str(owner["actor_id"]))
    except ConflictError as exc:
        return RefreshRequest(None, "skipped", exc.message)
    row.state = {"requester": owner, "trigger": "schedule"}
    session.flush()
    return RefreshRequest(row.id, "queued")


def _detail(row: CodeDeployment, who: Viewer) -> CodeDeploymentDetail:
    hidden = who.hides(row)
    return CodeDeploymentDetail(
        **_summary(row, who).model_dump(),
        log=[
            CodeDeploymentLog.model_validate(
                {**item, "message": HIDDEN_REASON}
                if hidden and str(item.get("message", "")).startswith(FAILED_LOG)
                else item
            )
            for item in row.log
        ],
        timings=_timings_out(row),
        model_compile={} if hidden else dict((row.state or {}).get("model_compile", {})),
    )


def _timings_out(row: CodeDeployment) -> dict[str, CodeDeploymentPhaseTiming]:
    out: dict[str, CodeDeploymentPhaseTiming] = {}
    if row.started_at is not None:
        queued = (row.started_at - row.created_at).total_seconds()
        out["queued"] = CodeDeploymentPhaseTiming(work=0.0, wall=round(max(queued, 0.0), 3))
    for phase, item in (row.state or {}).get("timings", {}).items():
        wall = None
        if item.get("left"):
            wall = (
                datetime.fromisoformat(item["left"]) - datetime.fromisoformat(item["entered"])
            ).total_seconds()
        out[phase] = CodeDeploymentPhaseTiming(
            work=round(item.get("work", 0.0), 3), wall=None if wall is None else round(wall, 3)
        )
    return out


def _clock(row: CodeDeployment, phase: str, entered: datetime, work: float) -> None:

    timings = {k: dict(v) for k, v in (row.state or {}).get("timings", {}).items()}
    item = timings.setdefault(phase, {})
    if "entered" not in item:
        previous = [v["left"] for v in timings.values() if v.get("left")]
        item["entered"] = max(previous) if previous else entered.isoformat()
    item["work"] = item.get("work", 0.0) + work
    if row.phase != phase or row.status not in ACTIVE:
        item["left"] = datetime.now(timezone.utc).isoformat()
    row.state = {**row.state, "timings": timings}


def list_deployments(
    session: Session, principal: Principal, space_id: str, name: str
) -> list[CodeDeploymentSummary]:
    _space, repo, _level = service._access(session, principal, space_id, "view")
    env = _environment(session, repo, name)
    rows = session.scalars(
        select(CodeDeployment)
        .where(CodeDeployment.environment_id == env.id, CodeDeployment.tenant_id == env.tenant_id)
        .order_by(CodeDeployment.created_at.desc())
        .limit(50)
    )
    who = viewer(session, principal, space_id)
    return [_summary(row, who) for row in rows]


def get_deployment(
    session: Session, principal: Principal, space_id: str, deployment_id: str
) -> CodeDeploymentDetail:
    _space, repo, _level = service._access(session, principal, space_id, "view")
    row = session.get(CodeDeployment, deployment_id)
    env = session.get(CodeEnvironment, row.environment_id) if row is not None else None
    if row is None or env is None or env.repo_id != repo.id or row.tenant_id != env.tenant_id:
        raise NotFoundError("部署不存在")
    return _detail(row, viewer(session, principal, space_id))


FAILED_LOG = "失败："

HIDDEN_REASON = "上线失败，原因可能涉及你没有权限查看的数据集，请联系空间管理员。"


def _log(row: CodeDeployment, message: str) -> None:
    row.log = [*row.log, {"at": datetime.now(timezone.utc).isoformat(), "message": message}]


def _principal(session: Session, row: CodeDeployment) -> Principal:

    state = users.live_state(session, row.created_by)
    proof = row.state.get("requester") or {}
    if state is not None:
        role, auth_version = state
    elif proof.get("actor_id") == row.created_by and proof.get("tenant_id") == row.tenant_id:
        role, auth_version = str(proof.get("role") or "viewer"), int(proof.get("auth_version") or 0)
    else:
        role, auth_version = "viewer", 0
    return Principal(
        actor_type="user",
        actor_id=row.created_by,
        role=role,
        tenant_id=row.tenant_id,
        auth_version=auth_version,
    )


def _bind(session: Session, row: CodeDeployment, space_id: str) -> Principal:
    principal = _principal(session, row)
    cube_context.bind(session, principal)
    reachable = set(reachable_ids(session, principal))
    if row.state.get("trigger") == "schedule":
        reachable.add(space_id)
    session.info["reachable_space_ids"] = reachable
    return principal


def _files(store: Any, commit: str) -> dict[str, str]:
    return {
        path: engine.get_blob(store, blob).decode()
        for path, blob in engine.files_at(store, commit).items()
    }


def _fingerprint(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def _dataset_fingerprint(draft: DatasetCollectionDraft) -> str:

    dump = draft.model_dump(mode="json", exclude={"tables": {"__all__": {"lineage"}}})
    return _fingerprint({**dump, "domain_id": "valuation"})


def _discover(env: CodeEnvironment, files: dict[str, str]) -> tuple[list[Resource], list[Issue]]:

    resources, issues = discover(files)
    if env.change_id is None:
        return resources, issues
    kept = {"dataset", "table"}
    return [r for r in resources if r.kind in kept], [
        i for i in issues if i.path.rpartition("/")[2] in ("dataset.yaml", "table.yaml")
    ]


def _context(
    session: Session,
    env: CodeEnvironment,
    space_id: str,
    resources: list[Resource],
    state: dict[str, Any],
) -> Context:
    datasets = state.get("datasets", {})
    table = _instance_table(state)
    connection, connection_name = instances.connections(
        session, env.tenant_id, space_id, dict(env.connections)
    )
    return Context(
        space_id=space_id,
        connection=connection,
        connection_name=connection_name,
        upload=lambda dataset, table: env.uploads.get(f"{dataset}.{table}"),
        revision=lambda dataset: int(
            datasets.get(table.get(("dataset", dataset), dataset), {}).get("revision", 1)
        ),
        chart_codes={r.code for r in resources if r.kind == "chart"},
        registrations=space_connections.visible(session, space_id),
        instances=table,
    )


def _env_column(env: CodeEnvironment) -> str | None:

    return None if env.name == PRODUCTION else env.id


def _own_rows(column: Any, env: CodeEnvironment) -> Any:

    environment = _env_column(env)
    return column.is_(None) if environment is None else column == environment


def _instances(
    session: Session,
    repo: CodeRepo,
    env: CodeEnvironment,
    resources: list[Resource],
    files: dict[str, str],
) -> dict[str, Any]:

    table = instances.table(session, repo.tenant_id, env.name, repo.space_id, resources, files)
    production = instances.table(
        session, repo.tenant_id, PRODUCTION, repo.space_id, resources, files
    )
    inherited: set[tuple[str, str]] = set()
    live = ensure_environment(session, repo) if env.name != PRODUCTION else None
    if live is not None and env.inherit and live.deployed_commit:
        live_files = _files(service._store(repo), live.deployed_commit)
        before = {
            (r.kind, r.code): _fingerprint(files_of(r, live_files)) for r in discover(live_files)[0]
        }
        changed: set[tuple[str, str]] = {
            (r.kind, r.code)
            for r in resources
            if before.get((r.kind, r.code)) != _fingerprint(files_of(r, files))
        }
        changed |= references.Index(resources, files).downstream(changed)
        built = _previous(session, live).get("datasets", {})
        for resource in resources:
            key = (resource.kind, resource.code)
            if key not in table or key in changed:
                continue
            if resource.kind == "dataset" and production[key] not in built:
                continue
            table[key] = production[key]
            inherited.add(key)
        instances.assets(table, resources, files)
    shadows = sorted(
        production[key]
        for key in table
        if key[0] != "asset" and key not in inherited and production[key] != table[key]
    )
    return {
        "instances": {f"{k}:{c}": v for (k, c), v in table.items()},
        "inherited": sorted(f"{k}:{c}" for k, c in inherited),
        "shadows": shadows,
    }


def _inherited(state: dict[str, Any]) -> set[tuple[str, str]]:
    out: set[tuple[str, str]] = set()
    for key in state.get("inherited") or []:
        kind, _, code = str(key).partition(":")
        out.add((kind, code))
    return out


def _instance_table(state: dict[str, Any]) -> dict[tuple[str, str], str]:
    out: dict[tuple[str, str], str] = {}
    for key, value in (state.get("instances") or {}).items():
        kind, _, code = key.partition(":")
        out[(kind, code)] = str(value)
    return out


def _load(
    session: Session, deployment_id: str
) -> tuple[CodeDeployment, CodeEnvironment, CodeRepo, Space]:
    row = session.scalar(
        select(CodeDeployment)
        .where(CodeDeployment.id == deployment_id)
        .with_for_update(skip_locked=True)
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise _BusyError()
    session.info["tenant_id"] = row.tenant_id
    env = session.get(CodeEnvironment, row.environment_id)
    repo = session.get(CodeRepo, env.repo_id) if env else None
    space = session.get(Space, repo.space_id) if repo else None
    if env is None or repo is None or space is None:
        raise DeploymentFailedError("环境或仓库已不存在")
    return row, env, repo, space


class _BusyError(Exception): ...


def _previous(session: Session, env: CodeEnvironment) -> dict[str, Any]:
    last = session.get(CodeDeployment, env.deployment_id) if env.deployment_id else None
    return dict(last.state) if last else {}


def _compile(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    space: Space,
    principal: Principal,
) -> None:
    apply = _apply_of(session, row)
    if apply is not None and apply.state == "queued":
        apply.state = "building"
    store = service._store(repo)
    files = _files(store, row.commit_sha)
    resources, issues = _discover(env, files)
    found_issues = failures.file_issues(resources, issues)
    row.state = {**row.state, **_instances(session, repo, env, resources, files)}
    if env.name != PRODUCTION:
        ignored = _ineffective(session, env, row.state)
        if ignored:
            _log(
                row,
                "这些模型继承生产，按生产的数据权限执行，本环境给它们选的不会生效"
                "（先改模型、让它在本环境有自己的实例才会按本环境走）：" + "、".join(ignored),
            )
    table, inherited = _instance_table(row.state), _inherited(row.state)
    ctx = _context(session, env, space.id, resources, row.state)
    ctx.script = script_codec.lookup(resources, files)
    decoded: dict[str, Any] = {}
    workflows: dict[str, WorkflowDefinition] = {}
    parsed: list[Decoded] = []
    for resource in resources:
        own = files_of(resource, files)
        definition: Any = None
        if resource.kind == "dataset":
            definition, found = dataset_codec.decode(resource, own, ctx)
            decoded[resource.code] = definition
        elif resource.kind == "model":
            definition, found = model_codec.decode(resource, own, ctx)
            if definition is not None:
                native_sql.require_safe_publication(principal, definition)
                authorize_warehouse(session, principal, space.id, definition, resolved=False)
        elif resource.kind == "table":
            definition, found = table_codec.decode(resource, own, ctx)
            if definition is not None and ("table", resource.code) not in inherited:
                found += _table_key_issues(session, resource, definition)
        elif resource.kind == "workflow":
            definition, found = workflow_codec.decode(resource, own, ctx)
            if definition is not None:
                workflows[resource.code] = definition
        elif resource.kind == "script":
            definition, found = script_codec.decode(resource, own, ctx)
        else:
            found = [i for i in report_codec.decode(resource, own, ctx)[2] if i.severity == "error"]
        issues += found
        found_issues += failures.file_issues(resources, found, resource)
        parsed.append(Decoded(resource, resource.code, definition, []))
    cross = _cross_check(parsed, files)
    issues += cross
    found_issues += failures.file_issues(resources, cross)
    for resource in resources:
        if resource.kind in _PROJECTION_TABLES and (resource.kind, resource.code) not in inherited:
            _require_own_code(
                session, resource, table[(resource.kind, resource.code)], row.tenant_id, space.id
            )
    tables = {table[("table", r.code)] for r in resources if r.kind == "table"}
    for code, flow in workflows.items():
        checked = _check_workflow(session, space, code, flow, tables)
        issues += checked
        owner = next(r for r in resources if (r.kind, r.code) == ("workflow", code))
        found_issues += failures.file_issues(resources, checked, owner)
    if any(i.severity == "error" for i in issues):
        raise _failed("编译失败：", found_issues, with_path=True)
    changed = [
        code
        for code, flow in workflows.items()
        if _workflow_changed(session, table[("workflow", code)], flow)
    ]
    if changed and not principal.is_admin:
        raise DeploymentFailedError(
            f"这次部署要发布工作流，需要平台管理员发起。工作流：{listing(changed)}"
        )

    gone: dict[str, None] = {}
    for code, draft in decoded.items():
        if (
            row.kind != "refresh"
            and isinstance(draft, DatasetCollectionDraft)
            and ("dataset", code) not in inherited
        ):
            gone |= row_policy_gone(session, draft.id, {t.id: t for t in draft.tables})
    blocked = row_policy.table_blockers(session, principal, gone, lock=False)
    if blocked:
        raise DeploymentFailedError(f"编译失败：{blocked}")
    previous = _previous(session, env).get("datasets", {})
    live = _previous(session, ensure_environment(session, repo)).get("datasets", {})
    datasets: dict[str, Any] = {}

    for code, draft in decoded.items():
        assert isinstance(draft, DatasetCollectionDraft)
        if ("dataset", code) in inherited:
            datasets[draft.id] = {**live[draft.id], "job": None, "inherited": True}
            continue
        fingerprint = _dataset_fingerprint(draft)
        prior = previous.get(draft.id)
        record_row = session.get(DatasetCollection, draft.id)

        published = (
            prior is not None
            and record_row is not None
            and record_row.published_revision == prior.get("revision")
        )
        if row.kind == "refresh" and not published:
            raise DeploymentFailedError(f"数据集 {code} 还没有上线过，不能只刷新数据")

        keep = published and (row.kind == "refresh" or prior.get("fingerprint") == fingerprint)
        datasets[draft.id] = {
            "fingerprint": fingerprint,
            "revision": prior["revision"] if keep and prior else None,
            "job": None,
        }
    row.state = {
        **row.state,
        "datasets": datasets,
        "models": {},
        "row_policy_gone": sorted(gone),
    }
    _log(
        row,
        f"编译通过：{sum(r.kind == 'table' for r in resources)} 张表资产、"
        f"{len(datasets)} 个数据集、{sum(r.kind == 'model' for r in resources)} 个模型、"
        f"{sum(r.kind in _REPORT_ORDER for r in resources)} 个报表",
    )
    row.phase = "build"


def row_policy_gone(
    session: Session, instance: str, entries: dict[str, Any] | None
) -> dict[str, None]:

    if entries is None:
        return dict.fromkeys(
            session.scalars(
                select(TableAsset.id)
                .where(
                    TableAsset.owner_dataset_id == instance,
                    TableAsset.origin == "dataset_internal",
                )
                .order_by(TableAsset.id)
            )
        )
    kept = {
        internal_asset_id(instance, key)
        for key, entry in entries.items()
        if entry.storage_mode == "materialized"
    }
    return dict.fromkeys(sorted(published_assets(session, instance) - kept))


def _table_key_issues(session: Session, resource: Resource, spec: DatasetSpec) -> list[Issue]:

    if not spec.primary_key:
        return []
    with every_environment(session):
        if not repository.dataset_exists(session, spec.id):
            return []
        live = repository.get_dataset(session, spec.id)
        message = sync.key_change_problem(
            session, live, list(spec.primary_key), Path(get_settings().data_root)
        )
    return [] if message is None else [Issue(resource.file(table_codec.MANIFEST), message)]


def _check_workflow(
    session: Session, space: Space, code: str, flow: WorkflowDefinition, tables: set[str]
) -> list[Issue]:

    path = f"{code}/workflow.yaml"
    issues: list[Issue] = []
    try:
        flow_graph.require_complete(flow_graph.build(flow_graph.normalize(flow.spec)))
    except AppError as error:
        issues.append(Issue(path, error.message))
    try:
        credential_store.authorize(
            session, credential_store.referenced(flow.spec.model_dump_json()), space.id
        )
    except AppError as error:
        issues.append(Issue(path, error.message))
    for node in flow.spec.nodes:
        if node.kind != "land":
            continue
        config = LandConfig.model_validate(node.config)
        if config.new_table is not None:
            issues.append(
                Issue(path, f"落地节点「{node.label}」要先把目标表写成仓库里的表资产，再选它")
            )
            continue
        if config.add_columns:
            issues.append(
                Issue(
                    path,
                    f"落地节点「{node.label}」不能在运行时给表加列：到表资产的 table.yaml 里加",
                )
            )
        if not config.dataset_id or config.dataset_id in tables:
            continue
        target = session.get(TableAsset, config.dataset_id)
        if (
            target is None
            or target.origin != "shared"
            or (target.space_id is not None and target.space_id != space.id)
        ):
            issues.append(
                Issue(
                    path,
                    f"落地节点「{node.label}」的目标表 {config.dataset_id} 不在仓库里，"
                    "也不是这个空间能写的共享表",
                )
            )
    return issues


def _workflow_changed(session: Session, code: str, flow: WorkflowDefinition) -> bool:

    live = session.get(Workflow, code)
    if live is None or live.published_version is None or live.schedule != flow.schedule:
        return True
    graph = flows.get_version(session, code, live.published_version).graph
    return graph != flow.spec.model_dump(mode="json")


def authorize_warehouse(
    session: Session,
    principal: Principal,
    space_id: str,
    draft: SemanticModelDraft,
    *,
    resolved: bool = True,
) -> None:

    tables: dict[str, set[tuple[str, str]]] = {}
    sqls: dict[str, list[str]] = {}
    bindings = (
        models.warehouse_bindings(session, draft) if resolved else list(draft.bindings.values())
    )
    for binding in bindings:
        if binding.registration_id:
            wanted = tables.setdefault(binding.registration_id, set())
            if binding.table is not None:
                wanted.add((binding.schema_name, binding.table))
            elif binding.sql is not None:
                sqls.setdefault(binding.registration_id, []).append(binding.sql)
    for registration_id, wanted in tables.items():
        source = space_connections.require_tables(
            session, principal, space_id, registration_id, wanted
        )
        for sql in sqls.get(registration_id, []):
            space_connections.require_sql(session, principal, space_id, registration_id, sql)
        bind_credential_use(session, principal, approved_reference=source.space_id != space_id)


def _require_own_code(
    session: Session,
    resource: Resource,
    instance: str,
    tenant_id: str,
    space_id: str,
    *,
    lock: bool = False,
) -> None:

    table, kind = _PROJECTION_TABLES[resource.kind]
    if lock:
        session.execute(
            text("SELECT pg_advisory_xact_lock(hashtext(:k))"), {"k": f"{table}:{instance}"}
        )

    owner = (
        session.connection()
        .execute(text(f"SELECT tenant_id, space_id FROM {table} WHERE id = :id"), {"id": instance})
        .first()
    )
    if owner is not None and (owner.tenant_id != tenant_id or owner.space_id != space_id):
        raise DeploymentFailedError(
            f"{kind}编码 {resource.code} 刚被另一个空间同时部署占用了，"
            "请重新部署（会自动换用本空间的编号）"
        )


def _build(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    space: Space,
    principal: Principal,
) -> None:
    datasets = dict(row.state["datasets"])
    planned: dict[str, _Planned] = {}

    unchanged: dict[str, DatasetCollectionDraft] = {}

    rebuilt: dict[str, set[str]] = {}
    scheduled = row.state.get("trigger") == "schedule"
    if row.kind == "refresh" and not scheduled:
        _require_dataset_action(session, principal, space.id, "run")
    store = service._store(repo)
    files = _files(store, row.commit_sha)
    resources, _issues = _discover(env, files)
    ctx = _context(session, env, space.id, resources, row.state)
    production = env.name == PRODUCTION and env.change_id is None
    for resource in resources:
        if resource.kind == "table" and production:
            _seed_table(session, row, env, repo, ctx, resource, files, principal)
    for resource in resources:
        if resource.kind != "dataset":
            continue
        instance = ctx.instance("dataset", resource.code)
        if datasets[instance].get("inherited"):
            continue
        if row.kind == "refresh":
            draft, _found = dataset_codec.decode(resource, files_of(resource, files), ctx)
            assert draft is not None
            planned[instance] = _Planned(draft, refresh=True)
            rebuilt[instance] = {t.id for t in draft.tables if t.storage_mode == "materialized"}
            continue
        if datasets[instance]["revision"] is not None:
            same, _found = dataset_codec.decode(resource, files_of(resource, files), ctx)
            if same is not None:
                unchanged[instance] = same
            continue
        draft, _found = dataset_codec.decode(resource, files_of(resource, files), ctx)
        assert draft is not None

        seeds = _seed(session, repo, resource, files) if production else []
        plans = _check_publish(session, principal, space, instance, draft, seeds)
        rebuilt[instance] = {p.table_id for p in plans if p.data is None}

        recycle.revive(session, "collection", instance, row.tenant_id)
        existing = session.get(DatasetCollection, instance)
        saved = collections.save_draft(
            session, draft, expected_revision=existing.draft_revision if existing else 0
        )
        projected = session.get(DatasetCollection, instance)
        assert projected is not None
        projected.environment_id = _env_column(env)
        if existing is None:
            projected.code_managed = True
        datasets[instance] = {**datasets[instance], "revision": saved.draft_revision}
        planned[instance] = _Planned(draft, refresh=False, seeds=seeds)

    from modules.tasks import graph

    changing = {
        internal_asset_id(instance, table_id)
        for instance, tables in rebuilt.items()
        for table_id in tables
    }
    follow = graph.followers({i: p.draft for i, p in planned.items()}, unchanged, changing)
    for instance, tables in follow.items():
        _check_publish(session, principal, space, instance, unchanged[instance], [], moved=tables)
        planned[instance] = _Planned(unchanged[instance], refresh=False)
    if follow:
        _log(
            row,
            "上游这次重算了它们读的表，读它的数据集跟着构建："
            + "，".join(f"{i}（{'、'.join(sorted(t))}）" for i, t in follow.items()),
        )
    ups, cycles = graph.untangle({instance: plan.draft for instance, plan in planned.items()})
    for cycle in cycles:
        _log(
            row,
            f"数据集之间的依赖成环：{' ↔ '.join(cycle)}：排不出先后，这几个数据集照原来的做法"
            "同时构建、各自读对方线上的那一版",
        )
    trigger = "schedule" if scheduled else "manual"
    for instance, plan in planned.items():
        if ups[instance]:
            datasets[instance] = {
                **datasets[instance],
                "after": ups[instance],
                "waiting": {
                    "refresh": plan.refresh,
                    "trigger": trigger,
                    "job_id": str(uuid.uuid4()),
                    "definition": plan.draft.model_dump(mode="json"),
                    "seeds": [_seed_key(seed) for seed in plan.seeds],
                },
            }
            continue
        job = _enqueue_build(
            session,
            row,
            principal,
            instance,
            plan.draft,
            refresh=plan.refresh,
            trigger=trigger,
            revision=datasets[instance]["revision"],
        )
        if job is None:
            continue
        for seed in plan.seeds:
            seed.job_id = job.id
        datasets[instance] = {**datasets[instance], "job": job.id}
    row.state = {**row.state, "datasets": datasets}
    building = [code for code, item in datasets.items() if item["job"]]
    waiting = [
        f"{code}（等 {', '.join(item['after'])}）"
        for code, item in datasets.items()
        if item.get("waiting")
    ]
    message = (
        f"开始构建：{', '.join(building)}"
        if building or waiting
        else "数据集都没有变化，沿用已上线的数据"
    )
    if waiting:
        message += f"；等上游这次构建完再构建：{', '.join(waiting)}"
    _log(row, message)
    row.phase = "wait_builds"


def _check_publish(
    session: Session,
    principal: Principal,
    space: Space,
    instance: str,
    draft: DatasetCollectionDraft,
    seeds: list[FactoryImportSeed],
    *,
    moved: set[str] | None = None,
) -> list[TablePlan]:

    reads = draft.model_copy(
        update={"tables": [t for t in draft.tables if t.id not in {s.table_id for s in seeds}]}
    )
    base = collection_snapshots.base_for(session, instance, kind="publish", revision=0)

    gone = collections.unreachable_sources(session, draft)
    plans = plan_build(
        draft,
        kind="publish",
        base=base,
        requested=None,
        unreachable=gone,
        seeded={s.table_id for s in seeds},
        moved=moved,
    )
    reads = source_reads(reads, plans, unreachable=gone)

    if not collection_execution.copy_only(seeds, reads):
        _require_dataset_action(session, principal, space.id, "publish")

    collection_execution.authorize_sources(session, principal, reads, raw=True)
    return plans


@dataclass
class _Planned:
    draft: DatasetCollectionDraft
    refresh: bool
    seeds: list[FactoryImportSeed] = field(default_factory=list)


def _enqueue_build(
    session: Session,
    row: CodeDeployment,
    principal: Principal,
    instance: str,
    draft: DatasetCollectionDraft,
    *,
    refresh: bool,
    trigger: str,
    revision: int | None,
    pins: dict[str, str] | None = None,
    job_id: str | None = None,
) -> CollectionJob | None:

    if refresh:
        try:
            job = collection_jobs.enqueue_refresh(
                session,
                collection_id=instance,
                actor_id=row.created_by,
                trigger="schedule" if trigger == "schedule" else "manual",
                tables=None,
                pins=pins,
                deployment_id=row.id,
            )
        except ConflictError:
            return None
        job.deployment_id = row.id
    else:
        job = collection_jobs.enqueue(
            session,
            collection_id=instance,
            kind="publish",
            actor_id=row.created_by,
            definition=draft,
            revision=revision,
            deployment_id=row.id,
            pins=pins,
            job_id=job_id,
        )
    collection_execution.record_identity(session, principal, job)
    return job


def _release_waiting(
    session: Session, row: CodeDeployment, principal: Principal, statuses: dict[str, Any]
) -> bool:

    datasets = dict(row.state["datasets"])
    pending = False
    for instance, item in list(datasets.items()):
        waiting = item.get("waiting")
        if not waiting:
            continue
        pending = True
        if any(
            datasets[up].get("waiting") or (datasets[up]["job"] and statuses.get(up) != "success")
            for up in item["after"]
        ):
            continue
        draft = DatasetCollectionDraft.model_validate(waiting["definition"])
        pins = _staged_pins(session, datasets, item["after"], draft)
        _claim_seeds(session, waiting.get("seeds") or [], str(waiting.get("job_id")))
        job = _enqueue_build(
            session,
            row,
            principal,
            instance,
            draft,
            refresh=bool(waiting["refresh"]),
            trigger=str(waiting["trigger"]),
            revision=item.get("revision"),
            pins=pins,
            job_id=waiting.get("job_id"),
        )
        released = {k: v for k, v in item.items() if k not in ("waiting", "after")}
        datasets[instance] = {**released, "job": job.id if job else None}
        _log(
            row,
            f"上游 {', '.join(item['after'])} 这次的构建已完成，开始构建 {instance}"
            "（读上游这次构建出的版本）"
            if job
            else f"{instance} 没有要生成数据的表，沿用已上线的数据",
        )
    row.state = {**row.state, "datasets": datasets}
    return pending


def _seed_key(seed: FactoryImportSeed) -> list[str]:
    return [seed.repo_id, seed.kind, seed.code, seed.table_id, seed.import_id]


def _claim_seeds(session: Session, keys: list[list[str]], job_id: str) -> None:

    for repo_id, kind, code, table_id, import_id in keys:
        seed = session.scalar(
            select(FactoryImportSeed)
            .where(
                FactoryImportSeed.repo_id == repo_id,
                FactoryImportSeed.kind == kind,
                FactoryImportSeed.code == code,
                FactoryImportSeed.table_id == table_id,
                FactoryImportSeed.import_id == import_id,
            )
            .with_for_update()
        )
        taken = seed is None or seed.used_at is not None or seed.staged
        if not taken and seed is not None and seed.job_id and seed.job_id != job_id:
            other = session.get(CollectionJob, seed.job_id) or session.get(LandingJob, seed.job_id)
            taken = other is not None and other.status in ("queued", "running")
        if taken:
            raise DeploymentFailedError(
                f"等上游构建期间，{code} 的表 {table_id} 的导入数据被别处用掉了或丢弃了，请重新部署"
            )
        assert seed is not None
        seed.job_id = job_id


def _staged_pins(
    session: Session, datasets: dict[str, Any], ups: list[str], draft: DatasetCollectionDraft
) -> dict[str, str]:

    from modules.tasks import graph

    reads = graph.reads(draft)
    pins: dict[str, str] = {}
    for up in ups:
        job_id = datasets[up]["job"]
        if not job_id:
            continue
        job = session.get(CollectionJob, job_id)
        snapshot = (
            session.get(CollectionSnapshot, job.snapshot_id) if job and job.snapshot_id else None
        )
        if job is None or snapshot is None or snapshot.status != "staged":
            raise DeploymentFailedError(f"上游数据集 {up} 这次构建出的数据版本已失效，请重新部署")
        built = {t["asset_id"]: t["version_id"] for t in (snapshot.tables or {}).values()}
        produced = graph.produces(up, DatasetCollectionDraft.model_validate(job.definition))
        for asset in sorted(reads & set(produced)):
            if asset not in built:
                raise DeploymentFailedError(
                    f"上游数据集 {up} 这次构建里没有表资产 {asset} 的数据，下游没法读这次的版本"
                )
            pins[asset] = str(built[asset])
    return pins


def _require_dataset_action(
    session: Session, principal: Principal, space_id: str, action: str
) -> None:

    try:
        collection_execution.require_dataset_action(session, principal, space_id, action)
    except ForbiddenError as error:
        raise DeploymentFailedError(error.message) from None


def _seed(
    session: Session, repo: CodeRepo, resource: Resource, files: dict[str, str]
) -> list[FactoryImportSeed]:

    from modules.codebase.migration import fingerprint

    seeds = session.scalars(
        select(FactoryImportSeed).where(
            FactoryImportSeed.repo_id == repo.id,
            FactoryImportSeed.kind == resource.kind,
            FactoryImportSeed.code == resource.code,
            FactoryImportSeed.staged.is_(False),
            FactoryImportSeed.used_at.is_(None),
        )
    ).all()
    if not seeds or any(s.fingerprint != fingerprint(files_of(resource, files)) for s in seeds):
        return []

    claimed = {s.job_id for s in seeds if s.job_id}
    for job_id in claimed:
        job = session.get(CollectionJob, job_id) or session.get(LandingJob, job_id)
        if job is not None and job.status in ("queued", "running"):
            return []
    return list(seeds)


def _seed_table(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    ctx: Context,
    resource: Resource,
    files: dict[str, str],
    principal: Principal,
) -> None:

    seeds = _seed(session, repo, resource, files)
    if not seeds:
        return
    instance = ctx.instance("table", resource.code)
    current = session.scalar(
        select(DataVersion.version_id).where(
            DataVersion.source_id == instance, DataVersion.is_current.is_(True)
        )
    )
    if current is not None:
        live = _files(service._store(repo), env.deployed_commit) if env.deployed_commit else {}
        if not principal.is_admin or files_of(resource, live) == files_of(resource, files):
            return
    spec, issues = table_codec.decode(resource, files_of(resource, files), ctx)
    if spec is None:
        raise _failed(
            f"表资产 {resource.code}：", failures.file_issues([resource], issues, resource)
        )
    _upsert_table(session, spec, row.tenant_id, env)
    data = seeds[0].file

    session.commit()
    data_root = get_settings().data_root
    path = Path(data_root) / "_import" / f"{uuid.uuid4().hex}.parquet"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    factory = sessionmaker(bind=session.get_bind(), info={"tenant_id": row.tenant_id})
    try:
        outcome = sync.land_parquet(
            spec=spec, path=path, session_factory=factory, data_root=data_root
        )
    finally:
        path.unlink(missing_ok=True)
    if outcome.status != "success":
        raise DeploymentFailedError(f"表资产 {resource.code} 的导入数据落不进去：{outcome.error}")
    seed = seeds[0]
    seed.used_at, seed.used_version, seed.file = datetime.now(timezone.utc), outcome.version_id, b""
    add_for_seeds(
        session,
        [seed],
        kind="data_applied",
        event_key=f"data:{row.id}:{resource.code}",
        ref_id=row.id,
    )
    _log(row, f"表资产 {resource.code}：用迁移包里的数据落了一版（{outcome.rows_written} 行）")


def _wait_builds(session: Session, row: CodeDeployment, principal: Principal) -> None:
    jobs = {code: item["job"] for code, item in row.state["datasets"].items() if item["job"]}
    statuses = {
        code: session.scalar(select(CollectionJob.status).where(CollectionJob.id == job_id))
        for code, job_id in jobs.items()
    }
    failed = {
        code: status for code, status in statuses.items() if status in ("failed", "cancelled")
    }
    if failed:
        errors = []
        for code in failed:
            job = session.get(CollectionJob, jobs[code])
            errors.append(
                CodeFailureIssue(
                    resource_kind="dataset",
                    resource_code=code,
                    message=(job.error if job else None) or failed[code],
                )
            )
        raise DeploymentFailedError(
            failures.summary(
                "数据集构建失败：", [f"{i.resource_code}：{i.message}" for i in errors]
            ),
            params={"issues": failures.dump(errors)},
        )
    if _release_waiting(session, row, principal, statuses):
        return
    if all(status == "success" for status in statuses.values()):
        _log(row, "构建完成，等待查询副本就绪")
        row.state = {**row.state, "replicas_since": datetime.now(timezone.utc).isoformat()}
        row.phase = "replicas"


def _staged_versions(session: Session, row: CodeDeployment) -> list[tuple[str, str]]:
    out = []
    for item in row.state["datasets"].values():
        if not item["job"]:
            continue
        job = session.get(CollectionJob, item["job"])
        snapshot = (
            session.get(CollectionSnapshot, job.snapshot_id) if job and job.snapshot_id else None
        )
        if snapshot is None or snapshot.status != "staged":
            raise DeploymentFailedError("构建出的数据版本已失效，请重新部署")
        out += [(t["asset_id"], t["version_id"]) for t in snapshot.tables.values()]
    return out


def _replicas(session: Session, row: CodeDeployment) -> None:
    pending = [
        pair
        for pair in _staged_versions(session, row)
        if not (publication := session.get(CubeSnapshotPublication, pair)) or not publication.tables
    ]
    if not pending:
        row.phase = "models"
        return
    reasons = sorted({reason for pair in pending if (reason := analytical_snapshot.waiting(*pair))})
    if reasons and row.log[-1]["message"] != (message := "查询副本在等：" + "；".join(reasons)):
        _log(row, message)
    since = datetime.fromisoformat(row.state["replicas_since"])
    if datetime.now(timezone.utc) - since > REPLICA_TIMEOUT:
        raise DeploymentFailedError(
            "查询副本迟迟没有就绪，请检查分析库后重新部署"
            + (f"（{'；'.join(reasons)}）" if reasons else "")
        )


def _is_direct(session: Session, collection_id: str, revision: int, table_id: str) -> bool:

    stored = session.get(CollectionRevision, (collection_id, revision))
    raw = next(
        (
            t
            for t in (stored.definition if stored else {}).get("tables", [])
            if t.get("id") == table_id
        ),
        None,
    )
    return raw is not None and DatasetTableEntry.model_validate(raw).direct


def _pinned_version(
    session: Session, row: CodeDeployment, collection_id: str, table_id: str
) -> str | None:

    item = row.state["datasets"].get(collection_id)
    if item is None:
        raise DeploymentFailedError(f"模型引用的数据集 {collection_id} 不在这次部署里")
    if _is_direct(session, collection_id, int(item["revision"]), table_id):
        return None
    if item["job"]:
        job = session.get(CollectionJob, item["job"])
        snapshot = (
            session.get(CollectionSnapshot, job.snapshot_id) if job and job.snapshot_id else None
        )
        if snapshot is not None and table_id in snapshot.tables:
            return str(snapshot.tables[table_id]["version_id"])
    found = collection_snapshots.resolve_table(
        session, collection_id, int(item["revision"]), table_id
    )
    if found is None:
        collection = session.get(DatasetCollection, collection_id)
        asset = session.get(TableAsset, internal_asset_id(collection_id, table_id))
        dataset_name = (
            str((collection.draft or {}).get("name") or collection_id)
            if collection
            else collection_id
        )
        table_name = asset.name if asset is not None else table_id
        raise DeploymentFailedError(
            f"模型用到的数据集「{dataset_name}」的表「{table_name}」"
            f"在第 {item['revision']} 版定义下还没有构建出数据："
            "先在数据工厂里构建这个数据集（定义改过的要重新构建），"
            f"或在模型里把这张表换成有数据的表（{collection_id}.{table_id}）"
        )
    return found[1]


ACCESS_POLICY_FLAG = "access_policy_keeps_security_context"


def _cube_versions(session: Session, settings: Settings) -> list[str]:

    urls = cluster.query_urls(session, settings.cube_urls)
    return sorted({cluster.instance_version(session, url) for url in urls})


def _model_key(
    session: Session, draft: SemanticModelDraft, settings: Settings, cube_versions: list[str]
) -> str | None:

    try:
        artifact = models.bind_model(session, draft, settings, strict=True, live_check="skip")
    except AppError:
        return None
    return _fingerprint(
        {
            "artifact": artifact.id,
            "row_policy": draft.row_policy.model_dump(mode="json") if draft.row_policy else None,
            "cube": cube_versions,
            "epoch": COMPILE_EPOCH,
        }
    )


def _same_bindings(existing: SemanticModel | None, draft: SemanticModelDraft) -> bool:

    if existing is None or not existing.published_artifact_id:
        return False
    try:
        old = SemanticModelDraft.model_validate(existing.draft).bindings
    except ValueError:
        return False

    def shape(bindings: dict[str, Any]) -> dict[str, Any]:
        return {k: b.model_dump(mode="json", exclude={"version"}) for k, b in bindings.items()}

    return shape(old) == shape(draft.bindings)


def _models(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    space: Space,
    settings: Settings,
    principal: Principal,
) -> None:
    store = service._store(repo)
    files = _files(store, row.commit_sha)
    resources, _issues = _discover(env, files)
    ctx = _context(session, env, space.id, resources, row.state)
    inherited = _inherited(row.state)
    prepared: dict[str, Any] = {}
    compile_seconds: dict[str, float] = {}
    keys: dict[str, str] = {}
    reused: list[str] = []
    previous = _previous(session, env)
    previous_keys = previous.get("model_keys", {})
    previous_models = previous.get("models", {})
    cube_versions = _cube_versions(session, settings)
    for resource in resources:
        if resource.kind != "model" or ("model", resource.code) in inherited:
            continue
        draft, issues = model_codec.decode(resource, files_of(resource, files), ctx)
        if draft is None:
            raise _failed(
                f"模型 {resource.code}：", failures.file_issues([resource], issues, resource)
            )
        choice = env.row_policies.get(resource.code)
        if choice is None:
            raise DeploymentFailedError(
                row_policy_missing(
                    [resource.code],
                    new=session.get(SemanticModel, draft.id) is None,
                )
            )
        bindings = {
            cube: binding.model_copy(
                update={
                    "version": _pinned_version(
                        session, row, binding.collection_id, binding.table_id
                    )
                }
            )
            if binding.collection_id and binding.table_id
            else binding
            for cube, binding in draft.bindings.items()
        }
        chosen = RowPolicyChoice.model_validate(choice)
        if chosen.view_access:
            old = [v for v in cube_versions if not versions.behavior(v, ACCESS_POLICY_FLAG)]
            if old:
                raise DeploymentFailedError(
                    f"模型 {resource.code} 打开了「按访问组控制视图」，"
                    f"但在线的 Cube 实例里有不支持它的版本：{'、'.join(sorted(set(old)))}。"
                    "请先把 Cube 升到 1.8.31 或以上"
                )
        draft = draft.model_copy(
            update={
                "bindings": bindings,
                "row_policy": chosen,
                "view_groups": (
                    access_groups.view_groups(session, row.tenant_id, space.id, resource.code)
                    if chosen.view_access
                    else None
                ),
            }
        )
        if draft.view_groups is not None:
            nobody = view_access.uncovered(draft.native, draft.view_groups)
            if nobody:
                _log(
                    row,
                    f"提醒：模型 {resource.code} 开了视图与字段权限，但有视图没有任何访问组包含，"
                    "上线后谁都用不了：请在空间设置把它加进访问组，"
                    f"或在模型的数据权限里关掉视图与字段权限。视图：{listing(nobody)}",
                )
        try:
            authorize_warehouse(session, principal, space.id, draft)
        except AppError as error:
            raise DeploymentFailedError(
                f"模型 {resource.code} 用不了数仓：{error.message}"
            ) from None
        existing = session.get(SemanticModel, draft.id)

        same_bindings = _same_bindings(existing, draft)
        key = _model_key(session, draft, settings, cube_versions)
        if key is not None:
            keys[draft.id] = key

        saved = models.save_model(
            session,
            SemanticModelSave(draft=draft, expected_revision=existing.revision if existing else 0),
        )
        projected = session.get(SemanticModel, draft.id)
        assert projected is not None
        projected.environment_id = _env_column(env)
        if existing is None:
            projected.code_managed = True
        prior = previous_models.get(draft.id)
        if key is not None and previous_keys.get(draft.id) == key and prior:
            reused.append(resource.code)
            prepared[draft.id] = {"revision": saved.revision, "validation": prior["validation"]}
            continue
        started = time.perf_counter()
        session.info.pop("warehouse_unverified", None)
        try:
            validation = models.validate_model(
                session,
                draft.id,
                saved.revision,
                settings,
                live_check="tolerate" if same_bindings else "verify",
            )
        except AppError as error:
            found = failures.model_issues(
                resource.code, draft.name, draft.native, failures.of_error(error)
            ) or [
                CodeFailureIssue(
                    resource_kind="model",
                    resource_code=resource.code,
                    resource_name=draft.name,
                    message=error.message,
                )
            ]
            raise DeploymentFailedError(
                failures.summary(
                    f"模型 {resource.code}（{draft.name}）编译失败：", [i.message for i in found]
                ),
                params={"issues": failures.dump(found)},
            ) from None
        compile_seconds[resource.code] = round(time.perf_counter() - started, 3)
        for cube in session.info.pop("warehouse_unverified", []):
            _log(
                row,
                f"模型 {resource.code} 的 {cube}：数仓暂时读不到表结构，"
                "绑定和线上一致，列没核对，沿用上次发布时核对过的结果",
            )
        prepared[draft.id] = {
            "revision": saved.revision,
            "validation": validation.model_dump(mode="json"),
        }
    row.state = {
        **row.state,
        "models": prepared,
        "model_compile": compile_seconds,
        "model_keys": keys,
        "models_reused": reused,
    }
    if reused:
        _log(row, f"这些模型和线上一样，沿用已发布的编译结果：{', '.join(reused)}")
    _log(row, f"模型编译通过：{', '.join(prepared) or '无'}，开始切换")
    row.phase = "switch"


def _folder(
    session: Session, principal: Principal, space: Space, directory: str, *, create: bool = True
) -> str | None:

    parent: str | None = None
    for name in directory.split("/")[:-1]:
        found = session.scalar(
            select(LibraryEntry.id).where(
                LibraryEntry.space_id == space.id,
                LibraryEntry.kind == "folder",
                LibraryEntry.parent_id.is_(None)
                if parent is None
                else LibraryEntry.parent_id == parent,
                LibraryEntry.name == name,
                LibraryEntry.deleted_at.is_(None),
            )
        )
        if found is None and not create:
            break
        if found is None:
            created = report_library.create(
                session,
                principal,
                space.id,
                LibraryCreate(kind="folder", name=name, parent_id=parent),
            )
            found = created.id
        parent = found
    return parent


def _credit_author(session: Session, repo: CodeRepo, rid: str, resource: Resource) -> None:

    entry = session.get(LibraryEntry, rid)
    if entry is None:
        return
    store = service._store(repo)
    manifest = resource.file(MANIFEST_OF[resource.kind])
    merged = session.scalars(
        select(CodeChange)
        .where(
            CodeChange.repo_id == repo.id,
            CodeChange.status == "merged",
            CodeChange.merge_commit.is_not(None),
        )
        .order_by(CodeChange.merged_at.desc())
        .limit(20)
    )
    for change in merged:
        commit = engine.read_commit(store, change.merge_commit or "")
        if not commit.parents:
            continue
        if manifest in engine.files_at(store, commit.sha) and manifest not in engine.files_at(
            store, commit.parents[0]
        ):
            entry.created_by = change.created_by
            return


def _upsert_report(
    session: Session,
    principal: Principal,
    space: Space,
    env: CodeEnvironment,
    rid: str,
    resource: Resource,
    name: str,
    document: ReportDocument,
    note: str,
    placed: str | None,
) -> None:

    row = session.get(LibraryEntry, rid)
    moved = row is None or placed != resource.directory
    if row is None:
        report_library.create(
            session,
            principal,
            space.id,
            LibraryCreate(kind=resource.kind, name=name, document=document),
            identifier=rid,
            environment_id=_env_column(env),
        )
        row = session.get(LibraryEntry, rid)
        assert row is not None
    else:
        row.deleted_at = None
        row.trash_root_id = None
        row.name = name
        row.document = report_library._document(session, principal, row, document)
        row.revision += 1
        row.updated_by = principal.actor_id
        row.updated_at = datetime.now(timezone.utc)
    if moved:
        row.parent_id = _folder(
            session, principal, space, resource.directory, create=env.name == PRODUCTION
        )
    report_library._checkpoint(session, row, principal, note, "publish")
    row.published_version = row.latest_version
    session.flush()


def _upsert_table(
    session: Session, spec: DatasetSpec, tenant_id: str, env: CodeEnvironment
) -> None:

    recycle.revive(session, "table", spec.id, tenant_id)
    existing = session.get(TableAsset, spec.id)
    if existing is not None:
        spec = spec.model_copy(
            update={"folder_id": existing.folder_id, "enabled": existing.enabled}
        )
    record = repository.save_dataset(session, spec)
    record.code_managed = True
    record.environment_id = _env_column(env)
    session.flush()


def _upsert_workflow(
    session: Session,
    principal: Principal,
    space: Space,
    env: CodeEnvironment,
    code: str,
    flow: WorkflowDefinition,
    note: str,
) -> None:

    recycle.revive(session, "workflow", code, space.tenant_id)
    existing = session.get(Workflow, code)
    workflow = flows.save_workflow(
        session,
        workflow_id=code,
        name=flow.name,
        description=flow.description,
        enabled=existing.enabled if existing is not None else True,
        schedule=flow.schedule,
        error_handlers=[h.model_dump(mode="json") for h in flow.error_handlers],
        space_id=space.id,
        folder_id=existing.folder_id if existing is not None else None,
    )
    workflow.tenant_id = space.tenant_id
    workflow.environment_id = _env_column(env)
    workflow.lane = flow.lane
    workflow.timeout_seconds = flow.timeout_seconds
    workflow.code_managed = True
    changed = _workflow_changed(session, code, flow)
    flows.save_draft(session, code, flow.spec, actor_id=principal.actor_id)
    if changed:
        flows.publish(session, code, actor_id=principal.actor_id, note=note)
    session.flush()


def retire_report(session: Session, entry: LibraryEntry, now: datetime) -> None:

    entry.deleted_at, entry.trash_root_id = now, entry.id
    version_references.release(session, kind="report", owner_id=entry.id)


def _newer_applied(
    session: Session, row: CodeDeployment, env: CodeEnvironment, repo: CodeRepo
) -> set[tuple[str, str]]:

    if env.name != PRODUCTION or env.change_id is not None or row.state.get("pinned"):
        return set()
    store = service._store(repo)
    found: set[tuple[str, str]] = set()
    for apply in session.scalars(
        select(CodeApply).where(
            CodeApply.repo_id == repo.id,
            CodeApply.state == "applied",
            CodeApply.candidate_commit.is_not(None),
        )
    ):
        commit = str(apply.candidate_commit)
        if commit == row.commit_sha or engine.is_ancestor(store, commit, row.commit_sha):
            continue
        found |= {(str(r["kind"]), str(r["code"])) for r in apply.resources}
    return {key for key in found if key[0] in _REPORT_ORDER}


def _apply_of(session: Session, row: CodeDeployment) -> CodeApply | None:

    apply_id = (row.state or {}).get("apply_id")
    if not apply_id:
        return None
    return session.scalar(
        select(CodeApply)
        .where(CodeApply.id == apply_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _advance_main(
    session: Session, row: CodeDeployment, repo: CodeRepo, principal: Principal
) -> tuple[CodeApply | None, str]:

    from modules.codebase import applying

    apply = _apply_of(session, row)
    if apply is None:
        return None, row.commit_sha
    assert apply.candidate_commit is not None
    main = service._ref(session, repo, service.MAIN)
    target = apply.candidate_commit
    if main.commit_sha != apply.base_commit:
        moved = applying.rebase(
            service._store(repo),
            apply.base_commit,
            target,
            main.commit_sha,
            reports_only=True,
        )
        if moved is None:
            raise StaleApplyError(applying.STALE_MESSAGE)
        _log(row, f"上线期间主线前进到 {main.commit_sha[:8]}（只有报表应用），叠上去再切换")
        apply.base_commit, apply.candidate_commit, target = main.commit_sha, moved, moved
    service._move_ref(session, repo, main, target, principal)
    return apply, target


def _changed_models(row: CodeDeployment, apply: CodeApply) -> list[str]:

    table = _instance_table(row.state)

    def instance(code: str) -> str:
        return table.get(("model", code)) or instances.instance_id(row.tenant_id, PRODUCTION, code)

    reused = {instance(code) for code in row.state.get("models_reused") or []}
    out = [instance(str(r["code"])) for r in apply.resources if r["kind"] == "model"]
    out += [mid for mid in (row.state.get("models") or {}) if mid not in reused and mid not in out]
    return sorted(out)


def _lock_downstream(
    session: Session, row: CodeDeployment, env: CodeEnvironment, apply: CodeApply | None
) -> dict[str, PublishedSemanticModel | None]:

    from modules.codebase import applying

    if apply is None:
        return {}
    out: dict[str, PublishedSemanticModel | None] = {}
    for instance in _changed_models(row, apply):
        session.execute(
            select(SemanticModel.id).where(SemanticModel.id == instance).with_for_update()
        )
        out[instance] = applying._live_model(session, instance)
    return out


def _recheck_downstream(
    session: Session,
    row: CodeDeployment,
    repo: CodeRepo,
    space: Space,
    principal: Principal,
    apply: CodeApply | None,
    target: str,
    before: dict[str, PublishedSemanticModel | None],
) -> None:

    from modules.codebase import applying, impact, validation
    from modules.governance import spaces

    if not before:
        return
    cache: dict[str, PublishedSemanticModel | None] = {}

    def lookup(models: dict[str, PublishedSemanticModel | None]):  # type: ignore[no-untyped-def]
        def published(mid: str) -> PublishedSemanticModel | None:
            if mid in models:
                return models[mid]
            if mid not in cache:
                cache[mid] = applying._live_model(session, mid)
            return cache[mid]

        return published

    assert apply is not None
    store = service._store(repo)
    old_files, new_files = _files(store, apply.base_commit), _files(store, target)
    after: dict[str, PublishedSemanticModel | None] = {}
    codes = {
        rid: code for (kind, code), rid in _instance_table(row.state).items() if kind == "model"
    }
    for mid in before:
        code = codes.get(mid) or INSTANCE_SUFFIX.sub("", mid)
        dirs = [
            next((r.directory for r in discover(t)[0] if (r.kind, r.code) == ("model", code)), None)
            for t in (old_files, new_files)
        ]
        old_draft = applying._model_native(session, repo, old_files, dirs[0])
        new_draft = applying._model_native(session, repo, new_files, dirs[1])
        derived = impact.after_change(
            before[mid],
            old_draft.native if old_draft is not None else None,
            new_draft.native if new_draft is not None else None,
        )
        after[mid] = impact.both(derived, applying._live_model(session, mid))
    visible = spaces.reachable_ids(session, principal)
    seen: list[str] = []
    hidden = 0
    for use in impact.reports_using(session, row.tenant_id, list(before)):
        if use.space_id == space.id:
            continue
        entry = session.get(LibraryEntry, use.id)
        doc = (entry.document if entry is not None else None) or {}

        def run(models, use=use, doc=doc):  # type: ignore[no-untyped-def]
            return validation.check_document(use.kind, use.id, use.name, doc, lookup(models))

        old = {p.problem_id for p in run(before)}
        new = [p for p in run(after) if p.problem_id not in old]
        if not new:
            continue
        if use.space_id in visible:
            seen.append(f"{use.name}（{new[0].message}）")
        else:
            hidden += 1
    if seen or hidden:
        raise DeploymentFailedError(
            "上线前重新核对：别的空间里有报表会被这次改动弄坏，没有上线"
            + (f"：{'；'.join(seen[:5])}" + ("等" if len(seen) > 5 else "") if seen else "")
            + (f"；另有 {hidden} 份在你看不到的空间里" if hidden else "")
        )


def _switch(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    space: Space,
    principal: Principal,
) -> None:

    session.execute(select(Space.id).where(Space.id == space.id).with_for_update(key_share=True))

    session.execute(
        select(CodeEnvironment.id).where(CodeEnvironment.id == env.id).with_for_update()
    )

    blocked = row_policy.table_blockers(
        session, principal, dict.fromkeys(row.state.get("row_policy_gone") or [])
    )
    if blocked:
        raise DeploymentFailedError(blocked)
    apply, target = _advance_main(session, row, repo, principal)
    newer = _newer_applied(session, row, env, repo)
    downstream = _lock_downstream(session, row, env, apply)
    for item in row.state["datasets"].values():
        if item["job"]:
            collection_builds.promote_staged(session, item["job"])
    for code, item in row.state.get("models", {}).items():
        models.apply_publication(
            session,
            code,
            int(item["revision"]),
            SemanticModelValidation.model_validate(item["validation"]),
        )
    session.flush()
    _recheck_downstream(session, row, repo, space, principal, apply, target, downstream)
    store = service._store(repo)
    files = _files(store, row.commit_sha)
    resources, _issues = _discover(env, files)
    ctx = _context(session, env, space.id, resources, row.state)
    ctx.published_model = lambda code: _published_model(
        session, space.id, ctx.instance("model", code)
    )

    inherited = _inherited(row.state)
    own = [r for r in resources if (r.kind, r.code) not in inherited]
    for resource in own:
        if resource.kind in _PROJECTION_TABLES:
            _require_own_code(
                session,
                resource,
                ctx.instance(resource.kind, resource.code),
                row.tenant_id,
                space.id,
                lock=True,
            )

    for resource in (r for r in own if r.kind == "table"):
        spec, issues = table_codec.decode(resource, files_of(resource, files), ctx)
        if spec is None:
            raise _failed(
                f"表资产 {resource.code}：", failures.file_issues([resource], issues, resource)
            )
        _upsert_table(session, spec, row.tenant_id, env)
    note = f"部署 {row.commit_sha[:8]}"
    ctx.script = script_codec.lookup(resources, files)
    for resource in (r for r in own if r.kind == "workflow"):
        flow, issues = workflow_codec.decode(resource, files_of(resource, files), ctx)
        if flow is None:
            raise _failed(
                f"工作流 {resource.code}：", failures.file_issues([resource], issues, resource)
            )
        _upsert_workflow(
            session, principal, space, env, ctx.instance("workflow", resource.code), flow, note
        )
    placed = _previous(session, env).get("report_dirs", {})
    report_dirs: dict[str, str] = {}
    for resource in sorted(
        (r for r in own if r.kind in _REPORT_ORDER and (r.kind, r.code) not in newer),
        key=lambda r: _REPORT_ORDER[r.kind],
    ):
        rid = ctx.instance(resource.kind, resource.code)
        report_dirs[rid] = resource.directory
        name, document, issues = report_codec.decode(resource, files_of(resource, files), ctx)
        if document is None:
            raise _failed(
                f"报表 {resource.code}：", failures.file_issues([resource], issues, resource)
            )
        fresh = session.get(LibraryEntry, rid) is None
        try:
            _upsert_report(
                session, principal, space, env, rid, resource, name, document, note, placed.get(rid)
            )
        except (AppError, ValidationError) as error:
            raise DeploymentFailedError(
                f"报表 {resource.code}：{getattr(error, 'message', error)}"
            ) from None
        if fresh:
            _credit_author(session, repo, rid, resource)
    keep = _rewrite_newer(
        session, row, env, repo, space, principal, newer, placed, report_dirs, note
    )
    if env.name == PRODUCTION:
        from modules.governance import metric_code

        notes = metric_code.project_tree(
            session,
            principal.actor_id,
            row.tenant_id,
            files,
            lambda code: ctx.instance("model", code),
        )
        if notes:
            _log(row, "指标目录有写错的条目，没有更新：" + "；".join(notes[:10]))
    if row.kind == "deploy":
        try:
            gone = _take_down(
                session,
                principal,
                space,
                env,
                {k: v for k, v in ctx.instances.items() if k not in inherited},
                keep=keep,
            )
        except AppError as error:
            raise DeploymentFailedError(f"下线仓库里删掉的资源失败：{error.message}") from None
        if gone:
            _log(row, "已下线仓库里删掉的资源：" + "、".join(gone))
    row.state = {**row.state, "report_dirs": report_dirs}
    before = env.deployed_commit
    env.deployed_commit = target
    env.deployment_id = row.id
    env.updated_at = datetime.now(timezone.utc)
    if apply is not None:
        apply.state, apply.environment_commit = "applied", target
        apply.finished_at = datetime.now(timezone.utc)

        for resource in apply.resources or []:
            renamed = resource.get("access_renames") if isinstance(resource, dict) else None
            if renamed:
                from modules.governance import access_groups

                changed = access_groups.follow_renames(
                    session,
                    apply.tenant_id,
                    space.id,
                    str(resource["code"]),
                    renamed.get("views") or {},
                    renamed.get("fields") or {},
                    settle=True,
                )
                if changed:
                    record(
                        session,
                        actor=principal,
                        action="data_access_group.follow_rename",
                        resource=str(resource["code"]),
                        detail={"space_id": space.id, "stage": "applied", **changed},
                    )

        from modules.codebase import stash

        stash.clear_applied(
            session, apply.repo_id, apply.created_by, apply.resources, apply.created_at
        )

        from modules.codebase import applying

        applying.settle_draft(session, principal, repo, apply, target)
        record(
            session,
            actor=principal,
            action="code.apply.applied",
            resource=apply.id,
            detail={"base": apply.base_commit, "commit": target, "resources": apply.resources},
        )

    used: list[FactoryImportSeed] = []
    for job_id in [item["job"] for item in row.state["datasets"].values() if item.get("job")]:
        job = session.get(CollectionJob, job_id)
        snapshot = (
            session.get(CollectionSnapshot, job.snapshot_id) if job and job.snapshot_id else None
        )
        if snapshot is not None:
            used += collection_builds.settle_seeds(
                session, job_id, snapshot.tables or {}, str(snapshot.number)
            )
    with best_effort(session, deployment=row.id):
        add_for_seeds(session, used, kind="data_applied", event_key=f"data:{row.id}", ref_id=row.id)
    _log(row, f"已上线提交 {row.commit_sha[:8]}")
    row.status, row.phase, row.finished_at = "succeeded", "done", datetime.now(timezone.utc)
    notices.deployment_finished(session, row, env, repo, apply, since=before)
    record(
        session,
        actor=principal,
        action="code.deployment.succeeded",
        resource=row.id,
        detail={"commit": row.commit_sha},
    )


def report_context(
    session: Session, env: CodeEnvironment, space: Space, repo: CodeRepo, files: dict[str, str]
) -> tuple[list[Resource], Context]:

    resources, _issues = _discover(env, files)
    ctx = _context(session, env, space.id, resources, {"instances": {}})
    ctx.instances = instances.table(
        session, repo.tenant_id, env.name, repo.space_id, resources, files
    )
    ctx.published_model = lambda code: _published_model(
        session, space.id, ctx.instance("model", code)
    )
    return resources, ctx


def _rewrite_newer(
    session: Session,
    row: CodeDeployment,
    env: CodeEnvironment,
    repo: CodeRepo,
    space: Space,
    principal: Principal,
    newer: set[tuple[str, str]],
    placed: dict[str, str],
    report_dirs: dict[str, str],
    note: str,
) -> set[str]:

    if not newer:
        return set()
    head = service._ref(session, repo, service.MAIN).commit_sha
    files = _files(service._store(repo), head)
    resources, ctx = report_context(session, env, space, repo, files)
    keep: set[str] = set()
    names: list[str] = []
    for resource in sorted(
        (r for r in resources if (r.kind, r.code) in newer), key=lambda r: _REPORT_ORDER[r.kind]
    ):
        rid = ctx.instance(resource.kind, resource.code)
        name, document, issues = report_codec.decode(resource, files_of(resource, files), ctx)
        if document is None:
            raise _failed(
                f"报表 {resource.code}（之后应用过）：",
                failures.file_issues([resource], issues, resource),
            )
        fresh = session.get(LibraryEntry, rid) is None
        try:
            _upsert_report(
                session, principal, space, env, rid, resource, name, document, note, placed.get(rid)
            )
        except (AppError, ValidationError) as error:
            raise DeploymentFailedError(
                f"报表「{name}」是在这次发布之后改的，它用到的东西在新模型里对不上："
                f"{getattr(error, 'message', error)}。先改报表，再发布模型"
            ) from None
        if fresh:
            _credit_author(session, repo, rid, resource)
        report_dirs[rid] = resource.directory
        keep.add(rid)
        names.append(name)
    _log(
        row,
        "这些报表在这次部署之后有更新的应用，按最新的写入：" + "、".join(names or ["（已删除）"]),
    )
    return keep


def _take_down(
    session: Session,
    principal: Principal,
    space: Space,
    env: CodeEnvironment,
    table: dict[tuple[str, str], str],
    keep: set[str] | None = None,
) -> list[str]:

    own = {kind: {v for (k, _c), v in table.items() if k == kind} for kind in _PROJECTION_TABLES}
    reports = [v for (k, _c), v in table.items() if k in _REPORT_ORDER]
    if reports:
        session.execute(
            update(LibraryEntry)
            .where(LibraryEntry.id.in_(reports), _own_rows(LibraryEntry.environment_id, env))
            .values(code_managed=True)
        )
    for model, kind in ((SemanticModel, "model"), (DatasetCollection, "dataset")):
        if own[kind]:
            session.execute(
                update(model)
                .where(
                    model.space_id == space.id,
                    model.id.in_(own[kind]),
                    _own_rows(model.environment_id, env),
                )
                .values(code_managed=True)
            )
    gone: list[str] = []
    now = datetime.now(timezone.utc)

    production = env.name == PRODUCTION
    stale = list(
        session.scalars(
            select(LibraryEntry).where(
                LibraryEntry.space_id == space.id,
                LibraryEntry.kind.in_(report_library.CODE_KINDS),
                LibraryEntry.source_file_id.is_(None),
                LibraryEntry.deleted_at.is_(None),
                LibraryEntry.code_managed.is_(True),
                LibraryEntry.id.not_in([*reports, *(keep or ())]),
                _own_rows(LibraryEntry.environment_id, env),
            )
        )
    )
    gone += [f"报表 {entry.name}" for entry in stale]
    if not production:
        _drop_reports(session, env.tenant_id, stale)
    for entry in stale if production else []:
        retire_report(session, entry, now)
    session.flush()
    projections: tuple[tuple[str, Any, str], ...] = (
        ("workflow", Workflow, "工作流"),
        ("model", SemanticModel, "模型"),
        ("collection", DatasetCollection, "数据集"),
        ("table", TableAsset, "表资产"),
    )
    for kind, model, label in projections:
        code_kind = {"collection": "dataset"}.get(kind, kind)
        for identifier in session.scalars(
            select(model.id).where(
                model.space_id == space.id,
                model.code_managed.is_(True),
                _own_rows(model.environment_id, env),
            )
        ).all():
            if identifier not in own[code_kind]:
                (recycle.retire if production else recycle.drop)(
                    session, principal, kind, identifier
                )
                gone.append(f"{label} {identifier}")
    return gone


_STEPS = {
    "compile": lambda s, r, e, repo, sp, st, p: _compile(s, r, e, repo, sp, p),
    "build": lambda s, r, e, repo, sp, st, p: _build(s, r, e, repo, sp, p),
    "wait_builds": lambda s, r, e, repo, sp, st, p: _wait_builds(s, r, p),
    "replicas": lambda s, r, e, repo, sp, st, p: _replicas(s, r),
    "models": lambda s, r, e, repo, sp, st, p: _models(s, r, e, repo, sp, st, p),
    "switch": lambda s, r, e, repo, sp, st, p: _switch(s, r, e, repo, sp, p),
}


def advance(
    factory: sessionmaker[Session],
    settings: Settings,
    deployment_id: str,
    *,
    chain: bool = True,
) -> bool:

    deadline = time.monotonic() + CHAIN_BUDGET_SECONDS
    while True:
        done, moved = _advance_once(factory, settings, deployment_id)
        if done:
            return True
        if not chain or not moved or time.monotonic() >= deadline:
            return False


def _advance_once(
    factory: sessionmaker[Session], settings: Settings, deployment_id: str
) -> tuple[bool, bool]:

    with factory() as session:
        try:
            row, env, repo, space = _load(session, deployment_id)
        except _BusyError:
            return False, False
        if row.status not in ACTIVE:
            return True, False
        if row.status == "queued":
            row.status, row.started_at = "running", datetime.now(timezone.utc)
        try:
            principal = _bind(session, row, space.id)
            phase, entered, started = row.phase, datetime.now(timezone.utc), time.perf_counter()
            _STEPS[row.phase](session, row, env, repo, space, settings, principal)
            _clock(row, phase, entered, time.perf_counter() - started)
            moved = row.phase != phase
            session.commit()
        except Exception as error:  # noqa: BLE001
            session.rollback()
            message = (
                error.message
                if isinstance(error, AppError)
                else failures.unexpected(error, deployment_id)
            )
            if not isinstance(error, AppError):
                logger.exception("code_deployment_step_crashed", deployment=deployment_id)
            _fail(
                factory,
                deployment_id,
                message,
                stale=isinstance(error, StaleApplyError),
                issues=failures.of_error(error),
            )
            return True, False
        done = row.status not in ACTIVE
    if done:
        _catch_up(factory, deployment_id)
    return done, moved


def _fail(
    factory: sessionmaker[Session],
    deployment_id: str,
    message: str,
    *,
    stale: bool = False,
    issues: list[dict[str, Any]] | None = None,
) -> None:
    with factory() as session:
        row = session.get(CodeDeployment, deployment_id, with_for_update=True)
        if row is None or row.status not in ACTIVE:
            return
        session.info["tenant_id"] = row.tenant_id
        apply = _apply_of(session, row)
        if apply is not None and apply.state in ("checked", "queued", "building"):
            apply.state = "stale" if stale else "failed"
            apply.error, apply.finished_at = message[:4000], datetime.now(timezone.utc)
        for item in row.state.get("datasets", {}).values():
            if item.get("job"):
                collection_builds.abandon_staged(session, item["job"])
        _log(row, f"{FAILED_LOG}{message}")
        if issues:
            row.state = {**row.state, "issues": issues}
        row.status, row.error, row.finished_at = (
            "failed",
            message[:4000],
            datetime.now(timezone.utc),
        )
        env = session.get(CodeEnvironment, row.environment_id)
        repo = session.get(CodeRepo, env.repo_id) if env is not None else None
        if env is not None and repo is not None:
            since = env.deployed_commit
            notices.deployment_finished(session, row, env, repo, apply, since=since, error=message)
        session.commit()


def _catch_up(factory: sessionmaker[Session], deployment_id: str) -> None:

    with factory() as session:
        row = session.get(CodeDeployment, deployment_id)
        if row is None or row.kind != "deploy":
            return
        session.info["tenant_id"] = row.tenant_id
        env = session.get(CodeEnvironment, row.environment_id)
        if env is None or not env.auto_deploy:
            return
        repo = session.get(CodeRepo, env.repo_id)
        assert repo is not None
        from modules.codebase import applying

        if applying.dispatch_repo(session, repo) is not None:
            session.commit()
            return
        head = service._ref(session, repo, service.MAIN).commit_sha
        if head not in (env.deployed_commit, row.commit_sha):
            try:
                follow = _enqueue(session, env, head, "deploy", row.created_by)
                follow.state = {
                    "requester": row.state.get("requester") or {},
                    "trigger": "follow",
                }
                session.commit()
            except ConflictError:
                session.rollback()


def sweep(session: Session) -> int:

    active = select(CodeDeployment.id).where(CodeDeployment.status.in_(ACTIVE))
    stale = session.execute(
        update(CollectionSnapshot)
        .where(
            CollectionSnapshot.status == "staged",
            CollectionSnapshot.job_id.in_(
                select(CollectionJob.id).where(
                    CollectionJob.deployment_id.is_not(None),
                    CollectionJob.deployment_id.not_in(active),
                )
            ),
        )
        .values(status="failed", finished_at=func.now())
        .execution_options(synchronize_session=False)
    )
    return int(stale.rowcount or 0)  # type: ignore[attr-defined]


def sweep_previews(session: Session) -> None:

    changes = CodeChange.__table__
    done = select(changes.c.id).where(changes.c.status.in_(("merged", "closed")))
    session.execute(
        update(CollectionJob)
        .where(CollectionJob.change_id.in_(done), CollectionJob.status.in_(("queued", "running")))
        .values(cancel_requested=True)
        .execution_options(synchronize_session=False)
    )
    session.execute(
        update(CollectionSnapshot)
        .where(
            CollectionSnapshot.status == "preview",
            CollectionSnapshot.job_id.in_(
                select(CollectionJob.id).where(CollectionJob.change_id.in_(done))
            ),
        )
        .values(status="cancelled", finished_at=func.now())
        .execution_options(synchronize_session=False)
    )
    session.execute(
        delete(VersionReference)
        .where(VersionReference.kind == "code_change", VersionReference.owner_id.in_(done))
        .execution_options(synchronize_session=False)
    )


STASH_PREVIEW_DAYS = 7


def _orphan_stash_previews(session: Session) -> list[Any]:

    from db.code_models import CodeStash
    from modules.codebase.preview import stash_preview_key

    environments, changes = CodeEnvironment.__table__, CodeChange.__table__
    deployments = CodeDeployment.__table__
    candidates = session.execute(
        select(
            environments.c.id,
            environments.c.tenant_id,
            environments.c.repo_id,
            environments.c.change_id,
        ).where(
            environments.c.change_id.is_not(None),
            ~environments.c.change_id.in_(select(changes.c.id)),
            ~environments.c.id.in_(
                select(deployments.c.environment_id).where(deployments.c.status.in_(ACTIVE))
            ),
        )
    ).all()
    if not candidates:
        return []
    stashes = CodeStash.__table__
    holders = session.execute(
        select(stashes.c.repo_id, stashes.c.user_id).where(
            stashes.c.repo_id.in_({c.repo_id for c in candidates})
        )
    ).all()
    keys = {stash_preview_key(repo_id, user) for repo_id, user in holders}
    return [(c.id, c.tenant_id) for c in candidates if c.change_id not in keys]


def _drop_previews(factory: sessionmaker[Session]) -> None:

    environments, changes = CodeEnvironment.__table__, CodeChange.__table__
    deployments = CodeDeployment.__table__
    idle = datetime.now(timezone.utc) - timedelta(days=STASH_PREVIEW_DAYS)
    with factory() as session:
        stale = session.execute(
            select(environments.c.id, environments.c.tenant_id).where(
                environments.c.change_id.in_(
                    select(changes.c.id).where(changes.c.status.in_(("merged", "closed")))
                )
                | (
                    environments.c.change_id.is_not(None)
                    & ~environments.c.change_id.in_(select(changes.c.id))
                    & ~environments.c.id.in_(
                        select(deployments.c.environment_id).where(deployments.c.created_at > idle)
                    )
                    & (environments.c.created_at < idle)
                )
            )
        ).all()
        stale = [*stale, *_orphan_stash_previews(session)]
    for env_id, tenant_id in stale:
        try:
            with factory() as session:
                session.info["tenant_id"] = tenant_id
                env = session.get(CodeEnvironment, env_id)
                if env is None:
                    continue
                session.execute(
                    update(CodeDeployment)
                    .where(
                        CodeDeployment.environment_id == env.id,
                        CodeDeployment.status.in_((*ACTIVE, "pending")),
                    )
                    .values(status="cancelled", finished_at=datetime.now(timezone.utc))
                )
                operator = Principal(
                    actor_type="user", actor_id="code-preview", role="admin", tenant_id=tenant_id
                )
                _drop_environment(session, operator, env)
                session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("code_preview_environment_drop_failed", environment=env_id)


def tick(factory: sessionmaker[Session], settings: Settings) -> None:

    _drop_previews(factory)
    with factory() as session:
        sweep(session)
        sweep_previews(session)
        ids = list(
            session.scalars(
                select(CodeDeployment.id)
                .where(CodeDeployment.status.in_(ACTIVE))
                .order_by(CodeDeployment.created_at)
            )
        )
        session.commit()
    for deployment_id in ids:
        try:
            advance(factory, settings, deployment_id)
        except Exception:  # noqa: BLE001
            logger.exception("code_deployment_advance_failed", deployment=deployment_id)

    from modules.codebase import applying

    applying.reconcile(factory)
    applying.dispatch(factory)
