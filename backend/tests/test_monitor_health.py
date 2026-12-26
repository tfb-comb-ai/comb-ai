from __future__ import annotations

from collections.abc import Callable, Iterator
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from apps.api import health

SECRET = "zz-secret-host-10.9.8.7:5432"


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, int]]:
    health.clear_cache()
    counted: dict[str, int] = {}

    def ok(name: str, extra: dict[str, Any] | None = None) -> Callable[[], Any]:
        def check() -> dict[str, Any] | None:
            counted[name] = counted.get(name, 0) + 1
            return extra

        return check

    monkeypatch.setattr(
        health,
        "get_settings",
        lambda: SimpleNamespace(
            cube_snapshot_database_url="postgresql+psycopg://u@db:5432/q",
            database_url="postgresql+psycopg://u@db:5432/p",
            assistant_url="http://assistant:8001",
        ),
    )
    monkeypatch.setattr(health, "_database", ok("database"))
    monkeypatch.setattr(health, "_query_db", ok("query_db"))
    monkeypatch.setattr(health, "_cube", ok("cube", {"online": 2}))
    monkeypatch.setattr(health, "_data", ok("data"))
    monkeypatch.setattr(health, "_scheduler", ok("scheduler", {"last_beat_seconds": 12}))
    monkeypatch.setattr(health, "_assistant", ok("assistant"))
    yield counted
    health.clear_cache()


def client() -> TestClient:
    app = FastAPI()
    app.include_router(health.router, prefix="/api/v1")
    return TestClient(app)


def boom(*_: object) -> None:
    raise RuntimeError(SECRET)


def test_all_up(calls: dict[str, int]) -> None:
    response = client().get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "up"
    assert body["checked_at"].endswith("+00:00")
    assert set(body["components"]) == {
        "database",
        "cube",
        "query_db",
        "data",
        "scheduler",
        "assistant",
    }
    assert body["components"]["cube"]["online"] == 2
    assert body["components"]["scheduler"]["last_beat_seconds"] == 12
    assert all(isinstance(c["ms"], int) for c in body["components"].values())


def test_database_down_is_503_without_error_text(
    calls: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(health, "_database", boom)
    response = client().get("/api/v1/health")
    assert response.status_code == 503
    assert response.json()["status"] == "down"
    assert response.json()["components"]["database"]["status"] == "down"
    assert SECRET not in response.text
    assert "10.9.8.7" not in response.text


def test_scheduler_stale_is_degraded(
    calls: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    def stale() -> None:
        raise health.DownError(f"心跳过期 {SECRET}", {"last_beat_seconds": 900})

    monkeypatch.setattr(health, "_scheduler", stale)
    response = client().get("/api/v1/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "degraded"
    assert body["components"]["scheduler"] == {
        "status": "down",
        "ms": body["components"]["scheduler"]["ms"],
        "last_beat_seconds": 900,
    }
    assert SECRET not in response.text


def test_assistant_unreachable_is_degraded(
    calls: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(health, "_assistant", boom)
    response = client().get("/api/v1/health")
    assert response.status_code == 200
    assert response.json()["status"] == "degraded"
    assert SECRET not in response.text


def test_same_query_db_reuses_database(
    calls: dict[str, int], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        health,
        "get_settings",
        lambda: SimpleNamespace(
            cube_snapshot_database_url="postgresql+psycopg://reader@db:5432/p",
            database_url="postgresql+psycopg://u:pw@db:5432/p",
            assistant_url="",
        ),
    )
    monkeypatch.setattr(health, "_database", boom)
    response = client().get("/api/v1/health")
    body = response.json()
    assert response.status_code == 503
    assert body["components"]["query_db"]["status"] == "down"
    assert "query_db" not in calls
    assert "assistant" not in body["components"]


def test_cached_for_ten_seconds(calls: dict[str, int]) -> None:
    c = client()
    for _ in range(3):
        assert c.get("/api/v1/health").status_code == 200
    assert calls["database"] == 1
    health._cached = (health._cached[0] - 11, *health._cached[1:])  # type: ignore[index]
    c.get("/api/v1/health")
    assert calls["database"] == 2
