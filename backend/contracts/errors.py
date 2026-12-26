from __future__ import annotations

from enum import Enum
from typing import Any

from pydantic import BaseModel


class ErrorCode(str, Enum):
    """错误码。新增时只增不改——外部系统会依赖这些字符串做分支。"""

    INVALID_REQUEST = "INVALID_REQUEST"
    INVALID_QUERY = "INVALID_QUERY"
    INVALID_CURSOR = "INVALID_CURSOR"
    INVALID_CONFIG = "INVALID_CONFIG"

    UNAUTHENTICATED = "UNAUTHENTICATED"
    TOKEN_EXPIRED = "TOKEN_EXPIRED"
    FORBIDDEN = "FORBIDDEN"

    LICENSE_REQUIRED = "LICENSE_REQUIRED"

    PASSWORD_MANAGED_BY_SSO = "PASSWORD_MANAGED_BY_SSO"

    METRIC_NOT_FOUND = "METRIC_NOT_FOUND"
    METRIC_CODE_MANAGED = "METRIC_CODE_MANAGED"
    DIMENSION_NOT_FOUND = "DIMENSION_NOT_FOUND"
    DATASET_NOT_FOUND = "DATASET_NOT_FOUND"
    VERSION_NOT_FOUND = "VERSION_NOT_FOUND"
    EXPORT_JOB_NOT_FOUND = "EXPORT_JOB_NOT_FOUND"
    SOURCE_NOT_FOUND = "SOURCE_NOT_FOUND"
    SCRIPT_NOT_FOUND = "SCRIPT_NOT_FOUND"

    DOWNLOAD_EXPIRED = "DOWNLOAD_EXPIRED"

    CONFLICT = "CONFLICT"

    EDIT_CONFLICT = "EDIT_CONFLICT"
    SYNC_IN_PROGRESS = "SYNC_IN_PROGRESS"

    APPLY_NOT_AVAILABLE = "APPLY_NOT_AVAILABLE"
    DRAFT_HAS_CHANGES = "DRAFT_HAS_CHANGES"
    MODEL_DEPLOYING = "MODEL_DEPLOYING"
    APPLY_BUSY = "APPLY_BUSY"

    APPLY_IN_FLIGHT = "APPLY_IN_FLIGHT"

    CHECK_STALE = "CHECK_STALE"

    STASH_CONFLICT = "STASH_CONFLICT"

    APPLY_BLOCKED = "APPLY_BLOCKED"
    CANCELLED = "CANCELLED"

    RESOURCE_BUSY = "RESOURCE_BUSY"

    LOG_SEARCH_BUSY = "LOG_SEARCH_BUSY"

    SCHEMA_MISMATCH = "SCHEMA_MISMATCH"

    RATE_LIMITED = "RATE_LIMITED"

    INTERNAL = "INTERNAL"
    UPSTREAM_ERROR = "UPSTREAM_ERROR"

    UPSTREAM_REJECTED = "UPSTREAM_REJECTED"

    CONTEXT_TOO_LONG = "CONTEXT_TOO_LONG"

    CONTENT_BLOCKED = "CONTENT_BLOCKED"

    STORAGE_QUOTA_EXCEEDED = "STORAGE_QUOTA_EXCEEDED"

    OUTBOUND_HOST_DENIED = "OUTBOUND_HOST_DENIED"


class ErrorBody(BaseModel):
    code: ErrorCode
    message: str
    request_id: str | None = None
    message_key: str | None = None
    params: dict[str, Any] | None = None


class ErrorEnvelope(BaseModel):
    """错误响应的线上格式。"""

    error: ErrorBody


