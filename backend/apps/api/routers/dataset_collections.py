from __future__ import annotations

import json
from contextlib import suppress

from fastapi import APIRouter, Depends, File, Form, Query, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, parse_filters
from apps.api.deps import TenantSessionDep as SessionDep
from apps.api.routers.collection_guards import (
    COLLECTION_JOB_HIDDEN,
    authorize_collection_sources,
    guard_collection,
)
from apps.api.routers.dataset_guards import (
    bind_dataset_space,
    can_view_builder_resource,
    check_dataset_space_access,
    require_builder_resource,
)
from apps.api.routers.uploads import read_upload
from contracts.dataset import DatasetSpec
from contracts.dataset_collection import (
    CollectionBuildJob,
    CollectionColumnValues,
    CollectionJobRecord,
    CollectionPreviewResult,
    CollectionPublishedRevision,
    CollectionRefreshRequest,
    CollectionRunLogEntry,
    CollectionSchedule,
    CollectionScheduleSave,
    CollectionSnapshotRecord,
    CollectionStatus,
    CollectionTableCandidate,
    DatasetCollectionDraft,
    DatasetCollectionRecord,
    DatasetTableEntry,
)
from contracts.errors import AppError, ConflictError, ErrorCode, not_found
from contracts.task import DataFreshness
from core.settings import get_settings
from db.models import (
    CollectionJob,
    CollectionRevision,
    CollectionUpload,
    CubeSnapshotPublication,
    DatasetCollection,
)
from modules.data_platform import (
    collection_jobs,
    collection_snapshots,
    collections,
    repository,
)
from modules.data_platform.collection_revisions import calculation, resolve_entry
from modules.data_platform.preparation_sql import authorized_paths, input_entries
from modules.data_platform.preview_store import (
    MAX_PAGE_SIZE,
    distinct_values,
    preview_info,
    read_page,
)
from modules.governance.audit import record as audit_record
from modules.governance.authorization import require_resource
from modules.governance.collection_execution import (
    record_identity,
    require_code_edit,
    require_dataset_action,
)
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal
from modules.semantic_models import service as semantic_models
from modules.tasks import freshness as task_freshness
from modules.tasks import schedules

router = APIRouter(
    prefix="/dataset-collections",
    tags=["dataset-collections"],
    dependencies=[Depends(guard_collection)],
)


