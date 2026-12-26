from __future__ import annotations

from dataclasses import replace
from types import SimpleNamespace
from typing import Any, cast

from sqlalchemy import event, or_, select
from sqlalchemy.orm import Session, sessionmaker

from contracts.authorization import ResourceKind
from contracts.errors import AppError, ForbiddenError
from db.models import (
    AppUser,
    CredentialGrant,
    DataConnection,
    DatasetCollection,
    FlowCredential,
    LandingJob,
    TableAsset,
    Workflow,
    WorkflowRun,
)
from db.row_policy_models import RowPolicy
from db.space_models import Space, SpaceMember
from modules.governance.authorization import (
    acts_as_owner,
    explain_resource,
    require_capability,
    require_controlled_inheritance,
    require_controlled_space,
    require_resource,
)
from modules.governance.tokens import Principal
from modules.governance.users import live_state, require_enabled


def _principal(session: Session, run: WorkflowRun) -> Principal:
    if run.actor_type != "user":
        raise ForbiddenError("工作流执行缺少受信用户身份")
    require_enabled(session, run.actor_id)
    state = live_state(session, run.actor_id)
    registered = session.get(AppUser, run.actor_id, populate_existing=True)
    if registered is not None and registered.tenant_id != run.tenant_id:
        raise ForbiddenError("工作流执行身份与租户不匹配")

    role = state[0] if state is not None else run.actor_role
    if role != "admin":
        raise ForbiddenError("工作流运行仍需当前平台管理员身份")
    return Principal(actor_type="user", actor_id=run.actor_id, role=role, tenant_id=run.tenant_id)


ROW_POLICY_TABLE_LOCKED = (
    "这张表是行权限的权限表：改它的数据需要「管理行权限」权限，请到行权限页面维护"
)


def require_row_policy_table_manage(
    session: Session, principal: Principal, table_id: str, tenant_id: str
) -> bool:

    spaces = list(
        session.scalars(
            select(RowPolicy.space_id)
            .where(RowPolicy.tenant_id == tenant_id, RowPolicy.dataset_id == table_id)
            .execution_options(populate_existing=True)
        ).all()
    )
    spaces += _upstream_policy_spaces(session, table_id, tenant_id)
    for space_id in spaces:
        try:
            if space_id:
                require_capability(session, principal, space_id, "rowpolicy.manage")
            elif not principal.is_admin:
                raise ForbiddenError(ROW_POLICY_TABLE_LOCKED)
        except AppError:
            raise ForbiddenError(ROW_POLICY_TABLE_LOCKED) from None
    return bool(spaces)


def _upstream_policy_spaces(session: Session, table_id: str, tenant_id: str) -> list[str | None]:

    from modules.data_platform.materialize import _ID_PREFIX, internal_asset_id
    from modules.data_platform.preparation_sql import SourceError
    from modules.tasks.graph import parsed, reads, watch

    assets = TableAsset.__table__
    policies = RowPolicy.__table__
    produced = session.execute(
        select(policies.c.space_id, policies.c.dataset_id)
        .join(assets, assets.c.id == policies.c.dataset_id)
        .where(
            policies.c.tenant_id == tenant_id,
            policies.c.dataset_id != table_id,
            or_(assets.c.origin == "dataset_internal", assets.c.id.startswith(_ID_PREFIX)),
        )
    ).all()
    if not produced:
        return []

    datasets = DatasetCollection.__table__
    producer: dict[str, tuple[str, str]] = {}
    reading: dict[tuple[str, str], set[str]] = {}
    for row in session.execute(
        select(datasets.c.id, datasets.c.draft, datasets.c.published_draft).where(
            datasets.c.tenant_id == tenant_id, datasets.c.deleted_at.is_(None)
        )
    ):
        for raw in (row.draft, row.published_draft):
            draft = parsed(SimpleNamespace(draft=raw)) if raw else None
            if draft is None:
                continue
            for entry in draft.tables:
                if entry.storage_mode != "materialized":
                    continue
                key = (row.id, entry.id)
                producer[internal_asset_id(row.id, entry.id)] = key
                try:
                    upstream = watch(draft, row.id, [entry.id])
                except SourceError:
                    upstream = reads(draft)
                reading.setdefault(key, set()).update(upstream)
    found: list[str | None] = []
    for space_id, policy_table in produced:
        seen: set[tuple[str, str]] = set()
        stack: list[tuple[str, str] | None] = [producer.get(policy_table)]
        while stack:
            node = stack.pop()
            if node is None or node in seen:
                continue
            seen.add(node)
            feeds = reading.get(node, set())
            if table_id in feeds:
                found.append(space_id)
                break
            stack.extend(producer.get(a) for a in feeds)
    return found


