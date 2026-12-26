import time
from datetime import datetime

from fastapi import APIRouter, Query

from apps.api.deps import AdminDep, SessionDep
from contracts.system_log import LogLevel, LogPage, LogStreamList
from core.logging import get_logger
from core.settings import get_settings
from modules.governance import system_logs

router = APIRouter(prefix="/admin/system-logs", tags=["admin"])
logger = get_logger(__name__)


@router.get("/streams", response_model=LogStreamList, summary="有哪些日志可查")
def list_log_streams(admin: AdminDep) -> LogStreamList:
    return system_logs.list_streams(get_settings().log_root)


@router.get("", response_model=LogPage, summary="查日志文件")
def search_system_logs(
    session: SessionDep,
    admin: AdminDep,
    stream: str = Query(max_length=300, description="`/streams` 列出来的编号"),
    start: datetime = Query(description="开始（含），不带时区按 UTC"),
    end: datetime = Query(description="结束（不含），最长 31 天"),
    level: LogLevel | None = Query(default=None, description="最低级别"),
    event: str = Query(default="", max_length=200),
    status_min: int | None = Query(default=None, ge=100, le=599),
    user: str = Query(
        default="", max_length=200, description="user_id 或 user（显示名 / 调用方编码）"
    ),
    request_id: str = Query(default="", max_length=64),
    q: str = Query(default="", max_length=200, description="关键词，不分大小写"),
    problems: bool = Query(default=False, description="只看异常：级别 ≥ warning 或状态码 ≥ 400"),
    cursor: str = Query(default="", max_length=2000),
    limit: int = Query(default=100, ge=1, le=system_logs.PAGE_MAX),
) -> LogPage:
    session.commit()
    started = time.monotonic()
    page = system_logs.search(
        get_settings().log_root,
        system_logs.LogQuery(
            stream=stream,
            start=start,
            end=end,
            level=level or "",
            event=event.strip(),
            status_min=status_min,
            user=user.strip(),
            request_id=request_id.strip(),
            q=q.strip(),
            problems=problems,
            cursor=cursor,
            limit=limit,
        ),
    )
    logger.info(
        "system_log_search",
        actor=admin.actor_id,
        stream=stream,
        start=start.isoformat(),
        end=end.isoformat(),
        q=q.strip()[:200],
        hits=len(page.lines),
        truncated=page.truncated,
        scanned_bytes=page.scanned_bytes,
        duration_ms=int((time.monotonic() - started) * 1000),
    )
    return page