@router.get("/binding-candidates", response_model=list[CollectionTableCandidate])
def binding_candidates(
    session: SessionDep,
    admin: PrincipalDep,
    space_id: str | None = Query(default=None, max_length=36),
) -> list[CollectionTableCandidate]:
    """`space_id` 是模型所在空间：只给平台级和这个空间的数据集，和保存时的
    `check_binding_spaces` 同一条规则。不传就是够得着的全部（平台级模型、数据工厂）。"""
    reachable = reachable_ids(session, admin)
    result = []
    direct_cache: dict[str, tuple[DatasetSpec | None, str]] = {}

    spaces = reachable & {space_id} if space_id else reachable
    collections = {
        record.id: record
        for record in session.scalars(
            select(DatasetCollection).where(
                DatasetCollection.space_id.is_(None) | DatasetCollection.space_id.in_(spaces)
            )
        )
        if can_view_builder_resource(session, admin, "collection", record.id, record.space_id)
    }

    settled: set[tuple[str, str]] = set()

    sources: dict[str, DatasetSpec | str] = {}

    def usable(source: str) -> DatasetSpec | str:

        if source not in sources:
            try:
                asset = repository.get_dataset(session, source)
                check_dataset_space_access(session, admin, asset.space_id)
                require_resource(session, admin, "table", source, "use")
                sources[source] = asset
            except AppError as exc:
                sources[source] = str(exc)
        return sources[source]

    references: dict[str, tuple[str, str] | str] = {}
    published: dict[tuple[str, str], bool] = {}

    def resolve(
        collection_id: str, revision: int, entry: DatasetTableEntry
    ) -> tuple[DatasetTableEntry, str, str] | str:

        key = (
            json.dumps(
                [collection_id, calculation(entry), entry.availability, entry.unavailable_reason],
                sort_keys=True,
            )
            if entry.storage_mode != "materialized"
            else None
        )
        if key is not None and key in references:
            found = references[key]
            return found if isinstance(found, str) else (entry, *found)
        try:
            prepared, source, version = resolve_entry(
                session, collection_id, revision, entry.id, reachable=reachable
            )
        except AppError as exc:
            if key is not None:
                references[key] = str(exc)
            return str(exc)
        if key is not None:
            references[key] = (source, version)
        return prepared, source, version

    revisions = session.scalars(
        select(CollectionRevision)
        .where(CollectionRevision.collection_id.in_(list(collections)))
        .order_by(CollectionRevision.collection_id, CollectionRevision.revision.desc())
        .execution_options(yield_per=200)
    )
    for revision in revisions:
        collection = collections[revision.collection_id]
        if all(
            (collection.id, table.get("id")) in settled
            for table in revision.definition.get("tables") or []
        ):
            continue
        definition = DatasetCollectionDraft.model_validate(revision.definition)
        for entry in definition.tables:
            if (collection.id, entry.id) in settled:
                continue
            candidate = CollectionTableCandidate(
                collection_id=collection.id,
                collection_name=definition.name,
                definition_revision=revision.revision,
                table_id=entry.id,
                name=entry.name,
                columns=entry.columns,
                grain=list(entry.grain),
                storage_mode=entry.storage_mode,
                direct=entry.direct,
                unstored=(
                    entry.storage_mode == "query_ref"
                    and not entry.direct
                    and entry.source.kind != "table_asset"
                ),
                available=False,
            )
            if entry.direct:
                key = entry.model_dump_json(include={"name", "source", "columns", "grain"})
                if key not in direct_cache:
                    try:
                        direct_cache[key] = (
                            semantic_models.direct_dataset(session, entry, space_id),
                            "",
                        )
                    except AppError as exc:
                        direct_cache[key] = (None, exc.message)
                candidate.dataset, candidate.reason = direct_cache[key]
                candidate.available = candidate.dataset is not None
                if candidate.available:
                    settled.add((collection.id, entry.id))
                result.append(candidate)
                continue
            try:
                resolved = resolve(collection.id, revision.revision, entry)
                if isinstance(resolved, str):
                    candidate.reason = resolved
                    result.append(candidate)
                    continue
                prepared, source, version = resolved
                asset = usable(source)
                if isinstance(asset, str):
                    candidate.reason = asset
                    result.append(candidate)
                    continue
                candidate.dataset = asset.model_copy(
                    update={
                        "name": entry.name,
                        "columns": prepared.columns or asset.columns,
                        "primary_key": prepared.grain or asset.primary_key,
                    }
                )
                candidate.table_asset_id = source
                candidate.version = version
                candidate.columns = candidate.dataset.columns
                candidate.grain = list(candidate.dataset.primary_key)
                if (source, version) not in published:
                    published[source, version] = (
                        session.get(CubeSnapshotPublication, (source, version)) is not None
                    )
                if not published[source, version]:
                    candidate.reason = "数据已准备，等待查询副本发布"
                else:
                    candidate.available = True
                    settled.add((collection.id, entry.id))
            except AppError as exc:
                candidate.reason = str(exc)
            result.append(candidate)
    return result


@router.get("/status", response_model=list[CollectionStatus], summary="数据集的版本与构建状态")
def collection_statuses(session: SessionDep, admin: PrincipalDep) -> list[CollectionStatus]:
    """数据工厂列表每行一份：当前版本、进行中的构建、比当前版本新的那次失败。

    ORM 查询自动排除回收站里的数据集（Recyclable）。按 collection_id 批量取。"""
    reachable = reachable_ids(session, admin)
    return collection_snapshots.statuses_of(
        session,
        [
            record.id
            for record in session.scalars(select(DatasetCollection))
            if (record.space_id is None or record.space_id in reachable)
            and can_view_builder_resource(session, admin, "collection", record.id, record.space_id)
        ],
        tenant_id=admin.tenant_id,
    )


@router.get("", response_model=list[DatasetCollectionRecord], summary="集合列表")
def list_collections(session: SessionDep, admin: PrincipalDep) -> list[DatasetCollectionRecord]:
    reachable = reachable_ids(session, admin)
    records = session.query(DatasetCollection).all()
    return [
        collections.get_collection(session, record.id)
        for record in records
        if (record.space_id is None or record.space_id in reachable)
        and can_view_builder_resource(session, admin, "collection", record.id, record.space_id)
    ]


