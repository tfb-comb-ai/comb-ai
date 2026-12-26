# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest
from sqlalchemy import func, select

from db.code_models import CodeRepo
from tests.test_code_approval import approve, requested
from tests.test_code_preflight import FILES, SEED, remove, seed_main
from tests.test_code_publish import my_draft, publish
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


def ship(env: Env, user: str, path: str, content: str, note: str = "") -> str:

    change = my_draft(env, user, path, content)
    assert publish(env, change, user, note)["state"] == "published"
    return change


def history(env: Env, user: str = "maint", **params: object) -> list[dict]:
    return env.ok("GET", "/publish-history", user, params=params)


def test_history_lists_published_changes_newest_first(env: Env) -> None:
    first = ship(env, "maint", "a.md", "a\n", "第一次")
    second = ship(env, "maint", "b.md", "b\n", "第二次")
    records = history(env)
    assert [r["id"] for r in records] == [second, first]
    newest = records[0]
    assert newest["title"] == "第二次" and newest["merged_by"] == "maint"
    assert newest["merged_by_name"] and newest["merge_commit"]
    assert newest["changes"] == [
        {"kind": "file", "code": "b.md", "name": "b.md", "status": "added"}
    ]
    assert newest["changed_total"] == 1


def test_history_names_resources_and_marks_deleted_ones(env: Env) -> None:
    seed_main(env)
    renamed = env.ok("POST", "/draft", "maint")["id"]
    env.write(
        renamed,
        "raw/table.yaml",
        FILES["raw/table.yaml"].replace("原始订单", "原始订单表"),
        "maint",
    )
    assert publish(env, renamed, "maint")["state"] == "published"
    deleting = env.ok("POST", "/draft", "maint")["id"]
    remove(env, deleting, "lonely/dataset.yaml", "maint")
    assert publish(env, deleting, "maint")["state"] == "published"
    newest, older = history(env)[:2]
    assert [(c["kind"], c["code"], c["name"], c["status"]) for c in newest["changes"]] == [
        ("dataset", "lonely", "孤立", "deleted")
    ]
    assert [(c["kind"], c["code"], c["name"], c["status"]) for c in older["changes"]] == [
        ("table", "raw", "原始订单表", "modified")
    ]


def test_history_shows_who_approved_when_it_was_not_the_author(env: Env) -> None:
    change = requested(env, "writer")
    assert approve(env, change, "maint")["state"] == "published"
    [record] = history(env)
    assert record["created_by"] == "writer" and record["merged_by"] == "maint"
    assert record["created_by_name"] and record["merged_by_name"]


def test_history_includes_manual_changes_but_not_unpublished_ones(env: Env) -> None:
    manual = env.change("writer", "手动变更")
    env.write(manual, "m.md", "m\n", "writer")
    env.ship(manual, "writer")
    waiting = requested(env, "writer2", "w.md", "w\n")
    editing = my_draft(env, "maint", "e.md", "e\n")
    closed = my_draft(env, "writer", "c.md", "c\n")
    env.call("DELETE", "/draft", "writer")
    assert [r["id"] for r in history(env)] == [manual]
    assert waiting and editing and closed


def test_history_pages_with_before(env: Env) -> None:
    ids = [ship(env, "maint", f"p{n}.md", f"{n}\n", f"第{n}次") for n in range(3)]
    page = history(env, limit=2)
    assert [r["id"] for r in page] == [ids[2], ids[1]]
    rest = history(env, limit=2, before=page[-1]["merged_at"])
    assert [r["id"] for r in rest] == [ids[0]]
    assert env.call("GET", "/publish-history", "maint", params={"limit": 0}).status_code == 422
    assert env.call("GET", "/publish-history", "maint", params={"limit": 51}).status_code == 422


def test_history_caps_the_change_list_but_reports_the_total(env: Env) -> None:
    change = env.ok("POST", "/draft", "maint")["id"]
    for n in range(10):
        env.write(change, f"f{n}.md", f"{n}\n", "maint")
    assert publish(env, change, "maint")["state"] == "published"
    [record] = history(env)
    assert len(record["changes"]) == 8 and record["changed_total"] == 10


def test_history_liveness_matches_publication(env: Env) -> None:
    change = my_draft(env, "maint")
    result = publish(env, change, "maint")
    [record] = history(env)
    publication = env.ok("GET", f"/changes/{change}/publication", "maint")
    assert record["live"] is publication["live"] is False
    assert record["deployment"]["id"] == result["deployment_id"]


def test_history_access(env: Env) -> None:
    ship(env, "maint", "a.md", "a\n")
    assert len(history(env, "reader")) == 1
    assert env.call("GET", "/publish-history", "outsider").status_code == 403


def test_history_does_not_create_the_repo_of_a_space_without_one(env: Env) -> None:
    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "还没有代码仓库的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    space = created.json()["id"]

    def repos() -> int:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            return int(
                session.scalar(
                    select(func.count()).select_from(CodeRepo).where(CodeRepo.space_id == space)
                )
                or 0
            )

    response = env.client.get(f"/api/v1/spaces/{space}/code/publish-history", headers=env.auth())
    assert response.status_code == 200 and response.json() == [] and repos() == 0


def test_seed_is_not_part_of_the_history(env: Env) -> None:

    seed_main(env, SEED)
    assert history(env) == []


def undo(env: Env, change: str, user: str = "maint"):
    return env.call("POST", f"/publish-history/{change}/restore", user)


def undo_ok(env: Env, change: str, user: str = "maint") -> dict:
    return env.ok("POST", f"/publish-history/{change}/restore", user)


