from __future__ import annotations

import asyncio
import io
import json
import threading
import time
from collections.abc import Callable
from typing import Any

import httpx
import pytest
from fastapi import FastAPI

from apps.api.deps import get_principal
from apps.api.loop_watch import LoopWatch
from apps.api.routers import dataset_collections as collections_router
from apps.api.routers import row_policies, uploads
from contracts.errors import ConflictError
from modules.codebase import migration
from modules.data_platform import downloads, jdbc_drivers, tabular
from modules.governance import content_guard, llm_gateway, mcp_oauth, oauth2_login, oidc
from modules.governance.tokens import DEV_PRINCIPAL

WAIT_SECONDS = 4.0


class Gate:
    def __init__(self) -> None:
        self.entered = threading.Event()
        self.release = threading.Event()
        self.released: bool | None = None

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        self.entered.set()
        self.released = self.release.wait(WAIT_SECONDS)
        raise ConflictError("到此为止")


def _app() -> FastAPI:
    from apps.api.main import create_app

    app = create_app()
    app.dependency_overrides[get_principal] = lambda: DEV_PRINCIPAL
    return app


async def _answers_meanwhile(app: FastAPI, gate: Gate, send: Callable[[httpx.AsyncClient], Any]):
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        slow = asyncio.create_task(send(client))
        while not gate.entered.is_set() and not slow.done():
            await asyncio.sleep(0.01)
        assert gate.entered.is_set(), f"没走到要等的那一步：{slow.result().text[:300]}"
        assert (await client.get("/health")).status_code == 200
        gate.release.set()
        return await slow


def _file(content: bytes = b"a,b\n1,2\n") -> dict[str, Any]:
    return {"file": ("表.csv", io.BytesIO(content), "text/csv")}


_COMMIT = json.dumps(
    {
        "dataset_id": "loop_x",
        "name": "x",
        "sheet": "表",
        "primary_key": ["a"],
        "columns": [{"column": "a", "label": "a", "type": "string"}],
        "existing": True,
    }
)


CASES: dict[str, tuple[Any, str, Callable[[httpx.AsyncClient], Any]]] = {
    "工厂包导入": (
        migration,
        "stage_import",
        lambda c: c.post("/api/v1/spaces/s/code/factory-import", files=_file()),
    ),
    "上传预览：授权": (
        uploads,
        "_require_preview",
        lambda c: c.post("/api/v1/uploads/preview", files=_file()),
    ),
    "上传预览：解析": (
        tabular,
        "parse",
        lambda c: c.post("/api/v1/uploads/preview", files=_file()),
    ),
    "上传预览：结果转 JSON": (
        uploads,
        "_jsonable",
        lambda c: c.post("/api/v1/uploads/preview", files=_file()),
    ),
    "上传落地": (
        uploads,
        "_authorize_upload",
        lambda c: c.post("/api/v1/uploads", files=_file(), data={"payload": _COMMIT}),
    ),
    "上传对比": (
        uploads,
        "_authorize_upload",
        lambda c: c.post("/api/v1/uploads/diff", files=_file(), data={"payload": _COMMIT}),
    ),
    "权限表上传": (
        row_policies,
        "_policy",
        lambda c: c.post("/api/v1/row-policies/p/upload", files=_file()),
    ),
    "数据集来源暂存": (
        collections_router,
        "bind_dataset_space",
        lambda c: c.post("/api/v1/dataset-collections/uploads", files=_file()),
    ),
    "下载中心文件": (
        downloads,
        "submit",
        lambda c: c.post("/api/v1/downloads/files", files=_file(), data={"title": "a.csv"}),
    ),
    "JDBC 驱动": (
        jdbc_drivers,
        "upload",
        lambda c: c.post("/api/v1/admin/drivers/jdbc", files=_file()),
    ),
    "OAuth 注册": (
        mcp_oauth,
        "register",
        lambda c: c.post("/api/v1/oauth/register", json={}),
    ),
    "OAuth 换令牌": (mcp_oauth, "token", lambda c: c.post("/api/v1/oauth/token", data={"a": "b"})),
    "OAuth 撤销": (mcp_oauth, "revoke", lambda c: c.post("/api/v1/oauth/revoke", data={"a": "b"})),
    "SSO 登录": (oidc, "get_provider", lambda c: c.get("/api/v1/auth/login/x")),
    "SSO 回调": (oidc, "get_provider", lambda c: c.get("/api/v1/auth/callback/x")),
    "客户端免登": (
        oidc,
        "get_provider",
        lambda c: c.post("/api/v1/auth/code/x", json={"code": "c"}),
    ),
    "内容安全测试": (
        content_guard,
        "for_test",
        lambda c: c.post("/api/v1/admin/ai-settings/content-guard/test", json={"secret_id": "a"}),
    ),
}


