from __future__ import annotations

import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

AUTH_EXPIRED_TEXT = "登录状态已失效，请重新登录后重试。"
LEGAL_RECONSENT_TEXT = (
    "平台的用户协议或隐私政策更新了，请先在平台页面上阅读并同意，再使用 AI 助手。"
)


class AssistantError(Exception):
    def __init__(
        self, code: str, message: str, status: int, *, headers: dict[str, str] | None = None
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status

        self.headers = headers or {}


def _envelope(
    request: Request, code: str, message: str, status: int, headers: dict[str, str] | None = None
) -> JSONResponse:
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    body = {"error": {"code": code, "message": message, "request_id": request_id}}
    return JSONResponse(
        body, status_code=status, headers={**(headers or {}), "X-Request-Id": request_id}
    )


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AssistantError)
    async def _assistant_error(request: Request, exc: AssistantError) -> JSONResponse:
        return _envelope(request, exc.code, exc.message, exc.status, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
        return _envelope(request, "INVALID_REQUEST", "请求参数无效", 422)