@router.post("/uploads", status_code=201, summary="为表入口暂存一个上传文件")
def stage_upload(
    session: SessionDep,
    admin: PrincipalDep,
    file: UploadFile = File(...),
    space_id: str | None = Form(default=None),
) -> dict[str, str]:
    """两段式上传的第一段：交文件、拿 id。

    第二段是把 id 写进某个表入口的 `source`。分成两段是因为草稿会被反复
    覆盖，而原始文件必须留住——改了解析规则要能重放。

    `space_id` 是可选的，但**不填就只有上传者自己用得了这份文件**：
    `entry_sources._check_upload_reachable` 的放行条件是「自己传的」或
    「挂在你够得着的空间下」，后一支靠的就是这个字段。不接这个参数的话
    那一支在生产里永远是死的——而一条永远不生效的安全分支比没有更糟，
    它看起来像防护。

    `bind_dataset_space` 会校验这个管理员本人是不是目标空间的成员，
    不能凭空把文件塞进自己够不着的空间；它的返回值还顺手把 `""`
    这类假值归一成 None，所以要用返回值而不是原样写回。
    """

    if space_id and not admin.is_admin:
        require_dataset_action(session, admin, space_id, "edit")
    raw = read_upload(file)
    record = CollectionUpload(
        file=raw,
        file_name=file.filename or "",
        created_by=admin.actor_id,
        tenant_id=session.info.get("tenant_id", "default"),
        space_id=bind_dataset_space(session, admin, space_id),
    )
    session.add(record)
    session.flush()
    upload_id = record.id
    session.commit()
    return {"upload_id": upload_id}