@pytest.mark.integration
@pytest.mark.parametrize("name", CASES)
def test_other_requests_are_answered_meanwhile(name: str, monkeypatch: pytest.MonkeyPatch) -> None:
    module, attribute, send = CASES[name]
    gate = Gate()
    monkeypatch.setattr(module, attribute, gate)
    asyncio.run(_answers_meanwhile(_app(), gate, send))
    assert gate.released, "干活期间别的请求没有得到应答：这一步占住了事件循环"


@pytest.mark.integration
def test_doubao_app_token_exchange_does_not_block(monkeypatch: pytest.MonkeyPatch) -> None:

    from modules.governance import doubao_app

    gate = Gate()
    monkeypatch.setattr(doubao_app, "fetch_token", gate)
    body = {"app_id": "db_app_x", "code": "a.b"}
    asyncio.run(
        _answers_meanwhile(
            _app(), gate, lambda c: c.post("/api/v1/doubao/auth/fetch_token", json=body)
        )
    )
    assert gate.released


@pytest.mark.integration
def test_plugin_upload_does_not_block(monkeypatch: pytest.MonkeyPatch) -> None:

    from apps.api.routers import capabilities

    gate = Gate()
    monkeypatch.setattr(capabilities.service, "install_package", gate)
    asyncio.run(
        _answers_meanwhile(
            _app(), gate, lambda c: c.post("/api/v1/capabilities/packages", files=_file())
        )
    )
    assert gate.released


@pytest.mark.integration
def test_sso_callback_second_half_does_not_block(monkeypatch: pytest.MonkeyPatch) -> None:

    from types import SimpleNamespace

    from apps.api.routers import auth
    from contracts.oidc import PROTOCOL_OAUTH2

    gate = Gate()
    provider = SimpleNamespace(id="x", display_name="x", protocol=PROTOCOL_OAUTH2)
    monkeypatch.setattr(oidc, "get_provider", lambda *_: provider)
    monkeypatch.setattr(oauth2_login, "complete", lambda *_: {"sub": "1"})
    monkeypatch.setattr(oidc, "extract_identity", lambda *_: SimpleNamespace())
    monkeypatch.setattr(auth, "_sign_in", gate)
    asyncio.run(_answers_meanwhile(_app(), gate, lambda c: c.get("/api/v1/auth/callback/x")))
    assert gate.released


def _gateway_plan() -> llm_gateway._Plan:
    return llm_gateway._Plan.__new__(llm_gateway._Plan)


def test_gateway_accounting_does_not_block(monkeypatch: pytest.MonkeyPatch) -> None:

    entered, release = threading.Event(), threading.Event()
    seen: list[bool] = []

    def slow_account(*_: Any) -> None:
        entered.set()
        seen.append(release.wait(WAIT_SECONDS))

    monkeypatch.setattr(llm_gateway, "_account", slow_account)
    monkeypatch.setattr(
        llm_gateway,
        "UPSTREAM_TRANSPORT",
        httpx.MockTransport(lambda _r: httpx.Response(200, content=b"{}")),
    )
    plan = _gateway_plan()
    for key, value in {
        "url": "http://llm.test", "headers": {}, "body": {}, "stream": False, "guard": None,
        "protocol": "openai", "convert": False, "model": "m", "ids": None, "input_chars": 0,
    }.items():  # fmt: skip
        object.__setattr__(plan, key, value)

    async def run() -> None:
        async def consume() -> None:
            async for _ in llm_gateway._relay(DEV_PRINCIPAL, plan, None):  # type: ignore[arg-type]
                pass

        task = asyncio.create_task(consume())
        while not entered.is_set():
            await asyncio.sleep(0.01)
        release.set()
        await task

    asyncio.run(run())
    assert seen == [True]


def test_loop_watch_reports_where_it_is_stuck(monkeypatch: pytest.MonkeyPatch) -> None:
    from apps.api import loop_watch

    events: list[tuple[str, dict[str, Any]]] = []

    class Log:
        def warning(self, event: str, **fields: Any) -> None:
            events.append((event, fields))

    monkeypatch.setattr(loop_watch, "logger", Log())

    async def run() -> None:
        watch = LoopWatch(threshold=0.5)
        watch.start()
        await asyncio.sleep(0.8)
        assert events == []
        time.sleep(2)
        await asyncio.sleep(0.6)
        watch.stop()

    asyncio.run(run())
    assert [e for e, _ in events] == ["event_loop_blocked", "event_loop_recovered"]
    assert "time.sleep(2)" in events[0][1]["stack"] and events[0][1]["pid"]
    assert 1.5 < events[1][1]["blocked_seconds"] < 4
