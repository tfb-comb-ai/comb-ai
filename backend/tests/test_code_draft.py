# ruff: noqa: F811  pytest


from __future__ import annotations

import importlib.util
import uuid
from pathlib import Path

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

MIGRATION = Path(__file__).parent.parent / "db" / "migrations" / "versions"


def insert_change(
    env: Env, repo_id: str, user: str, *, origin: str, status: str = "open", updated: str = "now()"
) -> str:

    change_id = str(uuid.uuid4())
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO code_change (id, tenant_id, repo_id, title, description, status, "
                "branch, conflicts, contributors, created_by, origin, updated_at) "
                "VALUES (:id, :tenant, :repo, 't', '', :status, :branch, '[]', '[]', :user, "
                f":origin, {updated})"
            ),
            {
                "id": change_id,
                "tenant": env.tenant,
                "repo": repo_id,
                "status": status,
                "branch": f"refs/heads/changes/{change_id}",
                "user": user,
                "origin": origin,
            },
        )
    return change_id


def set_status(env: Env, change_id: str, status: str) -> None:
    with env.factory.begin() as session:
        session.execute(
            text("UPDATE code_change SET status = :s WHERE id = :id"),
            {"s": status, "id": change_id},
        )


def origin_of(env: Env, change_id: str) -> str:
    with env.factory() as session:
        return session.execute(
            text("SELECT origin FROM code_change WHERE id = :id"), {"id": change_id}
        ).scalar_one()


def test_draft_origin_is_unique_per_user_per_repo_while_open_or_in_review(env: Env) -> None:
    repo = env.ok("GET", "", "writer")["id"]
    first = insert_change(env, repo, "writer", origin="draft")
    with pytest.raises(IntegrityError):
        insert_change(env, repo, "writer", origin="draft")

    set_status(env, first, "review")
    with pytest.raises(IntegrityError):
        insert_change(env, repo, "writer", origin="draft")

    insert_change(env, repo, "writer", origin="manual")
    insert_change(env, repo, "writer2", origin="draft")

    set_status(env, first, "merged")
    insert_change(env, repo, "writer", origin="draft")


def test_origin_only_allows_manual_or_draft(env: Env) -> None:
    repo = env.ok("GET", "", "writer")["id"]
    with pytest.raises(IntegrityError):
        insert_change(env, repo, "writer", origin="robot")


def test_changes_created_through_the_api_are_manual_and_expose_their_origin(env: Env) -> None:
    change = env.change("writer")
    assert env.ok("GET", f"/changes/{change}", "writer")["origin"] == "manual"
    assert origin_of(env, change) == "manual"