def _controlled_resource(session: Session, space_id: str, kind: str, resource_id: str) -> None:
    require_controlled_inheritance(session, space_id, cast(ResourceKind, kind), resource_id)


def _valid_job_proof(proof: Any, job: LandingJob, tenant_id: str) -> bool:
    return (
        isinstance(proof, dict)
        and proof.get("actor_type") == "user"
        and proof.get("actor_id") == job.actor_id
        and proof.get("tenant_id") == tenant_id
        and proof.get("role") in ("admin", "viewer")
        and type(proof.get("auth_version")) is int
        and proof["auth_version"] >= 0
    )


def _job_principal(session: Session, job: LandingJob, tenant_id: str) -> Principal:
    account = session.get(AppUser, job.actor_id, populate_existing=True)
    state = live_state(session, job.actor_id)
    if account is not None:
        if account.tenant_id != tenant_id or state is None:
            raise ForbiddenError("落地任务提交者身份与租户不匹配")
        role, auth_version = state
    else:
        proof = (job.request or {}).get("_authorization")
        if not _valid_job_proof(proof, job, tenant_id):
            raise ForbiddenError("落地任务提交者缺少可复查的受信身份")
        proof = cast(dict[str, Any], proof)
        role, auth_version = proof["role"], proof["auth_version"]
    return Principal(
        actor_type="user",
        actor_id=job.actor_id,
        role=role,
        tenant_id=tenant_id,
        auth_version=auth_version,
    )


def _authorize_landing_job(session: Session, job: LandingJob) -> None:

    assets = TableAsset.__table__
    tenant_id = session.scalar(select(assets.c.tenant_id).where(assets.c.id == job.dataset_id))
    if not tenant_id or (not job.actor_id and tenant_id != "default"):
        raise ForbiddenError("落地任务的目标租户缺少受信执行身份")
    proof = (job.request or {}).get("_authorization")
    if proof is not None and not _valid_job_proof(proof, job, tenant_id):
        raise ForbiddenError("落地任务入队身份与目标租户不匹配")
    session.info["tenant_id"] = tenant_id
    table = session.get(TableAsset, job.dataset_id, populate_existing=True)
    if table is None or table.tenant_id != tenant_id or table.deleted_at is not None:
        raise ForbiddenError("落地任务的目标表不存在或不可访问")
    if isinstance(proof, dict) and proof.get("purpose") == "row_policy":
        if not job.actor_id or not _valid_job_proof(proof, job, tenant_id):
            raise ForbiddenError("权限表上传缺少受信用户身份")
        policy = session.get(RowPolicy, proof.get("policy_id"), populate_existing=True)
        if (
            policy is None
            or policy.tenant_id != tenant_id
            or job.source != "upload"
            or job.mode != "full"
            or policy.dataset_id != job.dataset_id
            or proof.get("dataset_id") != job.dataset_id
            or policy.space_id != proof.get("space_id")
            or table.space_id != policy.space_id
        ):
            raise ForbiddenError("权限表上传目标或治理归属已变更")
        live = _job_principal(session, job, tenant_id)
        if policy.space_id:
            require_controlled_space(session, policy.space_id)
            require_capability(session, live, policy.space_id, "rowpolicy.manage")
            decision = next(
                d for d in explain_resource(session, live, "table", table.id) if d.action == "edit"
            )
            if not decision.resource_allowed:
                raise ForbiddenError("权限表资源访问授权已撤销")
        elif not live.is_admin:
            raise ForbiddenError("平台权限表维护需要当前管理员身份")
        return
    if job.actor_id:
        live = _job_principal(session, job, tenant_id)
        if job.source == "upload" and table.space_id:
            require_controlled_space(session, table.space_id)
            require_resource(session, live, "table", table.id, "edit")

            require_row_policy_table_manage(session, live, table.id, tenant_id)
            return
        if not live.is_admin:
            raise ForbiddenError("落地任务仍需当前平台管理员身份")
        if table.space_id:
            require_controlled_space(session, table.space_id)
        require_resource(session, live, "table", table.id, "edit")
    elif table.space_id:
        require_controlled_inheritance(session, table.space_id, "table", table.id)


