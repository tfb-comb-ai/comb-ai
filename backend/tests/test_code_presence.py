# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.test_code_publish import my_draft
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

RES = {"kind": "dataset", "code": "sales"}


def beat(env: Env, user: str, **body: str) -> dict:
    return env.ok("PUT", "/presence", user, json=body or RES)


def others(env: Env, user: str, **params: str) -> dict:
    return env.ok("GET", "/presence", user, params=params or RES)


def names(result: dict) -> list[str]:
    return [o["user_id"] for o in result["others"]]


def age(env: Env, user: str, seconds: int, code: str = "sales") -> None:
    with env.factory.begin() as session:
        session.execute(
            text(
                "UPDATE code_presence SET last_seen_at = now() - make_interval(secs => :s) "
                "WHERE user_id = :u AND resource_code = :c"
            ),
            {"s": seconds, "u": user, "c": code},
        )


def test_beats_show_each_other_but_never_yourself(env: Env) -> None:
    assert beat(env, "maint")["others"] == []
    seen = beat(env, "maint2")
    assert names(seen) == ["maint"] and seen["others"][0]["user_name"]
    assert names(beat(env, "maint")) == ["maint2"]
    assert names(others(env, "maint")) == ["maint2"]


def test_presence_is_per_resource(env: Env) -> None:
    beat(env, "maint")
    assert beat(env, "maint2", kind="dataset", code="other")["others"] == []
    assert beat(env, "maint2", kind="model", code="sales")["others"] == []
    assert names(beat(env, "maint2")) == ["maint"]


def test_a_second_beat_updates_the_same_row(env: Env) -> None:
    beat(env, "maint")
    age(env, "maint", 60)
    beat(env, "maint")
    with env.factory.begin() as session:
        rows = session.execute(
            text(
                "SELECT count(*), max(extract(epoch FROM now() - last_seen_at)) "
                "FROM code_presence WHERE user_id = 'maint'"
            )
        ).one()
    assert rows[0] == 1 and rows[1] < 10


def test_presence_expires_after_the_ttl(env: Env) -> None:
    beat(env, "maint")
    age(env, "maint", 89)
    assert names(others(env, "maint2")) == ["maint"]
    age(env, "maint", 91)
    assert others(env, "maint2")["others"] == []


def test_old_rows_are_cleaned_up_on_a_beat(env: Env) -> None:
    beat(env, "maint", kind="dataset", code="ancient")
    age(env, "maint", 2 * 24 * 3600, code="ancient")
    beat(env, "maint2")
    with env.factory.begin() as session:
        left = session.execute(
            text("SELECT count(*) FROM code_presence WHERE resource_code = 'ancient'")
        ).scalar()
    assert left == 0


def test_get_does_not_write_a_beat(env: Env) -> None:
    others(env, "maint")
    assert names(beat(env, "maint2")) == []


def test_leave_removes_my_row(env: Env) -> None:
    beat(env, "maint")
    assert env.call("DELETE", "/presence", "maint", params=RES).status_code == 204
    assert others(env, "maint2")["others"] == []
    assert env.call("DELETE", "/presence", "maint", params=RES).status_code == 204


def test_presence_access(env: Env) -> None:
    beat(env, "maint")
    assert env.call("PUT", "/presence", "reader", json=RES).status_code == 403
    assert names(others(env, "reader")) == ["maint"]
    assert env.call("GET", "/presence", "outsider", params=RES).status_code == 403
    assert env.call("PUT", "/presence", "maint", json={"kind": "", "code": "x"}).status_code == 422


def test_presence_does_not_create_the_repo_of_a_space_without_one(env: Env) -> None:
    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "还没有代码仓库的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    space = created.json()["id"]
    response = env.client.get(
        f"/api/v1/spaces/{space}/code/presence", params=RES, headers=env.auth()
    )
    assert response.status_code == 200 and response.json() == {"others": []}
    with env.factory.begin() as session:
        repos = session.execute(
            text("SELECT count(*) FROM code_repo WHERE space_id = :s"), {"s": space}
        ).scalar()
    assert repos == 0


def test_presence_is_isolated_between_tenants(env: Env) -> None:
    beat(env, "maint")
    with env.factory.begin() as session:
        session.execute(
            text(
                "INSERT INTO code_presence (repo_id, resource_kind, resource_code, user_id, tenant_id) "
                "SELECT id, 'dataset', 'sales', 'stranger', 'someone_else' FROM code_repo "
                "WHERE space_id = :s"
            ),
            {"s": env.sid},
        )
    assert names(others(env, "maint2")) == ["maint"]


def test_a_stale_save_gets_the_edit_conflict_code(env: Env) -> None:
    change = my_draft(env, "maint", "notes.md", "v1\n")
    stale = env.ok("GET", "/file", "maint", params={"path": "notes.md", "change": change})["blob"]
    env.write(change, "notes.md", "v2\n", "maint")
    response = env.save(change, "notes.md", "mine\n", "maint", stale)
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "EDIT_CONFLICT"

    other = my_draft(env, "maint2", "x.md", "x\n")
    env.ok("POST", f"/changes/{other}/publish", "maint2", json={})
    merged = env.save(other, "x.md", "again\n", "maint2", None)
    assert merged.status_code == 409 and merged.json()["error"]["code"] == "CONFLICT"