@router.get(
    "/{collection_id}/runs",
    response_model=list[CollectionRunLogEntry],
    summary="这个集合跑过哪些查询",
)
def collection_runs(
    collection_id: str,
    session: SessionDep,
    admin: PrincipalDep,
    table_id: str = Query(default=""),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[CollectionRunLogEntry]:
    """执行记录：谁、什么时候、跑了哪段 SQL、成没成。

    **按集合可达性给，不按发起人。** 和 `get_collection_job` 的 `result` 不同——
    那里面是数据行，所以只给发起人；这里一行数据都没有，而"我上次写的是什么"
    恰恰是同一个集合上协作的人都要看的。撤权的顾虑落在 `result` 那一档，不在这儿。
    """
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    query = select(CollectionJob).where(
        CollectionJob.collection_id == collection_id,
        CollectionJob.tenant_id == admin.tenant_id,
    )
    if table_id:
        query = query.where(CollectionJob.table_id == table_id)
    jobs = session.scalars(query.order_by(CollectionJob.created_at.desc()).limit(limit)).all()
    return [_run_log_entry(job) for job in jobs]


def _run_log_entry(job: CollectionJob) -> CollectionRunLogEntry:
    entry = None
    for table in (job.definition or {}).get("tables", []):
        if table.get("id") == job.table_id:
            entry = table
    source = (entry or {}).get("source") or {}
    result = job.result if isinstance(job.result, dict) else {}
    return CollectionRunLogEntry(
        job_id=job.id,
        kind=job.kind,
        table_id=job.table_id,
        status=job.status,
        actor_id=job.actor_id,
        started_at=job.created_at.isoformat() if job.created_at else "",
        finished_at=job.finished_at.isoformat() if job.finished_at else "",
        sql=source.get("sql", "") if source.get("kind") == "sql" else "",
        error=job.error or "",
        row_count=result.get("total_rows") if isinstance(result.get("total_rows"), int) else None,
    )


@router.get("/jobs/{job_id}", response_model=CollectionJobRecord, summary="查集合作业状态")
def get_collection_job(
    job_id: str, session: SessionDep, admin: PrincipalDep
) -> CollectionJobRecord:
    """作业结果里带着数据行，所以按**它属于哪个集合**做空间检查，不能只查作业表。

    `CollectionJob` 没有进 `db/tenancy.py` 的 `OWNED`——scheduler 的领单循环要
    看到所有租户的排队行，一条被按租户过滤掉的队列行就是一条没人来领的行。
    所以 `session.get(CollectionJob, job_id)` 不会自动按租户过滤：拿到了 job
    对象不等于这个调用方有权看它。真正的可见性由它所属的集合决定——
    `collections.get_collection` 走的是 `DatasetCollection`（在 `OWNED` 里），
    天然按租户过滤，另一个租户的集合在这里找不到，直接 404；找到了还要再过
    一遍 `check_dataset_space_access`，够不着一律折成 404，不是 403——和
    `dataset_guards.py`、`get_collection` 同形，避免跨空间探测存在性。
    两层都过了才把**状态**递出去。

    **但 `result` 比状态更严一档：只给发起这一单的人。**

    理由是执行期与读取期不是同一个时刻。消费期的空间检查（规格 §5.2 第 3 条）
    发生在 scheduler 跑这一单的时候，用的是**发起人**当时的可达空间；
    算出来的数据行随后被缓存在 `collection_job.result` 里。之后再读这一行，
    没有任何东西会重算一遍可达性——而规格 §4.3 专门规定了撤权语义。

    于是会出现：甲同时在空间 A、B，把一张挂在 B 下的表资产放进 A 下的集合，
    预览成功；甲被移出空间 B 之后，拿着自己的 job_id 再 GET 一次，
    **照样拿到 B 的数据行**。同理，只在 A 的乙若知道 job_id，也能读到
    甲那份没设 `space_id` 的私有上传内容——因为这两人对「集合」的可达性是一样的，
    而集合的空间 ≠ 来源的空间。

    真要按当前身份重算，就得把「这次用了哪些来源」记下来再逐个复查，
    那是计划三依赖清单要做的事。在此之前采取更保守的一档：
    **作业结果本来就是按人的一次快照**，只有发起人自己能取回。
    状态与错误信息不含数据行，仍然按集合可达性给——队友要能看见「跑失败了」。
    """
    job = session.get(CollectionJob, job_id)
    if job is None:
        raise not_found(*COLLECTION_JOB_HIDDEN)
    mine = job.actor_id == admin.actor_id and job.tenant_id == admin.tenant_id
    if job.trigger == "change":
        if not mine:
            raise not_found(*COLLECTION_JOB_HIDDEN)
    else:
        record = collections.get_collection(session, job.collection_id)
        check_dataset_space_access(session, admin, record.draft.space_id)
    result = job.result if mine else None
    if mine and job.kind == "preview" and job.result is not None:
        check_preview_access(session, admin, job)

        with suppress(ConflictError):
            info = preview_info(get_settings().data_root, job.id, job.result)
            complete = info["complete"] and job.status not in ("failed", "cancelled")
            result = {
                **job.result,
                "complete": complete,
                "available_rows": info["available_rows"],
                "has_more": info["has_more"] and job.status == "running",
                "total_rows": info["total_rows"] if complete else None,
                "matched_rows": info["total_rows"] if complete else None,
            }
    return CollectionJobRecord(
        job_id=job.id,
        collection_id=job.collection_id,
        kind=job.kind,
        table_id=job.table_id,
        status=job.status,
        result=result,
        error=job.error,
        follow=job.follow,
    )


def check_preview_access(session: Session, admin: Principal, job: CollectionJob) -> None:
    if job.tenant_id != admin.tenant_id or job.actor_id != admin.actor_id:
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "预览不存在或不可访问")
    draft = DatasetCollectionDraft.model_validate(job.definition)
    if job.trigger == "change":
        require_code_edit(session, admin, draft.space_id)
        require_dataset_action(session, admin, draft.space_id, "preview")
    else:
        require_builder_resource(session, admin, "collection", job.collection_id, "preview")
    authorize_collection_sources(session, admin, draft, raw=True)
    entry = next((table for table in draft.tables if table.id == job.table_id), None)
    if entry is None:
        raise ConflictError("预览定义已失效，请重新运行")
    session.info["collection_input_versions"] = job.input_versions or {}
    authorized_paths(
        session, input_entries(entry, draft), reachable_ids(session, admin), job.collection_id
    )


def _check_preview_job(session: Session, admin: Principal, job: CollectionJob) -> None:

    if job.trigger != "change":
        record = collections.get_collection(session, job.collection_id)
        check_dataset_space_access(session, admin, record.draft.space_id)
    check_preview_access(session, admin, job)


