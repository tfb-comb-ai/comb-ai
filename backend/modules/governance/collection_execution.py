from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.authorization import ResourceAction
from contracts.dataset_collection import NO_UPLOAD, DatasetCollectionDraft
from contracts.errors import AppError, ForbiddenError, InvalidRequestError
from db.code_models import FactoryImportSeed
from db.models import AppUser, AuditLog, CollectionJob, CollectionUpload, DatasetCollection
from modules.data_platform import collection_snapshots, collections
from modules.data_platform.collection_plan import plan_build, source_reads
from modules.governance.audit import record
from modules.governance.authorization import require_controlled_space, require_resource
from modules.governance.execution import bind_credential_use
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal
from modules.governance.users import live_state, require_enabled
from modules.scripting import sandbox

IDENTITY_ACTION = "dataset_collection.execute_identity"


def identity_proof(principal: Principal) -> dict:
    return {
        "actor_type": principal.actor_type,
        "actor_id": principal.actor_id,
        "tenant_id": principal.tenant_id,
        "role": principal.role,
        "auth_version": principal.auth_version,
    }


def record_identity(session: Session, principal: Principal, job: CollectionJob) -> None:

    if (
        principal.actor_type != "user"
        or principal.actor_id != job.actor_id
        or principal.tenant_id != job.tenant_id
    ):
        raise ForbiddenError("集合入队身份与受信用户不匹配")
    record(
        session,
        actor=principal,
        action=IDENTITY_ACTION,
        resource=job.collection_id,
        detail={"job_id": job.id, "authorization": identity_proof(principal)},
    )


def copy_only(seeds: Sequence[FactoryImportSeed], reads: DatasetCollectionDraft) -> bool:

    return bool(seeds) and all(s.copy_from for s in seeds) and not reads.tables


def _principal(session: Session, job: CollectionJob) -> Principal:
    require_enabled(session, job.actor_id)
    account = session.get(AppUser, job.actor_id, populate_existing=True)
    state = live_state(session, job.actor_id)
    if account is not None:
        if account.tenant_id != job.tenant_id or state is None:
            raise ForbiddenError("集合任务提交者与租户不匹配")
        role, auth_version = state
    else:
        proof = None
        for audit in session.scalars(
            select(AuditLog)
            .where(
                AuditLog.action == IDENTITY_ACTION,
                AuditLog.resource == job.collection_id,
                AuditLog.actor_type == "user",
                AuditLog.actor_id == job.actor_id,
            )
            .order_by(AuditLog.id.desc())
        ):
            detail = audit.detail or {}
            if detail.get("job_id") != job.id:
                continue
            candidate = detail.get("authorization")
            if (
                isinstance(candidate, dict)
                and candidate.get("actor_type") == "user"
                and candidate.get("actor_id") == job.actor_id
                and candidate.get("tenant_id") == job.tenant_id
                and type(candidate.get("auth_version")) is int
            ):
                proof = candidate
                break
        if proof is None:
            raise ForbiddenError("集合任务提交者缺少可复查的受信身份")
        role, auth_version = proof["role"], proof["auth_version"]
    return Principal(
        actor_type="user",
        actor_id=job.actor_id,
        role=role,
        tenant_id=job.tenant_id,
        auth_version=auth_version,
    )


def authorize_sources(
    session: Session, principal: Principal, draft: DatasetCollectionDraft, *, raw: bool = False
) -> None:

    collection = session.get(DatasetCollection, draft.id)
    owner = collection.space_id if collection is not None else draft.space_id
    for entry in draft.tables:
        source = entry.source
        table_ids: list[str] = []
        if source.kind == "table_asset":
            table_ids.append(source.table_asset_id)
        elif source.kind == "upload":
            if source.upload_id == NO_UPLOAD:
                continue
            upload = session.get(CollectionUpload, source.upload_id, populate_existing=True)
            if upload is None or upload.tenant_id != principal.tenant_id:
                raise ForbiddenError("上传文件不存在或不可访问")
            if upload.created_by != principal.actor_id:
                if not upload.space_id:
                    raise ForbiddenError("上传文件不存在或不可访问")
                try:
                    require_space(session, principal, upload.space_id)
                except AppError:
                    raise ForbiddenError("上传文件不存在或不可访问") from None
            if upload.space_id and upload.space_id != owner:
                raise InvalidRequestError("上传文件属于另一个空间，不能在本空间的数据集里使用")
            if raw and upload.space_id:
                require_controlled_space(session, upload.space_id)
        elif source.kind == "python":
            table_ids.extend(item.table_asset_id for item in source.inputs if item.table_asset_id)
        elif source.kind == "sql":
            table_ids.extend(item.table_asset_id for item in source.inputs if item.table_asset_id)
            for connection_id in sorted(source.connection_ids):
                try:
                    connection = require_resource(
                        session, principal, "connection", connection_id, "use"
                    )
                except AppError as exc:
                    raise type(exc)(
                        f"表「{entry.name}」要从数据源读数据，但它用的连接 {connection_id} "
                        "在这个环境里不存在或不可访问。迁移包导进来的数据集常见这种情况："
                        f"在「代码仓库 → 部署 → 环境设置 → 连接与上传」里把 {connection_id} "
                        "对应到这个环境的连接；或者先不改这张表，沿用已有的数据",
                        code=exc.code,
                    ) from None

                if connection.space_id and connection.space_id != owner:
                    raise InvalidRequestError(
                        f"表「{entry.name}」用的连接 {connection_id} 不属于本空间："
                        "请在本空间新建一条，或改用本空间、平台级的连接"
                    )
                if raw and connection.space_id:
                    require_controlled_space(session, connection.space_id)
        for table_id in table_ids:
            table = require_resource(session, principal, "table", table_id, "use")

            if table.space_id and table.space_id != owner:
                raise InvalidRequestError(
                    f"来源表 {table_id} 属于另一个空间，不能在本空间的数据集里使用"
                )
            if raw and table.space_id:
                require_controlled_space(session, table.space_id)