def _submission_proof(session: Session, principal: Principal, job: LandingJob) -> dict[str, Any]:
    if (
        principal.actor_type != "user"
        or job.actor_id != principal.actor_id
        or session.info.get("tenant_id", "default") != principal.tenant_id
    ):
        raise ForbiddenError("落地任务提交身份与当前调用者不匹配")
    state = live_state(session, principal.actor_id)
    account = session.get(AppUser, principal.actor_id, populate_existing=True)
    if account is not None and account.tenant_id != principal.tenant_id:
        raise ForbiddenError("落地任务提交身份与租户不匹配")
    role, auth_version = state if state else (principal.role, principal.auth_version)
    return {
        "actor_type": "user",
        "actor_id": principal.actor_id,
        "role": role,
        "tenant_id": principal.tenant_id,
        "auth_version": auth_version,
    }


def bind_row_policy_upload(session: Session, principal: Principal, policy: RowPolicy) -> None:

    policy_id, dataset_id, space_id = policy.id, policy.dataset_id, policy.space_id

    def authorize_submit(current: Session, job: LandingJob) -> None:
        if job.source != "upload" or job.mode != "full" or job.dataset_id != dataset_id:
            raise ForbiddenError("权限表维护上下文不能授权其他落地任务")
        proof = _submission_proof(current, principal, job)
        proof.update(
            purpose="row_policy", policy_id=policy_id, dataset_id=dataset_id, space_id=space_id
        )
        job.request = {**(job.request or {}), "_authorization": proof}
        _authorize_landing_job(current, job)

    session.info["authorize_landing_submit"] = authorize_submit


def bind_controlled_sessions(factory: sessionmaker[Session]) -> None:

    def bind(session: Session, _transaction: object, _connection: object) -> None:
        if "authorize_credential_use" not in session.info:
            bind_credential_use(session)

    event.listen(factory, "after_begin", bind)


def bind_credential_use(
    session: Session, principal: Principal | None = None, *, approved_reference: bool = False
) -> None:

    def authorize(current: Session, credential: FlowCredential, space_id: str | None) -> None:
        tenant_id = (
            principal.tenant_id
            if principal is not None
            else current.info.get("tenant_id", "default")
        )
        if credential.tenant_id != tenant_id:
            raise ForbiddenError("凭证与执行租户不匹配")
        if credential.space_id != space_id:
            if (
                space_id is None
                or current.get(CredentialGrant, (credential.id, space_id), populate_existing=True)
                is None
            ):
                raise ForbiddenError("凭证的空间使用授权已撤销")

            require_controlled_space(current, space_id)
            if credential.space_id:
                require_controlled_space(current, credential.space_id)
            if principal is not None and not approved_reference:
                from modules.governance.spaces import require_space

                require_space(current, principal, space_id)
            return
        if principal is not None and not approved_reference:
            state = (
                live_state(current, principal.actor_id) if principal.actor_type == "user" else None
            )
            live = (
                replace(principal, role=state[0], auth_version=state[1])
                if state is not None
                else principal
            )
            require_resource(current, live, "credential", credential.id, "use")
        elif space_id:
            space = current.get(Space, space_id, populate_existing=True)
            if space is None or space.tenant_id != tenant_id or space.archived:
                raise ForbiddenError("凭证所属空间已归档或不可访问")
            _controlled_resource(current, space_id, "credential", credential.id)

    session.info["authorize_credential_use"] = authorize

    def authorize_connection(current: Session, connection: DataConnection) -> None:
        tenant_id = (
            principal.tenant_id
            if principal is not None
            else current.info.get("tenant_id", "default")
        )
        if connection.tenant_id != tenant_id:
            raise ForbiddenError("连接与执行租户不匹配")
        if principal is not None:
            state = (
                live_state(current, principal.actor_id) if principal.actor_type == "user" else None
            )
            live = (
                replace(principal, role=state[0], auth_version=state[1])
                if state is not None
                else principal
            )
            require_resource(current, live, "connection", connection.id, "use")
        elif connection.space_id:
            _controlled_resource(current, connection.space_id, "connection", connection.id)

    session.info["authorize_connection_use"] = authorize_connection

    def authorize_landing(
        current: Session, workflow: Workflow | None, table: TableAsset | None
    ) -> None:
        if principal is not None:
            state = (
                live_state(current, principal.actor_id) if principal.actor_type == "user" else None
            )
            live = replace(principal, role=state[0], auth_version=state[1]) if state else principal
            if not live.is_admin:
                raise ForbiddenError("工作流落地仍需当前平台管理员身份")
            if table is not None:
                if table.space_id:
                    require_controlled_space(current, table.space_id)
                require_resource(current, live, "table", table.id, "edit")
            elif workflow is not None and workflow.space_id:
                require_controlled_space(current, workflow.space_id)
                require_capability(current, live, workflow.space_id, "tables.create")
        elif table is not None and table.space_id:
            require_controlled_inheritance(current, table.space_id, "table", table.id)
        elif workflow is not None and workflow.space_id:
            require_controlled_space(current, workflow.space_id)

    session.info["authorize_flow_landing"] = authorize_landing

    session.info["authorize_landing_job"] = _authorize_landing_job

    def authorize_submit(current: Session, job: LandingJob) -> None:
        request = dict(job.request or {})
        request.pop("_authorization", None)
        if principal is not None:
            request["_authorization"] = _submission_proof(current, principal, job)
        job.request = request
        _authorize_landing_job(current, job)

    session.info["authorize_landing_submit"] = authorize_submit


