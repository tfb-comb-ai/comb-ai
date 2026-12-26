# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest

from tests.test_code_deploy import codes, dataset, drop, model, request, run, ship
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_preview import env as live_env  # noqa: F401
from tests.test_code_repository import Env, default_env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

UNAVAILABLE = (422, "该语义模型尚未发布或不可访问", {"reason": "source_unavailable"})


def ask(e: Env, user: str, model_id: str, view: str = "revenue") -> tuple[int, str, dict | None]:
    got = e.client.post(
        "/api/v1/query",
        headers=e.auth(user),
        json={"model_id": model_id, "view": view, "query": {"measures": [f"{view}.n"]}},
    )
    error = got.json().get("error") or {}
    return got.status_code, error.get("message", ""), error.get("params")


def published(e: Env) -> str:
    sales, finance = codes(e)
    ship(e, [("dataset", sales, dataset(e), {}), ("model", finance, model(e), {})])
    assert run(e, request(e)).status == "succeeded"
    assert ask(e, "reader", finance)[0] == 200
    return finance


def test_model_taken_down_by_a_real_deployment(live_env: Env) -> None:
    e = live_env
    finance = published(e)

    status, _, params = ask(e, "reader", finance, view="old_name")
    assert (status, (params or {}).get("reason")) == (422, "source_unavailable")

    drop(e, [("model", finance)])
    done = run(e, request(e))
    assert done.status == "succeeded", done.error
    for user in ("reader", "outsider", "stranger"):
        assert ask(e, user, finance) == UNAVAILABLE
    assert ask(e, "reader", "never_existed") == UNAVAILABLE


def test_revoked_access_is_never_called_taken_down(live_env: Env) -> None:
    e = live_env
    finance = published(e)
    saved = e.client.put(
        f"/api/v1/spaces/{e.sid}/resources/model/{finance}/access",
        headers=e.auth(),
        json={
            "expected_revision": 0,
            "inherit": True,
            "grants": [
                {
                    "subject_type": "user",
                    "subject_id": "reader",
                    "actions": ["use"],
                    "effect": "deny",
                }
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    status, message, params = ask(e, "reader", finance)
    assert (status, params) == (403, None), "模型还在：照旧明说没权限"
    assert "下线" not in message

    assert ask(e, "maint", finance)[0] == 200
    removed = e.client.delete(f"/api/v1/spaces/{e.sid}/members/maint", headers=e.auth())
    assert removed.status_code == 204, removed.text
    assert ask(e, "maint", finance) == UNAVAILABLE

    drop(e, [("model", finance)])
    assert run(e, request(e)).status == "succeeded"
    assert ask(e, "reader", finance) == UNAVAILABLE, "撤权之后又下线：仍不说原因"
