from __future__ import annotations

import uuid

import httpx
import pytest
from fastapi.testclient import TestClient

from shuzi_assistant import store
from shuzi_assistant.app import create_app
from shuzi_assistant.config import Settings
from shuzi_assistant.db import Database
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.types import NewMessage
from tests.conftest import TEST_URL
from tests.test_chat import new_session, run_db

pytestmark = pytest.mark.integration


def make_client(window: int | None, calls: list[str] | None = None, transport=None) -> TestClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request.url.path)
        if request.url.path == "/api/v1/auth/me":
            who = {
                "tenant_id": "default",
                "actor_id": "u1",
                "role": "viewer",
                "display_name": "张三",
            }
            return httpx.Response(200, json=who)
        if request.url.path == "/api/v1/ai/llm/info":
            if window == -1:
                return httpx.Response(404, json={"error": {}})
            return httpx.Response(200, json={"model": "m", "context_window": window})
        return httpx.Response(404)

    platform = PlatformClient(
        "http://platform", transport=transport or httpx.MockTransport(handler)
    )
    app = create_app(
        platform=platform,
        db=Database(TEST_URL),
        settings=Settings(platform_url="http://platform", database_url=TEST_URL),
    )
    return TestClient(app)


def ask(client: TestClient, session_id, token: str = "tok-ok"):
    return client.get(
        f"/api/v1/assistant/sessions/{session_id}/context",
        headers={"Authorization": f"Bearer {token}"},
    )


def seed(usages: list[dict | None]) -> uuid.UUID:
    sid = new_session()

    async def go(s):
        parent = None
        for usage in usages:
            [row] = await store.append_messages(
                s,
                sid,
                parent,
                [NewMessage(id=uuid.uuid4(), role="assistant", parts=[], usage=usage)],
            )
            parent = row.id

    run_db(go)
    return sid


def test_used_is_the_last_requests_whole_input(clean_database):
    sid = seed([{"input_tokens": 100}, {"input_tokens": 4200, "output_tokens": 30}, None])
    with make_client(128_000) as client:
        body = ask(client, sid).json()
    assert body == {
        "used_tokens": 4200,
        "window": 128_000,
        "compacted": False,
        "summary": None,
        "kept_from": None,
        "usage_total": {"input_tokens": 100, "output_tokens": 0, "cost": None, "currency": None},
    }


def test_no_usage_yet_is_zero_and_unknown_window_is_null(clean_database):
    sid = seed([])
    with make_client(-1) as client:
        body = ask(client, sid).json()
    assert body == {
        "used_tokens": 0,
        "window": None,
        "compacted": False,
        "summary": None,
        "kept_from": None,
        "usage_total": {"input_tokens": 0, "output_tokens": 0, "cost": None, "currency": None},
    }


def test_other_users_session_is_404(clean_database):
    sid = seed([{"input_tokens": 5}])

    def other(request: httpx.Request) -> httpx.Response:
        who = {"tenant_id": "default", "actor_id": "u2", "role": "viewer", "display_name": "李四"}
        return httpx.Response(200, json=who)

    with make_client(1, transport=httpx.MockTransport(other)) as client:
        assert ask(client, sid).status_code == 404


def test_platform_window_is_cached_for_a_minute(clean_database):
    sid = seed([{"input_tokens": 5}])
    calls: list[str] = []
    with make_client(1000, calls) as client:
        ask(client, sid)
        ask(client, sid)
    assert calls.count("/api/v1/ai/llm/info") == 1