def draft_text(env: Env, draft: dict, path: str, user: str = "maint") -> str:
    return env.ok("GET", "/file", user, params={"path": path, "change": draft["id"]})["content"]


def ship_many(env: Env, user: str, files: dict[str, str], note: str = "") -> str:
    change = env.ok("POST", "/draft", user)["id"]
    for path, content in files.items():
        env.write(change, path, content, user)
    assert publish(env, change, user, note)["state"] == "published"
    return change


def codes(items: list[dict]) -> list[tuple[str, str]]:
    return [(c["code"], c["status"]) for c in items]


def test_undo_a_modification_restores_the_previous_content(env: Env) -> None:
    ship(env, "maint", "notes.md", "v1\n", "第一次")
    second = ship(env, "maint", "notes.md", "v2\n", "第二次")
    result = undo_ok(env, second)
    assert result["draft"]["status"] == "open" and result["draft"]["changed"] == 1
    assert codes(result["restored"]) == [("notes.md", "modified")] and result["skipped"] == []
    assert draft_text(env, result["draft"], "notes.md") == "v1\n"
    assert env.main_text("notes.md") == "v2\n"
    assert publish(env, result["draft"]["id"], "maint")["state"] == "published"
    assert env.main_text("notes.md") == "v1\n"


def test_undo_an_addition_deletes_the_file(env: Env) -> None:
    added = ship(env, "maint", "a.md", "a\n")
    result = undo_ok(env, added)
    assert codes(result["restored"]) == [("a.md", "deleted")]
    assert publish(env, result["draft"]["id"], "maint")["state"] == "published"
    assert env.call("GET", "/file", "maint", params={"path": "a.md"}).status_code == 404


def test_undo_a_deletion_brings_the_whole_resource_back(env: Env) -> None:
    seed_main(env)
    deleting = env.ok("POST", "/draft", "maint")["id"]
    remove(env, deleting, "lonely/dataset.yaml", "maint")
    assert publish(env, deleting, "maint")["state"] == "published"
    result = undo_ok(env, deleting)
    assert [(c["kind"], c["code"], c["name"], c["status"]) for c in result["restored"]] == [
        ("dataset", "lonely", "孤立", "added")
    ]
    assert draft_text(env, result["draft"], "lonely/dataset.yaml") == "name: 孤立\n"


def test_undo_skips_paths_changed_again_and_reports_them(env: Env) -> None:
    ship_many(env, "maint", {"notes.md": "v1\n", "other.md": "o1\n"})
    second = ship_many(env, "maint", {"notes.md": "v2\n", "other.md": "o2\n"})
    ship(env, "maint", "notes.md", "v3\n")
    result = undo_ok(env, second)
    assert codes(result["restored"]) == [("other.md", "modified")]
    assert codes(result["skipped"]) == [("notes.md", "modified")]
    assert draft_text(env, result["draft"], "other.md") == "o1\n"
    assert draft_text(env, result["draft"], "notes.md") == "v3\n"


def test_undo_with_nothing_left_to_restore_is_a_conflict_and_creates_no_draft(env: Env) -> None:
    ship(env, "maint", "notes.md", "v1\n")
    second = ship(env, "maint", "notes.md", "v2\n")
    ship(env, "maint", "notes.md", "v3\n")
    response = undo(env, second)
    assert response.status_code == 409, response.text
    assert env.ok("GET", "/draft", "maint") is None


def test_undo_refuses_when_i_already_have_unpublished_changes(env: Env) -> None:
    published = ship(env, "maint2", "a.md", "a\n")
    mine = my_draft(env, "maint", "e.md", "e\n")
    assert undo(env, published).status_code == 409
    draft = env.ok("GET", "/draft", "maint")
    assert draft["id"] == mine and draft["changed"] == 1


def test_undo_refuses_while_my_request_is_waiting_for_approval(env: Env) -> None:
    published = ship(env, "maint2", "a.md", "a\n")
    requested(env, "writer", "w.md", "w\n")
    assert undo(env, published, "writer").status_code == 409


def test_undo_replaces_an_empty_draft_so_it_starts_from_the_current_main(env: Env) -> None:

    published = ship(env, "maint", "a.md", "a\n")
    empty = env.ok("POST", "/draft", "maint")["id"]
    ship(env, "maint2", "b.md", "b\n")
    result = undo_ok(env, published)
    assert result["draft"]["id"] != empty and result["draft"]["changed"] == 1
    assert env.ok("GET", "/draft", "maint")["id"] == result["draft"]["id"]
    assert publish(env, result["draft"]["id"], "maint")["state"] == "published"
    assert env.call("GET", "/file", "maint", params={"path": "a.md"}).status_code == 404
    assert env.main_text("b.md") == "b\n"


def test_undoing_the_same_publish_twice_is_a_conflict(env: Env) -> None:
    ship(env, "maint", "notes.md", "v1\n")
    second = ship(env, "maint", "notes.md", "v2\n")
    result = undo_ok(env, second)
    assert publish(env, result["draft"]["id"], "maint")["state"] == "published"
    assert undo(env, second).status_code == 409


def test_undo_needs_edit_access_and_a_merged_change(env: Env) -> None:
    ship(env, "maint", "notes.md", "v1\n")
    second = ship(env, "maint", "notes.md", "v2\n")
    assert undo(env, second, "reader").status_code == 403
    assert undo(env, "00000000-0000-0000-0000-000000000000").status_code == 404
    unmerged = my_draft(env, "maint2", "x.md", "x\n")
    assert undo(env, unmerged).status_code == 409
    result = undo_ok(env, second, "writer")
    assert publish(env, result["draft"]["id"], "writer")["state"] == "awaiting_approval"