def authorize_run(session: Session, run: WorkflowRun) -> None:

    session.info["tenant_id"] = run.tenant_id
    scheduled = run.trigger_type == "schedule"
    if scheduled and (run.actor_id != "scheduler" or run.actor_type != "user"):
        raise ForbiddenError("定时执行缺少受控调度身份")
    principal = None if scheduled else _principal(session, run)
    workflow = session.scalar(
        select(Workflow)
        .where(Workflow.id == run.workflow_id, Workflow.tenant_id == run.tenant_id)
        .execution_options(populate_existing=True)
    )
    request = run.request or {}
    if workflow is None:
        if run.workflow_id == "(未保存)" and request.get("kind") == "adhoc":
            return

        space_id = request.get("space_id") if request.get("change_id") else None
        if not space_id:
            raise ForbiddenError("工作流不存在，本次执行已取消")
    else:
        space_id = workflow.space_id
        if not space_id:
            return
    space = session.scalar(
        select(Space)
        .where(Space.id == space_id, Space.tenant_id == run.tenant_id)
        .execution_options(populate_existing=True)
    )
    if space is None or space.archived:
        raise ForbiddenError(f"工作流所属空间已归档或不存在，本次执行已取消（{space_id}）")
    if scheduled:
        assert workflow is not None
        _controlled_resource(session, space_id, "workflow", workflow.id)
        return
    if (
        not (principal is not None and acts_as_owner(principal, space))
        and session.get(SpaceMember, (space.id, run.actor_id), populate_existing=True) is None
    ):
        raise ForbiddenError(
            f"发起人 {run.actor_id} 已不在空间「{space.name}」，本次排队中的执行已取消"
        )
    assert principal is not None
    if workflow is None:
        if not principal.is_admin:
            raise ForbiddenError("试运行变更里的工作流需要平台管理员，本次执行已取消")
        return
    require_resource(session, principal, "workflow", workflow.id, "run")


def bind_runtime(session: Session, run: WorkflowRun) -> None:

    session.info["tenant_id"] = run.tenant_id
    bind_credential_use(
        session, None if run.trigger_type == "schedule" else _principal(session, run)
    )
    session.info["authorize_flow_run"] = lambda current: authorize_run(current, run)
    authorize_target = session.info["authorize_flow_landing"]

    def authorize_landing(
        current: Session, workflow: Workflow | None, table: TableAsset | None
    ) -> None:
        authorize_run(current, run)
        if workflow is not None and workflow.id != run.workflow_id:
            raise ForbiddenError("落地目标与受信工作流执行身份不匹配")
        authorize_target(current, workflow, table)

    session.info["authorize_flow_landing"] = authorize_landing

    def authorize_credential(
        current: Session, credential: FlowCredential, space_id: str | None
    ) -> None:
        authorize_run(current, run)
        if credential.tenant_id != run.tenant_id:
            raise ForbiddenError("凭证与执行租户不匹配")
        if credential.space_id == space_id:
            if run.trigger_type == "schedule":
                if space_id:
                    _controlled_resource(current, space_id, "credential", credential.id)
            else:
                require_resource(
                    current, _principal(current, run), "credential", credential.id, "use"
                )
        elif (
            space_id is None
            or current.get(CredentialGrant, (credential.id, space_id), populate_existing=True)
            is None
        ):
            raise ForbiddenError("凭证的空间使用授权已撤销")

    session.info["authorize_credential_use"] = authorize_credential


__all__ = ["authorize_run", "bind_runtime", "bind_credential_use", "bind_row_policy_upload"]
