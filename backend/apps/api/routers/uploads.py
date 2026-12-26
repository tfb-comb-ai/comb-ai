from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Annotated, Any, Literal

import anyio
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep
from apps.api.deps import TenantSessionDep as SessionDep
from apps.api.routers.dataset_guards import (
    check_dataset_space_access,
    check_landing_job_access,
    require_builder_resource,
    require_new_builder_resource,
)
from apps.api.routers.datasets import INTERNAL_TABLE_LOCKED
from contracts.dataset import DatasetColumn, DatasetSpec
from contracts.errors import AppError, ConflictError, ErrorCode, InvalidRequestError, not_found
from core.settings import get_settings
from db.models import LandingJob, TableAsset
from modules.data_platform import diff as diff_module
from modules.data_platform import landing, repository, sync, tabular, versioning
from modules.data_platform.merge import NO_KEY_INCREMENTAL
from modules.data_platform.storage import VersionLayout
from modules.governance import storage_quota
from modules.governance.audit import record as audit_record
from modules.governance.execution import require_row_policy_table_manage
from modules.governance.spaces import require_user
from modules.governance.tokens import Principal

router = APIRouter(prefix="/uploads", tags=["uploads"])


MAX_BYTES = 32 * 1024 * 1024


PARSE_CONCURRENCY = 2
_parse_limiter = anyio.CapacityLimiter(PARSE_CONCURRENCY)


async def parse_upload(raw: bytes, filename: str) -> list[tabular.Sheet]:

    return await anyio.to_thread.run_sync(tabular.parse, raw, filename, limiter=_parse_limiter)


class SheetPreview(BaseModel):
    """一张工作表解析出来的样子。"""

    model_config = ConfigDict(extra="forbid")

    name: str
    row_count: int
    columns: list[DatasetColumn]
    rows: list[dict[str, Any]] = Field(default_factory=list)


class UploadPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    file_name: str
    size: int
    sheets: list[SheetPreview] = Field(default_factory=list)


class UploadCommit(BaseModel):
    """确认之后落地。

    列定义整份带回来，不在服务端存一份预览状态——预览是无副作用的，
    人可能改了列名、改了类型、去掉了几列，以带回来的这份为准。
    """

    model_config = ConfigDict(extra="forbid")

    dataset_id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)

    table: str = Field(default="", max_length=64)
    sheet: str

    primary_key: list[str]
    columns: list[DatasetColumn] = Field(min_length=1)

    mode: str = "full"

    existing: bool = False

    space_id: str | None = Field(default=None, max_length=64)