@router.get("/jobs/{job_id}/rows", response_model=CollectionPreviewResult)
def preview_rows(
    job_id: str,
    session: SessionDep,
    admin: PrincipalDep,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=200, ge=1, le=MAX_PAGE_SIZE),
    sort: str = Query(default="", max_length=128),
    direction: str = Query(default="asc", pattern="^(asc|desc)$"),
    filters: str = Query(default="", max_length=4000),
) -> CollectionPreviewResult:
    """翻预览的一页。**排序和筛选在服务端算，跨整份结果。**

    不在浏览器里对当前这一页排序：结果可能几万行而一页只给几百，
    "这 200 行里的最大值"看起来完全正常，只是答案是错的。

    筛选条件的形状和传法都照 `flows.py` 的调试面板（JSON 数组的查询参数，
    复用 `ColumnCondition`）——两处各长一套操作符集合的话，人分不清哪个能用。

    已知缺口：`ColumnCondition.column` 是 `Identifier`（只认 ASCII），所以一段
    `SELECT amount AS 金额` 产出的中文列**筛不了**，会在校验那一步 422。
    不在这里单方面放宽那个类型：它同时服务指标的条件聚合和数据集的命名过滤，
    后者要进 Cube，中文列在那一侧未必立得住。要放开得连着那两条路一起验。
    """
    job = session.get(CollectionJob, job_id)
    if job is None or job.kind != "preview" or job.result is None or job.status == "queued":
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "预览不存在或尚未取到数据")
    _check_preview_job(session, admin, job)
    conditions = parse_filters(filters)
    if (sort or conditions) and (
        job.status != "success" or not (job.result or {}).get("complete", True)
    ):
        raise ConflictError("预览完整成功后才能排序或筛选")
    info = preview_info(get_settings().data_root, job.id, job.result)
    rows, matched, total = read_page(
        get_settings().data_root,
        job.id,
        page=page,
        page_size=page_size,
        sort=sort,
        descending=direction == "desc",
        filters=conditions,
        info=info,
        inline_result=job.result,
    )
    complete = info["complete"] and job.status not in ("failed", "cancelled")
    return CollectionPreviewResult(
        columns=(job.result or {}).get("columns", []),
        rows=collection_jobs._jsonable(rows),
        total_rows=total if complete else None,
        matched_rows=matched if complete else None,
        complete=complete,
        available_rows=info["available_rows"],
        has_more=info["has_more"] and job.status == "running",
        page=page,
        page_size=page_size,
    )


@router.get("/jobs/{job_id}/values", response_model=CollectionColumnValues)
def preview_values(
    job_id: str,
    session: SessionDep,
    admin: PrincipalDep,
    column: str = Query(max_length=128),
    search: str = Query(default="", max_length=200),
    limit: int = Query(default=200, ge=1, le=1000),
) -> CollectionColumnValues:
    """筛选器的勾选清单：这一列都有哪些值。

    授权和翻页那条走同一套（集合可达 + 发起人 + 逐输入复查）——它同样是**数据**，
    一列的取值清单足以把内容还原出来，不能因为"只是筛选器"就松一档。
    """
    job = session.get(CollectionJob, job_id)
    if (
        job is None
        or job.kind != "preview"
        or job.status != "success"
        or not (job.result or {}).get("complete", True)
    ):
        raise not_found(ErrorCode.SOURCE_NOT_FOUND, "预览不存在或尚未完成")
    _check_preview_job(session, admin, job)
    values, distinct = distinct_values(
        get_settings().data_root,
        job.id,
        column=column,
        search=search,
        limit=limit,
        inline_result=job.result,
    )
    return CollectionColumnValues(
        column=column, values=values, distinct=distinct, truncated=distinct > len(values)
    )


@router.post("/{collection_id}/refresh", status_code=202, summary="刷新数据集的数据")
def enqueue_refresh(
    collection_id: str, request: CollectionRefreshRequest, session: SessionDep, admin: PrincipalDep
) -> dict[str, str]:
    """在当前已发布的定义上生成数据。只入队：写 Parquet 只能交给 scheduler。
    门槛：这个数据集的「运行」权限（空间角色给的；平台级数据集仍要平台管理员）。"""
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    require_builder_resource(session, admin, "collection", collection_id, "run")
    job = collection_jobs.enqueue_refresh(
        session,
        collection_id=collection_id,
        actor_id=admin.actor_id,
        trigger="manual",
        tables=request.tables,
        retry_of=request.retry_of,
    )
    authorize_collection_sources(
        session, admin, DatasetCollectionDraft.model_validate(job.definition), raw=True
    )
    job_id = job.id
    record_identity(session, admin, job)
    audit_record(
        session,
        actor=admin,
        action="dataset_collection.refresh",
        resource=collection_id,
        detail={"job_id": job_id, "tables": request.tables, "retry_of": request.retry_of},
    )
    session.commit()
    return {"job_id": job_id}


