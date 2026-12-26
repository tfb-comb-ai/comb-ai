from __future__ import annotations

import pytest
from sqlalchemy import delete

from db.code_models import TenantQuota
from tests.test_code_repository import env  # noqa: F401

pytestmark = pytest.mark.integration


@pytest.fixture
def limit(env):  # noqa: F811
    def set_quota(**values: int) -> None:
        with env.factory.begin() as session:
            row = session.get(TenantQuota, env.tenant) or TenantQuota(
                tenant_id=env.tenant, updated_by="test"
            )
            for key, value in values.items():
                setattr(row, key, value)
            session.add(row)

    yield set_quota
    with env.factory.begin() as session:
        session.execute(delete(TenantQuota).where(TenantQuota.tenant_id == env.tenant))


def _save(env, change: str, path: str, content: str):  # noqa: F811
    current = env.call("GET", "/file", "writer", params={"path": path, "change": change})
    expected = current.json()["blob"] if current.status_code == 200 else None
    return env.save(change, path, content, "writer", expected)


def test_file_count_blocks_growth_but_not_edits_of_an_over_quota_repo(env, limit) -> None:  # noqa: F811
    limit(max_repo_files=3)
    change = env.change("writer")
    assert _save(env, change, "a.sql", "SELECT 1\n").status_code == 200
    assert _save(env, change, "b.sql", "SELECT 2\n").status_code == 200
    third = _save(env, change, "c.sql", "SELECT 3\n")
    assert third.status_code == 400 and "上限 3 个" in third.text

    limit(max_repo_files=2)
    assert _save(env, change, "a.sql", "SELECT 11\n").status_code == 200
    assert _save(env, change, "c.sql", "SELECT 3\n").status_code == 400
    blob = env.call("GET", "/file", "writer", params={"path": "b.sql", "change": change})
    deleted = env.call(
        "DELETE",
        f"/changes/{change}/files",
        "writer",
        params={"path": "b.sql", "expected_blob": blob.json()["blob"]},
    )
    assert deleted.status_code in (200, 204), deleted.text


def test_repository_size_counts_file_bytes(env, limit) -> None:  # noqa: F811
    limit(max_repo_bytes=200)
    change = env.change("writer")
    assert _save(env, change, "small.sql", "SELECT 1\n").status_code == 200
    big = _save(env, change, "big.sql", "-- " + "x" * 300 + "\n")
    assert big.status_code == 400 and "MiB" in big.text


def test_open_changes_are_capped_until_one_closes(env, limit) -> None:  # noqa: F811
    limit(max_open_changes=2)
    first = env.change("writer")
    env.change("writer")
    blocked = env.call("POST", "/changes", "writer", json={"title": "第三个"})
    assert blocked.status_code == 400 and "上限 2 个" in blocked.text
    env.ok("POST", f"/changes/{first}/close", "writer")
    env.change("writer")


def test_merge_is_checked_against_main_not_just_the_change(env, limit) -> None:  # noqa: F811

    limit(max_repo_files=2)
    first, second = env.change("writer"), env.change("writer2")
    env.write(first, "a.sql", "SELECT 1\n", "writer")
    env.write(second, "b.sql", "SELECT 2\n", "writer2")
    env.ship(first, "writer")
    env.ok("POST", f"/changes/{second}/submit", "writer2")
    env.ok("POST", f"/changes/{second}/reviews", "maint", json={"state": "approved"})
    merged = env.call("POST", f"/changes/{second}/merge", "maint")
    assert merged.status_code == 400 and "上限 2 个" in merged.text


def test_usage_reports_main_line_against_the_tenant_quota(env, limit) -> None:  # noqa: F811
    limit(max_repo_files=50, max_open_changes=7)
    change = env.change("writer")
    assert _save(env, change, "a.sql", "SELECT 1\n").status_code == 200
    usage = env.ok("GET", "/usage", "reader")
    assert usage["files"] == 1 and usage["max_files"] == 50
    assert usage["bytes"] == len("format: 1\n")
    assert usage["open_changes"] == 1 and usage["max_open_changes"] == 7