class UploadJob(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_id: str
    status: str
    dataset_id: str
    version_id: str | None = None
    rows_written: int = 0
    error: str | None = None


class ChangedRow(BaseModel):
    """同一个主键，落地前后不一样的那些列。"""

    model_config = ConfigDict(extra="forbid")

    before: dict[str, Any] = Field(default_factory=dict)
    after: dict[str, Any] = Field(default_factory=dict)
    changed_keys: list[str] = Field(default_factory=list)


class UploadDiff(BaseModel):
    """这批行落下去之后会变成什么样。

    **计数是全量精确值，`*_rows` 只是给界面渲染用的有界样本。** 比对在 DuckDB
    里做，多大的表都不受影响——展示端的行数上限不是校验的上限。
    """

    model_config = ConfigDict(extra="forbid")

    added: int = 0
    changed: int = 0
    removed: int = 0
    added_rows: list[dict[str, Any]] = Field(default_factory=list)
    changed_rows: list[ChangedRow] = Field(default_factory=list)
    removed_rows: list[dict[str, Any]] = Field(default_factory=list)

    duplicate_keys: int = 0
    conflicting_keys: int = 0
    truncated: bool = False


@router.post("/preview", response_model=UploadPreview, summary="解析上传的表格")
async def preview(
    session: SessionDep,
    principal: PrincipalDep,
    file: Annotated[UploadFile, File()],
    space_id: Annotated[str | None, Form()] = None,
    dataset_id: Annotated[str | None, Form()] = None,
) -> Response:
    """只解析，不落任何东西。

    不落东西也要授权（上传按空间权限）：往已有表里传带
    `dataset_id`，按这张表的「编辑」；新表带 `space_id`，按这个空间的「新建表资产」。

    行给全量，不截断——`_read` 已经把文件挡在 `MAX_BYTES`（32 MB）以内，
    解析预览和「当前数据」那边约定的"表小于 50 MB 就整份给"这条线早就够了，
    不用再单独截一次。截了的话上传页拿这份和「当前数据」的全量样本去 diff，
    两边覆盖的行不一样，没变的行会被错报成"新增"/"删除"（2026-09-16 实测过）。
    """
    await run_in_threadpool(_require_preview, session, principal, space_id, dataset_id)
    raw = await run_in_threadpool(read_upload, file)
    sheets = await parse_upload(raw, file.filename or "上传的文件")

    def render() -> Response:

        out = UploadPreview(
            file_name=file.filename or "",
            size=len(raw),
            sheets=[
                SheetPreview(
                    name=s.name, row_count=len(s.rows), columns=s.columns, rows=_jsonable(s.rows)
                )
                for s in sheets
            ],
        )
        return Response(out.model_dump_json(), media_type="application/json")

    return await run_in_threadpool(render)


def _require_preview(
    session: Session, principal: Principal, space_id: str | None, dataset_id: str | None
) -> None:

    require_user(principal)
    if principal.is_admin:
        return
    record = session.get(TableAsset, dataset_id) if dataset_id else None
    if record is not None:
        check_dataset_space_access(session, principal, record.space_id)
        require_builder_resource(session, principal, "table", record.id, "edit", write=True)
        require_row_policy_table_manage(session, principal, record.id, principal.tenant_id)
        return
    require_new_builder_resource(session, principal, "table", space_id or None)


@router.post("", response_model=UploadJob, status_code=202, summary="上传并落地")
async def commit(
    session: SessionDep,
    principal: PrincipalDep,
    file: Annotated[UploadFile, File()],
    payload: Annotated[str, Form(alias="payload")],
) -> UploadJob:
    """建一个新数据集、或落进已有的，然后把文件排进落地队列。

    文件要**再传一次**：预览是无状态的，服务端没存过它。多传一次几 MB，
    换来的是"预览接口不写任何东西"——没有需要清理的临时文件，
    也没有"预览完不提交"留下的垃圾。
    """
    require_user(principal)
    request = UploadCommit.model_validate_json(payload)
    if not request.existing:
        raise InvalidRequestError(
            "新表要先建在代码仓库里：把推断出的结构写进变更、部署上线后，再把文件上传进去"
        )
    resolved = await resolve_upload(session, principal, file, request)
    return await run_in_threadpool(
        _enqueue_upload, session, principal, request, resolved, file.filename or ""
    )


def _enqueue_upload(
    session: Session,
    principal: Principal,
    request: UploadCommit,
    resolved: _Resolved,
    file_name: str,
) -> UploadJob:

    raw, sheet, mapping, spec = resolved.raw, resolved.sheet, resolved.mapping, resolved.spec
    _reject_keyless_incremental(spec, request.mode)

    target = session.get(TableAsset, spec.id)
    if target is not None:
        storage_quota.check_personal_upload(session, target, len(sheet.rows), mode=request.mode)

    job = landing.enqueue(
        session,
        dataset_id=spec.id,
        source="upload",
        mode="incremental" if request.mode == "incremental" else "full",
        actor_id=principal.actor_id,
        request={
            "sheet": request.sheet,
            "mapping": mapping,
            storage_quota.ROW_COUNT: len(sheet.rows),
        },
        file=raw,
        file_name=file_name,
    )
    audit_record(
        session,
        actor=principal,
        action="dataset.upload",
        resource=spec.id,
        detail={"file": file_name, "sheet": request.sheet, "rows": len(sheet.rows)},
    )
    return UploadJob(job_id=job.id, status=job.status, dataset_id=spec.id)


def _reject_keyless_incremental(spec: DatasetSpec, mode: str) -> None:

    if not spec.primary_key and mode == "incremental":
        raise InvalidRequestError(NO_KEY_INCREMENTAL, code=ErrorCode.INVALID_CONFIG)


def _require_upload_target(session: Session, principal: Principal, record: TableAsset) -> None:

    if record.origin == "dataset_internal":
        raise ConflictError(INTERNAL_TABLE_LOCKED)
    require_builder_resource(session, principal, "table", record.id, "edit", write=True)

    require_row_policy_table_manage(session, principal, record.id, principal.tenant_id)


def _require_upload_managed(session: Session, dataset_id: str, record: TableAsset | None) -> None:

    has_upload_history = session.scalar(
        select(LandingJob.id)
        .where(LandingJob.dataset_id == dataset_id, LandingJob.source == "upload")
        .limit(1)
    )
    if not has_upload_history and not (record is not None and record.uploads_allowed):
        raise InvalidRequestError(
            "这张表不是通过上传创建或维护的，不能用上传页面改它的数据；"
            "工作流落地的表去对应的工作流页面处理。",
            code=ErrorCode.INVALID_REQUEST,
        )


@dataclass
class _Resolved:
    raw: bytes
    sheet: tabular.Sheet
    mapping: dict[str, str]
    spec: DatasetSpec


async def resolve_upload(
    session: Session,
    principal: Principal,
    file: UploadFile,
    request: UploadCommit,
    *,
    purpose: Literal["upload", "row_policy"] = "upload",
) -> _Resolved:

    record = await run_in_threadpool(_authorize_upload, session, principal, request, purpose)
    raw = await run_in_threadpool(read_upload, file)
    parsed = await parse_upload(raw, file.filename or "上传的文件")
    return await run_in_threadpool(_resolve, session, request, record, raw, parsed)


def _authorize_upload(
    session: Session,
    principal: Principal,
    request: UploadCommit,
    purpose: Literal["upload", "row_policy"],
) -> TableAsset | None:

    record = session.get(TableAsset, request.dataset_id)
    if record is not None:
        check_dataset_space_access(session, principal, record.space_id)
        if purpose == "upload":
            _require_upload_target(session, principal, record)
    elif purpose == "upload":
        if request.existing:
            raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据集不存在或不可访问")

        require_new_builder_resource(session, principal, "table", request.space_id or None)
    return record


def _resolve(
    session: Session,
    request: UploadCommit,
    record: TableAsset | None,
    raw: bytes,
    parsed: list[tabular.Sheet],
) -> _Resolved:
    sheets = {s.name: s for s in parsed}
    sheet = sheets.get(request.sheet)
    if sheet is None:
        raise InvalidRequestError(
            f"文件里没有工作表「{request.sheet}」。有的是：{'、'.join(sheets)}",
            code=ErrorCode.INVALID_REQUEST,
        )

    mapping = {c.label or c.column: c.column for c in request.columns}
    missing = [h for h in mapping if h not in {c.label or c.column for c in sheet.columns}]
    if missing:
        raise InvalidRequestError(
            f"这些列在文件里找不到：{'、'.join(missing)}。换过文件了？",
            code=ErrorCode.INVALID_REQUEST,
        )

    if request.existing:
        _require_upload_managed(session, request.dataset_id, record)

        spec = repository.get_dataset(session, request.dataset_id)
        declared = {c.column for c in spec.columns}
        unknown = [c for c in mapping.values() if c not in declared]
        if unknown:
            raise InvalidRequestError(
                f"这些字段不在数据集「{spec.name}」的定义里：{'、'.join(unknown)}。"
                f"要加列先去数据集页改定义。",
                code=ErrorCode.INVALID_CONFIG,
            )
        return _Resolved(raw=raw, sheet=sheet, mapping=mapping, spec=spec)

    try:
        spec = DatasetSpec(
            id=request.dataset_id,
            name=request.name,
            table=request.table,
            primary_key=request.primary_key,
            columns=request.columns,
            space_id=record.space_id if record is not None else (request.space_id or None),
        )
    except ValidationError as exc:
        first = exc.errors()[0]
        where = ".".join(str(x) for x in first.get("loc", ())) or "定义"
        reason = str(first.get("msg", "")).replace("Value error, ", "")
        raise InvalidRequestError(
            f"数据集定义不对：「{where}」{reason}", code=ErrorCode.INVALID_CONFIG
        ) from exc
    return _Resolved(raw=raw, sheet=sheet, mapping=mapping, spec=spec)


@router.post("/diff", response_model=UploadDiff, summary="这批行落下去会变成什么样")
async def diff(
    session: SessionDep,
    principal: PrincipalDep,
    file: Annotated[UploadFile, File()],
    payload: Annotated[str, Form(alias="payload")],
) -> UploadDiff:
    """对比确认画面的数据来源。**不写任何东西。**

    请求体和 `POST /uploads` 完全一样——同一份 payload，这个接口回答
    "会变成什么样"，那个接口真的去做。共用 `resolve_upload` 解析、共用
    `RowMapper` 强转、共用 `merge.dedup_view_sql` 去重，所以两者**不可能**
    给出不一致的答案；这正是这个接口存在的理由，而不是在前端另算一遍。

    比对在 DuckDB 里做，表多大都不拉进内存，也不受展示端那个 50 MB 的限制——
    那个限制只决定"渲染多少行给人看"。
    """
    require_user(principal)
    request = UploadCommit.model_validate_json(payload)
    resolved = await resolve_upload(session, principal, file, request)

    return await anyio.to_thread.run_sync(
        _diff, session, principal, request, resolved, limiter=_parse_limiter
    )


def _diff(
    session: Session, principal: Principal, request: UploadCommit, resolved: _Resolved
) -> UploadDiff:
    spec, mapping, sheet = resolved.spec, resolved.mapping, resolved.sheet
    _reject_keyless_incremental(spec, request.mode)

    if request.existing:
        require_builder_resource(session, principal, "table", spec.id, "preview")

    rows = [{mapping[k]: v for k, v in row.items() if k in mapping} for row in sheet.rows]
    previous = (
        sync.current_table_path(session, spec, Path(get_settings().data_root))
        if request.existing
        else None
    )
    result = diff_module.diff_against_version(
        spec=spec,
        rows=rows,
        previous_parquet=previous,
        mode="incremental" if request.mode == "incremental" else "full",
    )
    return UploadDiff(
        added=result.added,
        changed=result.changed,
        removed=result.removed,
        added_rows=_jsonable(result.added_rows),
        changed_rows=[
            ChangedRow(
                before=_jsonable([c.before])[0],
                after=_jsonable([c.after])[0],
                changed_keys=c.changed_keys,
            )
            for c in result.changed_rows
        ],
        removed_rows=_jsonable(result.removed_rows),
        duplicate_keys=result.duplicate_keys,
        conflicting_keys=result.conflicting_keys,
        truncated=result.truncated,
    )


class UploadFromTable(BaseModel):
    """把一张表当前那一版的数据复制进另一张表（我的数据表「复制到团队空间」的导入那一步）。

    目标表由浏览器先照源表的结构建好（同转成数据表：检查 / 应用 / 审批），这里只搬数据。"""

    model_config = ConfigDict(extra="forbid")

    source: str = Field(min_length=1, max_length=64)
    target: str = Field(min_length=1, max_length=64)

    mode: Literal["full", "incremental"] = "full"


@router.post(
    "/from-table", response_model=UploadJob, status_code=202, summary="把一张表的数据复制进另一张表"
)
def from_table(body: UploadFromTable, session: SessionDep, principal: PrincipalDep) -> UploadJob:
    """读源表**当前那一版**的 Parquet，当一次普通上传排进落地队列（scheduler 写；api 不写数据面）。

    授权：源表要「预览」（读得到它的数据行），目标表和 `/uploads` 往已有表里传同一道
    （编辑；权限表另要「管理行权限」；内部表不行；要是上传维护的表）。复制出来的两张表各自独立，
    之后改哪张都不影响另一张。列按列名一一对上：目标表的每一列源表里都要有，源表多出来的列不带。
    """
    require_user(principal)
    if body.source == body.target:
        raise InvalidRequestError("源表和目标表是同一张", code=ErrorCode.INVALID_REQUEST)
    source = session.get(TableAsset, body.source)
    if source is None:
        raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据集不存在或不可访问")
    check_dataset_space_access(session, principal, source.space_id)
    if source.origin == "dataset_internal":
        raise InvalidRequestError(
            "这张表是数据集生成的内部表，不能直接复制；先在数据工厂把它转为共享表资产",
            code=ErrorCode.INVALID_REQUEST,
        )
    require_builder_resource(session, principal, "table", source.id, "preview")

    target = session.get(TableAsset, body.target)
    if target is None:
        raise not_found(ErrorCode.DATASET_NOT_FOUND, "数据集不存在或不可访问")
    check_dataset_space_access(session, principal, target.space_id)
    _require_upload_target(session, principal, target)
    _require_upload_managed(session, target.id, target)
    spec = repository.get_dataset(session, target.id)
    _reject_keyless_incremental(spec, body.mode)

    version = versioning.current_version(session, source.id)
    path = VersionLayout(
        get_settings().data_root, version.source_id, version.version_id
    ).table_path(source.table_name or source.id)
    if not path.is_file():
        raise InvalidRequestError(
            f"读不到「{source.name}」当前这一版的数据文件，没法复制", code=ErrorCode.INVALID_REQUEST
        )
    import pyarrow.parquet as pq

    meta = pq.read_metadata(path)
    if meta.num_rows > tabular.MAX_ROWS:
        raise InvalidRequestError(
            f"「{source.name}」有 {meta.num_rows} 行，超过单次上传上限 {tabular.MAX_ROWS} 行",
            code=ErrorCode.INVALID_REQUEST,
        )
    size = path.stat().st_size
    if size > MAX_BYTES:
        raise _too_large(size)
    available = set(meta.schema.names)
    missing = [c.column for c in spec.columns if c.column not in available]
    if missing:
        raise InvalidRequestError(
            f"目标表「{spec.name}」的这些列在「{source.name}」里没有：{'、'.join(missing)}。"
            f"复制要照源表的结构建目标表",
            code=ErrorCode.INVALID_CONFIG,
        )

    storage_quota.check_personal_upload(session, target, meta.num_rows, mode=body.mode)
    mapping = {c.column: c.column for c in spec.columns}
    job = landing.enqueue(
        session,
        dataset_id=spec.id,
        source="upload",
        mode=body.mode,
        actor_id=principal.actor_id,
        request={
            "sheet": "Parquet",
            "mapping": mapping,
            "copy_from": {"table": source.id, "version": version.version_id},
            storage_quota.ROW_COUNT: meta.num_rows,
        },
        file=path.read_bytes(),
        file_name=f"{source.id}.parquet",
    )
    audit_record(
        session,
        actor=principal,
        action="dataset.upload",
        resource=spec.id,
        detail={"copy_from": source.id, "version": version.version_id, "rows": meta.num_rows},
    )
    return UploadJob(job_id=job.id, status=job.status, dataset_id=spec.id)


@router.get("/{job_id}", response_model=UploadJob, summary="查一次上传的落地结果")
def status(job_id: str, session: SessionDep, principal: PrincipalDep) -> UploadJob:
    require_user(principal)
    job = session.get(LandingJob, job_id)
    if job is not None and not principal.is_admin and not _member_can_see(session, principal, job):
        job = None
    record = check_landing_job_access(session, principal, job)
    return UploadJob(
        job_id=record.id,
        status=record.status,
        dataset_id=record.dataset_id,
        version_id=record.version_id,
        rows_written=record.rows_written,
        error=record.error,
    )


def _member_can_see(session: Session, principal: Principal, job: LandingJob) -> bool:

    if job.source != "upload":
        return False
    proof = (job.request or {}).get("_authorization")
    row_policy = isinstance(proof, dict) and proof.get("purpose") == "row_policy"
    try:
        is_policy_table = require_row_policy_table_manage(
            session, principal, job.dataset_id, principal.tenant_id
        )
    except AppError:
        return False
    return is_policy_table or not row_policy


def read_upload(file: UploadFile) -> bytes:

    if file.size is not None and file.size > MAX_BYTES:
        raise _too_large(file.size)
    raw = file.file.read()
    if not raw:
        raise InvalidRequestError("文件是空的", code=ErrorCode.INVALID_REQUEST)
    if len(raw) > MAX_BYTES:
        raise _too_large(len(raw))
    return raw


def _too_large(size: int) -> InvalidRequestError:
    return InvalidRequestError(
        f"文件 {size // 1024 // 1024} MB，超过上限 {MAX_BYTES // 1024 // 1024} MB。"
        f"这么大的量走工作流更合适——它能分页取、能断点重跑。",
        code=ErrorCode.INVALID_REQUEST,
    )


def _jsonable(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:

    from datetime import date, datetime
    from decimal import Decimal

    def one(value: Any) -> Any:
        if isinstance(value, Decimal):
            return str(value)
        if isinstance(value, (datetime, date)):
            return value.isoformat()
        return value

    return [{k: one(v) for k, v in row.items()} for row in rows]