@router.get("/{collection_id}/schedule", response_model=CollectionSchedule)
def get_schedule(
    collection_id: str, session: SessionDep, admin: PrincipalDep
) -> CollectionSchedule:
    """这个数据集自己的定时刷新。看得见数据集就能看。"""
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    return schedules.dataset_get(session, collection_id)


@router.get("/{collection_id}/freshness", response_model=DataFreshness)
def get_freshness(collection_id: str, session: SessionDep, admin: PrincipalDep) -> DataFreshness:
    """数据截至 / 下次刷新（定时刷新第 3 期）。看得见数据集就能看（路由级 guard_collection）。"""
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    row = session.get(DatasetCollection, collection_id)
    assert row is not None
    return task_freshness.for_dataset(session, row)


@router.put("/{collection_id}/schedule", response_model=CollectionSchedule)
def save_schedule(
    collection_id: str, body: CollectionScheduleSave, session: SessionDep, admin: PrincipalDep
) -> CollectionSchedule:
    """设 / 改 / 关这个数据集的定时刷新：这个数据集的「定时」权限（空间角色给的；平台级数据集仍要
    平台管理员），可以只刷其中几张表。到点按空间授权跑，不看设置人。"""
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    require_builder_resource(session, admin, "collection", collection_id, "schedule")
    row = session.get(DatasetCollection, collection_id)
    assert row is not None
    saved = schedules.dataset_save(session, row, admin.actor_id, body)
    audit_record(
        session,
        actor=admin,
        action="dataset_collection.schedule",
        resource=collection_id,
        detail=body.model_dump(mode="json"),
    )
    session.commit()
    return saved


@router.get("/{collection_id}/snapshots", response_model=list[CollectionSnapshotRecord])
def collection_snapshot_list(
    collection_id: str, session: SessionDep, admin: PrincipalDep
) -> list[CollectionSnapshotRecord]:
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    return collection_snapshots.list_records(session, collection_id, tenant_id=admin.tenant_id)


@router.get("/{collection_id}/active-job", response_model=CollectionBuildJob | None)
def collection_active_job(
    collection_id: str, session: SessionDep, admin: PrincipalDep
) -> CollectionBuildJob | None:
    """编辑页重开 / 换个人打开时恢复进度：从库里查，不靠页面记着 job id。"""
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    job = collection_jobs.active_build(session, collection_id, tenant_id=admin.tenant_id)
    return collection_snapshots.to_build_job(session, job) if job else None


@router.post("/jobs/{job_id}/cancel", response_model=CollectionJobRecord)
def cancel_collection_job(
    job_id: str, session: SessionDep, admin: PrincipalDep
) -> CollectionJobRecord:
    job = session.get(CollectionJob, job_id)
    if job is None:
        raise not_found(*COLLECTION_JOB_HIDDEN)
    record = collections.get_collection(session, job.collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    if job.actor_id != admin.actor_id or job.tenant_id != admin.tenant_id:
        from apps.api.deps import require_admin

        require_admin(admin)
        require_builder_resource(session, admin, "collection", job.collection_id, "run")
    job = collection_jobs.request_cancel(session, job_id)
    session.commit()
    return CollectionJobRecord(
        job_id=job.id,
        collection_id=job.collection_id,
        kind=job.kind,
        table_id=job.table_id,
        status=job.status,
        result=None,
        error=job.error,
        follow=job.follow,
    )


@router.get("/{collection_id}/revisions", response_model=list[CollectionPublishedRevision])
def published_revisions(
    collection_id: str, session: SessionDep, admin: PrincipalDep
) -> list[CollectionPublishedRevision]:
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    return [
        CollectionPublishedRevision(
            revision=r.revision,
            definition=DatasetCollectionDraft.model_validate(r.definition),
            created_at=r.created_at,
        )
        for r in session.scalars(
            select(CollectionRevision)
            .where(CollectionRevision.collection_id == collection_id)
            .order_by(CollectionRevision.revision.desc())
        )
    ]


@router.get("/{collection_id}", response_model=DatasetCollectionRecord, summary="集合详情")
def get_collection(
    collection_id: str, session: SessionDep, admin: PrincipalDep
) -> DatasetCollectionRecord:
    record = collections.get_collection(session, collection_id)
    check_dataset_space_access(session, admin, record.draft.space_id)
    return record
