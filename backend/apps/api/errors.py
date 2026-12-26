from __future__ import annotations

import contextlib
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError

from apps.api.middleware import REQUEST_ID_HEADER, actor_fields
from contracts.errors import AppError, ErrorBody, ErrorCode, ErrorEnvelope, ResourceBusyError
from core.logging import get_logger
from modules.governance import error_log

logger = get_logger(__name__)


def is_lock_timeout(exc: OperationalError) -> bool:
    return getattr(exc.orig, "sqlstate", None) == "55P03"


def _envelope(
    code: ErrorCode,
    message: str,
    request: Request,
    status: int,
    *,
    message_key: str | None = None,
    params: dict[str, Any] | None = None,
) -> JSONResponse:

    request_id = getattr(request.state, "request_id", None)
    payload = ErrorEnvelope(
        error=ErrorBody(
            code=code,
            message=message,
            request_id=request_id,
            message_key=message_key,
            params=params,
        )
    )
    response = JSONResponse(status_code=status, content=payload.model_dump(mode="json"))
    if request_id:
        response.headers[REQUEST_ID_HEADER] = request_id
    return response


def _member_names(filters: Any) -> list[str]:

    out: list[str] = []
    for item in filters if isinstance(filters, list) else []:
        if not isinstance(item, dict):
            continue
        for key in ("and", "or"):
            out += _member_names(item.get(key))
        member = item.get("member") or item.get("dimension")
        if isinstance(member, str):
            out.append(f"{member} {item.get('operator', '')}".strip())
    return out


def query_summary(body: Any) -> dict[str, Any] | None:

    if not isinstance(body, dict):
        return None
    raw = body.get("query")
    query: dict[str, Any] = raw if isinstance(raw, dict) else {}
    times = [
        f"{t.get('dimension')}:{t.get('granularity')}"
        if t.get("granularity")
        else str(t.get("dimension"))
        for t in query.get("timeDimensions") or query.get("time_dimensions") or []
        if isinstance(t, dict)
    ]
    summary = {
        "model_id": body.get("model_id"),
        "view": body.get("view"),
        "measures": [m for m in query.get("measures") or [] if isinstance(m, str)],
        "dimensions": [d for d in query.get("dimensions") or [] if isinstance(d, str)] + times,
        "filters": _member_names(query.get("filters")),
        "segments": [m for m in query.get("segments") or [] if isinstance(m, str)],
        "limit": query.get("limit"),
        "ungrouped": query.get("ungrouped"),
        "extra": sorted(k for k in ("overlay", "post", "join", "release_id") if body.get(k)),
    }
    return {k: v for k, v in summary.items() if v not in (None, [], "")}


def remember_query(http: Request, request: Any) -> None:

    with contextlib.suppress(Exception):
        dumped = (
            request.model_dump(mode="json", by_alias=True)
            if hasattr(request, "model_dump")
            else request
        )
        http.state.log_query = query_summary(dumped)


def _context(request: Request, status: int) -> dict[str, Any]:

    fields: dict[str, Any] = {
        "status": status,
        "method": request.method,
        "path": request.url.path,
        "request_id": getattr(request.state, "request_id", None),
        **actor_fields(request),
    }
    query = getattr(request.state, "log_query", None)
    if query:
        fields["query"] = query
    return fields


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:

        log = logger.error if exc.http_status >= 500 else logger.info
        log(
            "app_error",
            code=exc.code.value,
            message=exc.message,
            **_context(request, exc.http_status),
        )
        response = _envelope(
            exc.code,
            exc.message,
            request,
            exc.http_status,
            message_key=exc.message_key,
            params=exc.params,
        )

        from apps.api.mcp_auth import challenge_headers

        response.headers.update(await challenge_headers(request, exc))

        if str((exc.params or {}).get("reason", "")).startswith("llm_quota"):
            response.headers["x-should-retry"] = "false"
        return response

    @app.exception_handler(OperationalError)
    async def handle_lock_timeout(request: Request, exc: OperationalError) -> JSONResponse:
        if not is_lock_timeout(exc):
            raise exc
        busy = ResourceBusyError()

        logger.warning(
            "lock_wait_timeout",
            statement=(exc.statement or "")[:500],
            **_context(request, busy.http_status),
        )
        return _envelope(
            busy.code, busy.message, request, busy.http_status, message_key=busy.message_key
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:

        details = "; ".join(
            f"{'.'.join(str(p) for p in err['loc'][1:])}: {err['msg']}" for err in exc.errors()
        )

        context = _context(request, 422)
        if "query" not in context and (summary := query_summary(exc.body)):
            context["query"] = summary
        logger.info("request_invalid", details=details[:2000], **context)
        return _envelope(
            ErrorCode.INVALID_REQUEST,
            f"请求参数不合法: {details}",
            request,
            422,
            message_key="errors.validation",
            params={"details": details},
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(request: Request, exc: Exception) -> JSONResponse:

        logger.exception(
            "unhandled_error",
            request_id=getattr(request.state, "request_id", None),
            method=request.method,
            path=request.url.path,
            error=str(exc),
            **actor_fields(request),
        )

        with contextlib.suppress(Exception):
            setattr(exc, error_log.LOGGED_ATTR, True)
        return _envelope(
            ErrorCode.INTERNAL,
            "服务内部错误，请凭 request_id 联系管理员",
            request,
            500,
            message_key="errors.internal",
        )
