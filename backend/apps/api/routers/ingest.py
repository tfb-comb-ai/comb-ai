from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field

from apps.api.deps import AdminDep, SessionDep
from apps.api.routers.dataset_guards import check_landing_job_access, guard_dataset
from contracts.errors import ErrorCode, InvalidRequestError
from db.models import LandingJob
from modules.data_platform import landing, repository
from modules.data_platform.merge import NO_KEY_INCREMENTAL
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/ingest", tags=["ingest"], dependencies=[Depends(guard_dataset)])


MAX_ROWS = 200_000


class IngestRequest(BaseModel):
    """一次推送。

    `rows` 的键就是**数据集的列名**。早先这里收的是上游原样的记录、再按
    JSONPath 映射一次；映射那一层已经归工作流的「字段命名」节点了，
    推送方直接给对齐后的列即可。
    """

    model_config = ConfigDict(extra="forbid")

    rows: list[dict[str, Any]] = Field(max_length=MAX_ROWS)

    flow_id: str | None = Field(default=None, max_length=200)
    flow_version: str | None = Field(default=None, max_length=64)

    mode: str = "full"


class IngestResult(BaseModel):
    """入队的回执。

    **不再同步返回 version_id**：落地已经搬到 scheduler 了（api 的 data 卷
    是只读的），这里只回一个单号。查结果用 `GET /ingest/jobs/{job_id}`。
    """

    model_config = ConfigDict(extra="forbid")

    job_id: str
    status: str
    rows_received: int = 0
    version_id: str | None = None
    rows_written: int = 0
    error: str | None = None


@router.post(
    "/{dataset_id}",
    response_model=IngestResult,
    status_code=202,
    summary="把外部取到的行推进来",
)
def ingest(
    dataset_id: str, payload: IngestRequest, session: SessionDep, admin: AdminDep
) -> IngestResult:
    """收下这批行，排进落地队列。**202，不是同步落地。**

    落地要往数据平面写 Parquet，而 api 的 data 卷是只读挂载的
    （唯一写者是 scheduler，见 11 文档 §2.1）。以前这里是在 api 进程里直接
    `land_rows` 的——开发环境单进程共享目录一切正常，一上 compose 就
    `Read-only file system`。

    并发保护仍在 scheduler 那边：落地时拿数据集的互斥锁，
    重复触发会拿到 `skipped`，不会产生两个版本。
    """

    spec = repository.get_dataset(session, dataset_id)

    if not spec.primary_key and payload.mode == "incremental":
        raise InvalidRequestError(NO_KEY_INCREMENTAL, code=ErrorCode.INVALID_CONFIG)
    job = landing.enqueue(
        session,
        dataset_id=dataset_id,
        source="push",
        mode="incremental" if payload.mode == "incremental" else "full",
        actor_id=admin.actor_id,
        request={
            "rows": payload.rows,
            "flow_id": payload.flow_id,
            "flow_version": payload.flow_version,
        },
    )

    audit_record(
        session,
        actor=admin,
        action="dataset.ingest",
        resource=dataset_id,
        detail={
            "rows_received": len(payload.rows),
            "job_id": job.id,
            "flow_id": payload.flow_id,
            "flow_version": payload.flow_version,
        },
    )

    return IngestResult(job_id=job.id, status=job.status, rows_received=len(payload.rows))


@router.get("/jobs/{job_id}", response_model=IngestResult, summary="查一次落地的结果")
def job_status(job_id: str, session: SessionDep, admin: AdminDep) -> IngestResult:
    record = check_landing_job_access(session, admin, session.get(LandingJob, job_id))
    return IngestResult(
        job_id=record.id,
        status=record.status,
        rows_written=record.rows_written,
        version_id=record.version_id,
        error=record.error,
    )