DATASET_ACTIONS = {
    "preview": "预览",
    "run": "运行",
    "publish": "发布",
    "schedule": "定时",
    "edit": "编辑",
}


def require_dataset_action(
    session: Session, principal: Principal, space_id: str | None, action: str
) -> None:

    if principal.is_admin:
        return
    if not space_id:
        raise ForbiddenError("平台级数据集仍需平台管理员")
    from modules.governance import spaces

    space = spaces.require_space(session, principal, space_id)
    granted = set(spaces.permissions(session, principal, space))
    wanted = {f"datasets.{action}"} | ({"datasets.run"} if action == "preview" else set())
    if not wanted & granted:
        raise ForbiddenError(
            f"需要空间的「{DATASET_ACTIONS[action]}数据集」权限：请空间管理员在角色里加上"
        )


CODE_EDIT_ACTIONS = frozenset({"code.edit", "code.review", "code.admin"})


def require_code_edit(session: Session, principal: Principal, space_id: str | None) -> None:

    from modules.governance import spaces

    if not space_id:
        raise ForbiddenError("变更预览缺少所属空间")
    space = spaces.require_space(session, principal, space_id)
    if not CODE_EDIT_ACTIONS & set(spaces.permissions(session, principal, space)):
        raise ForbiddenError("没有这个空间代码仓库的编写权限")


def bind_runtime(session: Session, job: CollectionJob) -> None:
    session.info["tenant_id"] = job.tenant_id
    session.info["actor_id"] = job.actor_id

    def authorize(current: Session) -> None:
        draft = DatasetCollectionDraft.model_validate(job.definition)

        seeds = current.scalars(
            select(FactoryImportSeed).where(FactoryImportSeed.job_id == job.id)
        ).all()
        seeded = {s.table_id for s in seeds}
        reads = draft.model_copy(update={"tables": [t for t in draft.tables if t.id not in seeded]})
        if job.kind in ("publish", "refresh") and not job.retry_of:
            base = collection_snapshots.base_for(
                current, job.collection_id, kind=job.kind, revision=job.definition_revision or 0
            )
            gone = collections.unreachable_sources(current, draft) if job.kind == "publish" else {}
            plans = plan_build(
                draft,
                kind="publish" if job.kind == "publish" else "refresh",
                base=base,
                requested=set(job.requested_tables or []) if job.kind == "refresh" else None,
                unreachable=gone,
                seeded=seeded,
                moved=collection_snapshots.moved_inputs(
                    current, job.collection_id, base, draft, job.input_versions or {}
                ),
            )
            reads = source_reads(reads, plans, unreachable=gone)
        if job.trigger == "schedule":
            _authorize_space_run(current, job, reads)
            return

        exempt = job.kind == "publish" and not job.retry_of and copy_only(seeds, reads)
        principal = _principal(current, job)
        if exempt:
            return
        if job.trigger == "change":
            require_code_edit(current, principal, draft.space_id)
            require_dataset_action(
                current, principal, draft.space_id, "preview" if job.kind == "preview" else "run"
            )
        else:
            action: ResourceAction = (
                "publish"
                if job.kind == "publish"
                else "preview"
                if job.kind == "preview"
                else "run"
            )
            collection = require_resource(
                current, principal, "collection", job.collection_id, action
            )
            if collection.space_id:
                require_controlled_space(current, collection.space_id)
        authorize_sources(current, principal, reads, raw=True)
        bind_credential_use(current, principal)

    session.info["authorize_collection_run"] = authorize
    session.info["run_python"] = run_python
    authorize(session)


def _authorize_space_run(
    session: Session, job: CollectionJob, reads: DatasetCollectionDraft
) -> None:

    from db.models import DataConnection, TableAsset

    collection = session.get(DatasetCollection, job.collection_id, populate_existing=True)
    if collection is None:
        raise ForbiddenError("数据集已不存在")
    owner = collection.space_id
    if owner:
        require_controlled_space(session, owner)
    for entry in reads.tables:
        source = entry.source
        connections = source.connection_ids if source.kind == "sql" else set()
        assets = [source.table_asset_id] if source.kind == "table_asset" else []
        if source.kind in ("sql", "python"):
            assets += [i.table_asset_id for i in source.inputs if i.table_asset_id]
        for connection_id in connections:
            connection = session.get(DataConnection, connection_id)
            if connection is None or connection.space_id not in (None, owner):
                raise ForbiddenError(
                    f"表「{entry.name}」用的连接 {connection_id} 这个空间用不了，定时刷新没有执行"
                )
        for asset_id in assets:
            asset = session.get(TableAsset, asset_id)
            if asset is None or asset.space_id not in (None, owner):
                raise ForbiddenError(f"来源表 {asset_id} 这个空间用不了，定时刷新没有执行")
    bind_credential_use(session, None)


def run_python(
    code: str, inputs: Mapping[str, Iterable[dict[str, Any]]], timeout_s: float, memory_mb: int
) -> list[dict[str, Any]]:

    result = sandbox.run(code, inputs, timeout_s=timeout_s, memory_mb=memory_mb)
    if not result.ok:
        raise InvalidRequestError(f"Python 表没跑通：{result.error}")
    if not result.is_rows:
        raise InvalidRequestError("Python 表的 handle(inputs) 要返回行的列表（每行一个字典）")
    return result.rows