def load_migration():
    spec = importlib.util.spec_from_file_location(
        "migration_0144", MIGRATION / "0144_code_change_origin.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_marks_the_latest_open_change_of_each_author_as_draft(env: Env) -> None:

    repo = env.ok("GET", "", "writer")["id"]
    older = insert_change(env, repo, "writer", origin="manual", updated="now() - interval '2 hour'")
    newer = insert_change(env, repo, "writer", origin="manual", updated="now() - interval '1 hour'")
    in_review = insert_change(env, repo, "writer", origin="manual", status="review")
    merged = insert_change(env, repo, "writer", origin="manual", status="merged")
    other_user = insert_change(env, repo, "writer2", origin="manual")
    migration = load_migration()
    for _ in range(2):
        with env.factory.begin() as session:
            migration.backfill(session.execute)
        assert {
            name: origin_of(env, change_id)
            for name, change_id in {
                "older": older,
                "newer": newer,
                "in_review": in_review,
                "merged": merged,
                "other_user": other_user,
            }.items()
        } == {
            "older": "manual",
            "newer": "draft",
            "in_review": "manual",
            "merged": "manual",
            "other_user": "draft",
        }


def draft(env: Env, user: str = "writer") -> dict | None:
    return env.ok("GET", "/draft", user)


def test_ensure_draft_is_idempotent_and_per_user(env: Env) -> None:
    assert draft(env) is None
    first = env.ok("POST", "/draft", "writer")
    again = env.ok("POST", "/draft", "writer")
    assert first["id"] == again["id"] and first["status"] == "open" and first["changed"] == 0
    assert draft(env)["id"] == first["id"]
    other = env.ok("POST", "/draft", "writer2")
    assert other["id"] != first["id"]
    assert origin_of(env, first["id"]) == "draft"
    assert draft(env, "writer2")["id"] == other["id"]


def test_a_reader_cannot_have_a_draft(env: Env) -> None:
    assert env.call("POST", "/draft", "reader").status_code == 403
    assert draft(env, "reader") is None
    assert env.call("GET", "/draft", "outsider").status_code == 403


def test_draft_counts_changed_resources_not_files(env: Env) -> None:

    change = env.ok("POST", "/draft", "writer")["id"]
    env.write(change, "sales_data/dataset.yaml", "name: 销售\n", "writer")
    env.write(change, "sales_data/tables/orders.sql", "select 1\n", "writer")
    assert draft(env)["changed"] == 1
    env.write(change, "notes.md", "hello\n", "writer")
    assert draft(env)["changed"] == 2
    env.write(change, "other_data/dataset.yaml", "name: 别的\n", "writer")
    assert draft(env)["changed"] == 3


def test_a_draft_in_review_is_still_my_draft(env: Env) -> None:
    change = env.ok("POST", "/draft", "writer")["id"]
    env.write(change, "notes.md", "hello\n", "writer")
    env.ok("POST", f"/changes/{change}/submit", "writer")
    state = draft(env)
    assert state["id"] == change and state["status"] == "review"
    assert env.ok("POST", "/draft", "writer")["id"] == change
    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    env.ok("POST", f"/changes/{change}/merge", "maint")
    assert draft(env) is None
    assert env.ok("POST", "/draft", "writer")["id"] != change


def test_manual_changes_are_not_the_draft(env: Env) -> None:
    manual = env.change("writer", "命名变更")
    assert draft(env) is None
    created = env.ok("POST", "/draft", "writer")
    assert created["id"] != manual


def test_discard_closes_the_draft_and_is_idempotent(env: Env) -> None:
    change = env.ok("POST", "/draft", "writer")["id"]
    env.write(change, "notes.md", "hello\n", "writer")
    assert env.call("DELETE", "/draft", "writer").status_code == 204
    assert draft(env) is None
    assert env.ok("GET", f"/changes/{change}", "writer")["status"] == "closed"
    assert env.call("DELETE", "/draft", "writer").status_code == 204
    assert env.ok("POST", "/draft", "writer")["id"] != change


def test_reopening_a_closed_draft_is_refused_while_another_draft_exists(env: Env) -> None:
    old = env.ok("POST", "/draft", "writer")["id"]
    env.call("DELETE", "/draft", "writer")
    env.ok("POST", "/draft", "writer")
    assert env.call("POST", f"/changes/{old}/reopen", "writer").status_code == 409
    env.call("DELETE", "/draft", "writer")
    assert env.ok("POST", f"/changes/{old}/reopen", "writer")["status"] == "open"


def test_concurrent_ensure_returns_one_draft(env: Env) -> None:
    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(4) as pool:
        responses = list(pool.map(lambda _: env.call("POST", "/draft", "writer"), range(4)))
    assert {r.status_code for r in responses} == {200}
    assert len({r.json()["id"] for r in responses}) == 1
    with env.factory() as session:
        count = session.execute(
            text(
                "SELECT count(*) FROM code_change WHERE origin = 'draft' AND created_by = 'writer' "
                "AND tenant_id = :t AND status IN ('open', 'review')"
            ),
            {"t": env.tenant},
        ).scalar_one()
    assert count == 1
