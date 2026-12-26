# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.test_code_approval import requested
from tests.test_code_publish import my_draft, publish
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


def cleanup(env: Env, user: str = "maint", **body: object):
    return env.call("POST", "/changes/cleanup", user, json=body)


def old(env: Env, change: str, days: int = 40) -> None:
    with env.factory.begin() as session:
        session.execute(
            text(
                "UPDATE code_change SET updated_at = now() - make_interval(days => :d) WHERE id = :i"
            ),
            {"d": days, "i": change},
        )


def manual(env: Env, user: str = "writer", title: str = "旧变更", path: str = "old.md") -> str:
    change = env.change(user, title)
    env.write(change, path, "x\n", user)
    env.ok("POST", f"/changes/{change}/commit", user, json={"message": "保存"})
    return change


def status_of(env: Env, change: str) -> str:
    return env.ok("GET", f"/changes/{change}", "maint")["status"]


def test_cleanup_closes_old_untouched_manual_changes(env: Env) -> None:
    stale = manual(env)
    old(env, stale)
    result = cleanup(env)
    assert result.status_code == 200 and result.json() == {"closed": 1}
    assert status_of(env, stale) == "closed"
    assert cleanup(env).json() == {"closed": 0}


def test_cleanup_keeps_everything_else(env: Env) -> None:
    recent = manual(env, path="recent.md")
    old(env, recent, days=5)
    unsaved = env.change("writer", "还有没提交的保存")
    env.write(unsaved, "pending.md", "x\n", "writer")
    old(env, unsaved)
    waiting = requested(env, "writer2", "w.md", "w\n")
    old(env, waiting)
    editing = my_draft(env, "maint", "e.md", "e\n")
    env.ok("POST", f"/changes/{editing}/commit", "maint", json={"message": "保存"})
    old(env, editing)
    merged = manual(env, path="done.md")
    env.ok("POST", f"/changes/{merged}/submit", "writer")
    env.ok("POST", f"/changes/{merged}/reviews", "maint", json={"state": "approved"})
    env.ok("POST", f"/changes/{merged}/merge", "maint")
    old(env, merged)
    assert cleanup(env).json() == {"closed": 0}
    for change, expected in (
        (recent, "open"),
        (unsaved, "open"),
        (waiting, "review"),
        (editing, "open"),
        (merged, "merged"),
    ):
        assert status_of(env, change) == expected


def test_cleanup_respects_the_days_argument(env: Env) -> None:
    change = manual(env)
    old(env, change, days=10)
    assert cleanup(env, days=30).json() == {"closed": 0}
    assert cleanup(env, days=7).json() == {"closed": 1}


def test_cleanup_validates_days_and_access(env: Env) -> None:
    assert cleanup(env, days=0).status_code == 422
    assert cleanup(env, days=99999).status_code == 422
    assert cleanup(env, "writer").status_code == 403
    assert cleanup(env, "reader").status_code == 403
    assert env.call("POST", "/changes/cleanup", "maint", json={"nope": 1}).status_code == 422


def test_cleanup_is_audited_per_change(env: Env) -> None:
    first, second = manual(env, path="a.md"), manual(env, path="b.md")
    old(env, first)
    old(env, second)
    assert cleanup(env).json() == {"closed": 2}
    with env.factory.begin() as session:
        rows = (
            session.execute(
                text(
                    "SELECT resource FROM audit_log WHERE action = 'code.change.close' ORDER BY resource"
                )
            )
            .scalars()
            .all()
        )
    assert set(rows) >= {first, second}


def test_a_closed_change_can_be_reopened(env: Env) -> None:
    change = manual(env)
    old(env, change)
    cleanup(env)
    env.ok("POST", f"/changes/{change}/reopen", "writer")
    assert status_of(env, change) == "open"


def test_publish_does_not_trip_over_the_cleanup(env: Env) -> None:
    mine = my_draft(env, "maint")
    old(env, mine)
    assert cleanup(env).json() == {"closed": 0}
    assert publish(env, mine, "maint")["state"] == "published"