class AppError(Exception):
    code: ErrorCode = ErrorCode.INTERNAL
    http_status: int = 500

    def __init__(
        self,
        message: str,
        *,
        code: ErrorCode | None = None,
        message_key: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.message_key = message_key
        self.params = params
        if code is not None:
            self.code = code

    def to_envelope(self, request_id: str | None = None) -> ErrorEnvelope:
        return ErrorEnvelope(
            error=ErrorBody(
                code=self.code,
                message=self.message,
                request_id=request_id,
                message_key=self.message_key,
                params=self.params,
            )
        )


class InvalidRequestError(AppError):
    code = ErrorCode.INVALID_REQUEST
    http_status = 400


class InvalidQueryError(AppError):
    code = ErrorCode.INVALID_QUERY
    http_status = 422


class UnauthenticatedError(AppError):
    code = ErrorCode.UNAUTHENTICATED
    http_status = 401


class ForbiddenError(AppError):
    code = ErrorCode.FORBIDDEN
    http_status = 403


class LicenseRequiredError(AppError):
    code = ErrorCode.LICENSE_REQUIRED
    http_status = 403


class NotFoundError(AppError):
    code = ErrorCode.INTERNAL
    http_status = 404


class ConflictError(AppError):
    code = ErrorCode.CONFLICT
    http_status = 409


class ResourceBusyError(AppError):
    code = ErrorCode.RESOURCE_BUSY
    http_status = 423

    def __init__(self) -> None:
        super().__init__("正在被别的操作占用，请稍后再试", message_key="errors.resourceBusy")


class GoneError(AppError):
    code = ErrorCode.DOWNLOAD_EXPIRED
    http_status = 410


class RunCancelledError(AppError):
    code = ErrorCode.CANCELLED
    http_status = 409


class RateLimitedError(AppError):
    code = ErrorCode.RATE_LIMITED
    http_status = 429


class UpstreamError(AppError):
    code = ErrorCode.UPSTREAM_ERROR
    http_status = 502


class UpstreamRejectedError(AppError):
    code = ErrorCode.UPSTREAM_REJECTED
    http_status = 400


class ContentBlockedError(AppError):
    code = ErrorCode.CONTENT_BLOCKED
    http_status = 400


class ContextTooLongError(AppError):
    code = ErrorCode.CONTEXT_TOO_LONG
    http_status = 413


class QuotaExceededError(AppError):
    code = ErrorCode.STORAGE_QUOTA_EXCEEDED
    http_status = 413


class OutboundHostDeniedError(AppError):
    code = ErrorCode.OUTBOUND_HOST_DENIED
    http_status = 400


HTTP_STATUS_BY_CODE: dict[ErrorCode, int] = {
    ErrorCode.INVALID_REQUEST: 400,
    ErrorCode.INVALID_QUERY: 422,
    ErrorCode.INVALID_CURSOR: 400,
    ErrorCode.INVALID_CONFIG: 422,
    ErrorCode.UNAUTHENTICATED: 401,
    ErrorCode.TOKEN_EXPIRED: 401,
    ErrorCode.FORBIDDEN: 403,
    ErrorCode.METRIC_NOT_FOUND: 404,
    ErrorCode.METRIC_CODE_MANAGED: 409,
    ErrorCode.DIMENSION_NOT_FOUND: 404,
    ErrorCode.DATASET_NOT_FOUND: 404,
    ErrorCode.VERSION_NOT_FOUND: 404,
    ErrorCode.EXPORT_JOB_NOT_FOUND: 404,
    ErrorCode.SOURCE_NOT_FOUND: 404,
    ErrorCode.DOWNLOAD_EXPIRED: 410,
    ErrorCode.CONFLICT: 409,
    ErrorCode.SYNC_IN_PROGRESS: 409,
    ErrorCode.CANCELLED: 409,
    ErrorCode.RESOURCE_BUSY: 423,
    ErrorCode.LOG_SEARCH_BUSY: 409,
    ErrorCode.SCHEMA_MISMATCH: 422,
    ErrorCode.RATE_LIMITED: 429,
    ErrorCode.INTERNAL: 500,
    ErrorCode.UPSTREAM_ERROR: 502,
    ErrorCode.UPSTREAM_REJECTED: 400,
    ErrorCode.CONTEXT_TOO_LONG: 413,
    ErrorCode.CONTENT_BLOCKED: 400,
    ErrorCode.STORAGE_QUOTA_EXCEEDED: 413,
    ErrorCode.OUTBOUND_HOST_DENIED: 400,
}


def not_found(code: ErrorCode, message: str) -> NotFoundError:

    err = NotFoundError(message)
    err.code = code
    return err


__all__ = [
    "AppError",
    "ConflictError",
    "ErrorBody",
    "ErrorCode",
    "ErrorEnvelope",
    "ForbiddenError",
    "GoneError",
    "HTTP_STATUS_BY_CODE",
    "InvalidQueryError",
    "InvalidRequestError",
    "NotFoundError",
    "OutboundHostDeniedError",
    "RateLimitedError",
    "RunCancelledError",
    "UnauthenticatedError",
    "UpstreamError",
    "not_found",
]
