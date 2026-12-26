from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Any

import pytest

from contracts.code import CodeDeploymentRequest
from contracts.errors import ConflictError
from modules.codebase import deploy, service
from modules.governance.tokens import Principal
from tests.test_code_repository import default_env  # noqa: F401

pytestmark = pytest.mark.integration


def _race(env, calls: list[Callable[[Any], Any]]) -> list[Any]:  # noqa: F811

    barrier = threading.Barrier(len(calls), timeout=30)
    results: list[Any] = [None] * len(calls)

    def work(index: int) -> None:
        try:
            barrier.wait()
            with env.factory.begin() as session:
                session.info["tenant_id"] = env.tenant
                results[index] = calls[index](session)
        except Exception as exc:  # noqa: BLE001
            results[index] = exc

    threads = [threading.Thread(target=work, args=(i,)) for i in range(len(calls))]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(60)
    return results


def _person(env, user: str, *, admin: bool = False) -> Principal:  # noqa: F811
    return Principal(
        actor_type="user", actor_id=user, role="admin" if admin else "viewer", tenant_id=env.tenant
    )


def test_two_simultaneous_merges_both_land_on_main(default_env) -> None:  # noqa: F811
    env = default_env
    changes = []
    for index in range(2):
        change = env.change("writer")
        env.write(change, f"notes/{index}.md", f"第 {index} 份\n", "writer")
        env.ok("POST", f"/changes/{change}/submit", "writer")
        env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
        changes.append(change)
    maint = _person(env, "maint")
    results = _race(env, [lambda s, c=c: service.merge(s, maint, env.sid, c) for c in changes])
    assert not [r for r in results if isinstance(r, Exception)], results

    for index in range(2):
        assert env.main_text(f"notes/{index}.md") == f"第 {index} 份\n"
    history = {item["sha"] for item in env.ok("GET", "/history")}
    assert {r.merge_commit for r in results} <= history


def test_two_simultaneous_deployments_one_queues_the_other_conflicts(default_env) -> None:  # noqa: F811

    env = default_env
    env.ok("GET", "/environments")
    admin = _person(env, "owner", admin=True)

    change = env.change("writer")
    env.write(change, "notes/deploy.md", "部署\n", "writer")
    env.ok("POST", f"/changes/{change}/submit", "writer")
    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    env.ok("POST", f"/changes/{change}/merge", "maint")
    history = env.ok("GET", "/history")
    assert len(history) >= 2
    same = _race(
        env,
        [
            lambda s: deploy.request_deployment(
                s, admin, env.sid, "production", CodeDeploymentRequest()
            )
            for _ in range(2)
        ],
    )
    assert not [r for r in same if isinstance(r, Exception)], same
    assert same[0].id == same[1].id, "同一个请求同时到：同一单"
    active = env.ok("GET", "/environments")[0]["active"]
    assert active and active["id"] == same[0].id

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        from db.code_models import CodeDeployment

        session.get(CodeDeployment, same[0].id).status = "cancelled"
    first = history[-1]["sha"]
    results = _race(
        env,
        [
            lambda s: deploy.request_deployment(
                s, admin, env.sid, "production", CodeDeploymentRequest()
            ),
            lambda s: deploy.request_deployment(
                s, admin, env.sid, "production", CodeDeploymentRequest(commit=first)
            ),
        ],
    )
    wins = [r for r in results if not isinstance(r, Exception)]
    losses = [r for r in results if isinstance(r, ConflictError)]
    assert len(wins) == 1 and len(losses) == 1, results
    active = env.ok("GET", "/environments")[0]["active"]
    assert active and active["id"] == wins[0].id
