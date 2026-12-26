# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.test_code_deploy import _flow, codes, dataset  # noqa: F401
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

LOOSE = {"required_approvals": 0, "require_code_owner_review": False, "allow_self_approval": True}


def my_draft(env: Env, user: str, path: str = "notes.md", content: str = "hello\n") -> str:
    change = env.ok("POST", "/draft", user)["id"]
    env.write(change, path, content, user)
    return change


def publish(env: Env, change: str, user: str, note: str = "", **body: object) -> dict:
    return env.ok("POST", f"/changes/{change}/publish", user, json={"note": note, **body})


def status_of(env: Env, change: str) -> str:
    return env.ok("GET", f"/changes/{change}", "owner")["status"]


def test_a_maintainer_publishes_in_one_call(env: Env) -> None:
    change = my_draft(env, "maint")
    result = publish(env, change, "maint", "调整说明文档")
    assert result["state"] == "published" and result["blockers"] == []
    assert result["merge_commit"] and result["deployment_id"]
    assert env.main_text("notes.md") == "hello\n"
    detail = env.ok("GET", f"/changes/{change}", "maint")
    assert detail["status"] == "merged" and detail["title"] == "调整说明文档"
    assert [(r["reviewer_id"], r["state"]) for r in detail["reviews"]] == [("maint", "approved")]

    assert env.ok("GET", "/history", "maint")[0]["message"].endswith("调整说明文档")

    assert env.ok("GET", "/draft", "maint") is None


def test_an_editor_can_only_request_a_publish(env: Env) -> None:
    change = my_draft(env, "writer")
    result = publish(env, change, "writer", "申请")
    assert result["state"] == "awaiting_approval" and result["merge_commit"] is None
    assert env.call("GET", "/file", "owner", params={"path": "notes.md"}).status_code == 404
    draft = env.ok("GET", "/draft", "writer")
    assert draft["id"] == change and draft["status"] == "review"

    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    env.ok("POST", f"/changes/{change}/merge", "maint")
    assert env.main_text("notes.md") == "hello\n"


def test_an_editor_cannot_publish_someone_elses_draft(env: Env) -> None:
    change = my_draft(env, "writer")
    assert env.call("POST", f"/changes/{change}/publish", "writer2", json={}).status_code == 403
    assert status_of(env, change) == "open"


def test_self_approval_follows_the_repo_setting(env: Env) -> None:
    env.ok(
        "PUT", "/settings", json={**LOOSE, "required_approvals": 1, "allow_self_approval": False}
    )
    change = my_draft(env, "maint")
    result = publish(env, change, "maint")
    assert result["state"] == "awaiting_approval"
    assert status_of(env, change) == "review"
    env.ok("POST", f"/changes/{change}/reviews", "maint2", json={"state": "approved"})
    env.ok("POST", f"/changes/{change}/merge", "maint2")
    assert env.main_text("notes.md") == "hello\n"


def test_two_required_approvals_cannot_be_satisfied_by_one_person(env: Env) -> None:
    env.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 2})
    change = my_draft(env, "maint")
    assert publish(env, change, "maint")["state"] == "awaiting_approval"
    detail = env.ok("GET", f"/changes/{change}", "maint")
    assert detail["mergeability"]["approvals"] == 1
    env.ok("POST", f"/changes/{change}/reviews", "maint2", json={"state": "approved"})
    env.ok("POST", f"/changes/{change}/merge", "maint")


def test_an_empty_draft_is_blocked(env: Env) -> None:
    change = env.ok("POST", "/draft", "maint")["id"]
    result = publish(env, change, "maint")
    assert result["state"] == "blocked"
    assert [b["kind"] for b in result["blockers"]] == ["empty"]
    assert status_of(env, change) == "open"


def test_a_conflict_with_main_is_blocked_and_the_draft_stays_open(env: Env) -> None:
    first = my_draft(env, "maint", "doc.md", "one\n")
    second = my_draft(env, "maint2", "doc.md", "two\n")
    assert publish(env, first, "maint")["state"] == "published"
    result = publish(env, second, "maint2")
    assert result["state"] == "blocked" and result["merge_commit"] is None
    [blocker] = result["blockers"]
    assert blocker["kind"] == "conflict" and blocker["paths"] == ["doc.md"]

    assert status_of(env, second) == "open"
    assert (
        env.call("GET", "/file", "maint2", params={"path": "doc.md", "change": second}).json()[
            "content"
        ]
        == "two\n"
    )
    assert env.main_text("doc.md") == "one\n"


def test_a_new_error_in_the_merged_result_is_blocked(env: Env) -> None:
    change = my_draft(env, "maint", "broken_data/dataset.yaml", "name: [没写完\n")
    result = publish(env, change, "maint")
    assert result["state"] == "blocked"
    [blocker] = result["blockers"]
    assert blocker["kind"] == "error" and "broken_data/dataset.yaml" in blocker["paths"]
    assert status_of(env, change) == "open"


def test_a_failure_after_the_commit_step_rolls_everything_back(env: Env, monkeypatch) -> None:
    from contracts.errors import ConflictError
    from modules.codebase import service

    change = my_draft(env, "maint")

    def boom(*args, **kwargs):
        raise ConflictError("合并被拒")

    monkeypatch.setattr(service, "merge", boom)
    assert env.call("POST", f"/changes/{change}/publish", "maint", json={}).status_code == 409
    monkeypatch.undo()

    detail = env.ok("GET", f"/changes/{change}", "maint")
    assert detail["status"] == "open" and detail["pending_files"] == 1 and detail["reviews"] == []
    assert publish(env, change, "maint")["state"] == "published"


def test_an_unprotected_repo_lets_an_editor_publish_directly(env: Env) -> None:
    env.ok("PUT", "/settings", json={**LOOSE, "allow_self_approval": False})
    change = my_draft(env, "writer")
    result = publish(env, change, "writer", "直接发")
    assert result["state"] == "published" and result["merge_commit"]
    assert env.main_text("notes.md") == "hello\n"
    assert env.ok("GET", f"/changes/{change}", "writer")["reviews"] == []


def test_publication_reports_when_the_published_version_is_live(env: Env) -> None:
    change = my_draft(env, "maint")
    result = publish(env, change, "maint")
    before = env.ok("GET", f"/changes/{change}/publication", "maint")
    assert before["merged"] and before["merge_commit"] == result["merge_commit"]
    assert before["live"] is False and before["deployment"]["id"] == result["deployment_id"]
    assert before["deployment"]["status"] == "queued"
    commit = result["merge_commit"]
    with env.factory.begin() as session:
        session.execute(
            text("UPDATE code_environment SET deployed_commit = :c WHERE tenant_id = :t"),
            {"c": commit, "t": env.tenant},
        )
    assert env.ok("GET", f"/changes/{change}/publication", "maint")["live"] is True

    later = my_draft(env, "maint2", "later.md", "later\n")
    later_commit = publish(env, later, "maint2")["merge_commit"]
    with env.factory.begin() as session:
        session.execute(
            text("UPDATE code_environment SET deployed_commit = :c WHERE tenant_id = :t"),
            {"c": later_commit, "t": env.tenant},
        )
    assert env.ok("GET", f"/changes/{change}/publication", "maint")["live"] is True


def test_publication_of_an_unmerged_change_is_not_live(env: Env) -> None:
    change = my_draft(env, "writer")
    state = env.ok("GET", f"/changes/{change}/publication", "writer")
    assert state == {"merged": False, "merge_commit": None, "live": False, "deployment": None}


def test_the_title_is_generated_from_the_changed_things_when_there_is_no_note(env: Env) -> None:
    change = my_draft(env, "maint2", "a.md", "a\n")
    env.write(change, "b.md", "b\n", "maint2")
    result = publish(env, change, "maint2")
    assert result["state"] == "published"
    assert env.ok("GET", f"/changes/{change}", "maint2")["title"] == "修改 a.md、b.md"


def test_generated_titles_name_at_most_three_things() -> None:
    from modules.codebase.publishing import title_of

    assert title_of(["图表 收入"]) == "修改 图表 收入"
    assert title_of(["a", "b", "c"]) == "修改 a、b、c"
    assert title_of(["a", "b", "c", "d", "e"]) == "修改 a、b、c 等 5 项"


def test_publish_requires_an_editable_change_and_edit_level(env: Env) -> None:
    change = my_draft(env, "maint")
    publish(env, change, "maint")
    assert env.call("POST", f"/changes/{change}/publish", "maint", json={}).status_code == 409
    assert env.call("POST", f"/changes/{change}/publish", "reader", json={}).status_code == 403
    long_note = "x" * 201
    other = my_draft(env, "maint2", "other.md", "o\n")
    assert (
        env.call(
            "POST", f"/changes/{other}/publish", "maint2", json={"note": long_note}
        ).status_code
        == 422
    )


def put_resource(env: Env, change: str, kind: str, code: str, definition: dict, user: str) -> None:
    response = env.call(
        "PUT",
        f"/changes/{change}/resources/{kind}/{code}",
        user,
        json={"definition": definition, "base": {}},
    )
    assert response.status_code == 200, response.text


def test_a_dataset_change_needs_a_platform_admin_to_go_live_and_is_stopped_before_merging(
    env: Env,
) -> None:

    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "maint")["id"]
    put_resource(env, change, "dataset", sales, dataset(env), "maint")
    result = publish(env, change, "maint", "新增数据集")
    assert result["state"] == "blocked" and result["merge_commit"] is None
    [blocker] = result["blockers"]
    assert blocker["kind"] == "needs_admin" and "数据集" in blocker["message"]
    assert (
        env.call("GET", "/file", "owner", params={"path": f"{sales}/dataset.yaml"}).status_code
        == 404
    )
    assert status_of(env, change) == "open"


def test_a_platform_admin_can_publish_the_same_dataset_change(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "maint")["id"]
    put_resource(env, change, "dataset", sales, dataset(env), "maint")
    response = env.call("POST", f"/changes/{change}/publish", "maint", admin=True, json={})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "published"


def test_a_workflow_change_needs_a_platform_admin_too(env: Env) -> None:
    change = env.ok("POST", "/draft", "maint")["id"]
    clean = {"name": "清洗", "code": "def handle(rows):\n    return rows\n"}
    put_resource(env, change, "script", "clean", clean, "maint")
    code = "daily_" + env.sid.replace("-", "")[:8]
    put_resource(env, change, "workflow", code, _flow(env), "maint")
    result = publish(env, change, "maint")
    assert result["state"] == "blocked"
    [blocker] = result["blockers"]
    assert blocker["kind"] == "needs_admin" and "工作流" in blocker["message"]
    assert status_of(env, change) == "open"


def test_plain_files_do_not_need_a_platform_admin(env: Env) -> None:
    change = my_draft(env, "maint")
    assert publish(env, change, "maint")["state"] == "published"


def test_publishing_a_named_change_keeps_its_title_unless_a_note_is_given(env: Env) -> None:

    named = env.change("maint", "调整收入口径")
    env.write(named, "doc.md", "x\n", "maint")
    assert publish(env, named, "maint")["state"] == "published"
    assert env.ok("GET", f"/changes/{named}", "maint")["title"] == "调整收入口径"
    noted = env.change("maint2", "另一个命名变更")
    env.write(noted, "doc2.md", "y\n", "maint2")
    publish(env, noted, "maint2", "发布说明优先")
    assert env.ok("GET", f"/changes/{noted}", "maint2")["title"] == "发布说明优先"


def dataset_draft(env: Env, user: str) -> str:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", user)["id"]
    put_resource(env, change, "dataset", sales, dataset(env), user)
    return change


def test_ask_admin_turns_a_needs_admin_block_into_a_request(env: Env) -> None:
    sales, _ = codes(env)
    change = dataset_draft(env, "maint")
    result = publish(env, change, "maint", "新增数据集", ask_admin=True)
    assert result["state"] == "awaiting_approval" and result["needs_admin"] is True
    detail = env.ok("GET", f"/changes/{change}", "maint")
    assert detail["status"] == "review" and detail["reviews"] == []
    assert (
        env.call("GET", "/file", "owner", params={"path": f"{sales}/dataset.yaml"}).status_code
        == 404
    )


def test_a_platform_admin_can_then_approve_and_publish_it(env: Env) -> None:
    change = dataset_draft(env, "maint")
    publish(env, change, "maint", ask_admin=True)
    response = env.call("POST", f"/changes/{change}/publish", "maint2", admin=True, json={})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "published"


def test_another_non_admin_reviewer_is_still_blocked(env: Env) -> None:
    change = dataset_draft(env, "maint")
    publish(env, change, "maint", ask_admin=True)
    again = publish(env, change, "maint2")
    assert again["state"] == "blocked" and again["blockers"][0]["kind"] == "needs_admin"


def test_ask_admin_is_ignored_without_a_needs_admin_block(env: Env) -> None:
    change = my_draft(env, "maint")
    result = publish(env, change, "maint", ask_admin=True)
    assert result["state"] == "published" and result["needs_admin"] is False


def test_ask_admin_does_not_hide_other_blockers(env: Env) -> None:
    first = my_draft(env, "maint", "doc.md", "one\n")
    second = my_draft(env, "maint2", "doc.md", "two\n")
    publish(env, first, "maint")
    result = publish(env, second, "maint2", ask_admin=True)
    assert result["state"] == "blocked" and result["blockers"][0]["kind"] == "conflict"


def test_ask_admin_works_in_an_unprotected_repo_too(env: Env) -> None:

    env.ok("PUT", "/settings", json=LOOSE)
    change = dataset_draft(env, "maint")
    result = publish(env, change, "maint", ask_admin=True)
    assert result["state"] == "awaiting_approval" and result["needs_admin"] is True
    assert status_of(env, change) == "review"


def test_an_empty_draft_catches_up_with_main_a_draft_with_content_does_not(env: Env) -> None:

    env.ok("PUT", "/settings", "owner", json=LOOSE)
    empty = env.ok("POST", "/draft", "writer")["id"]
    busy = my_draft(env, "writer2", "mine.md", "mine\n")
    publish(env, my_draft(env, "maint", "later.md", "later\n"), "maint")
    assert env.ok("GET", "/draft", "writer")["id"] == empty
    assert file_in(env, empty, "later.md", "writer") == "later\n"
    assert env.ok("GET", "/draft", "writer2")["id"] == busy
    assert file_in(env, busy, "later.md", "writer2") is None


def file_in(env: Env, change: str, path: str, user: str) -> str | None:
    found = env.call("GET", "/file", user, params={"path": path, "change": change})
    return found.json()["content"] if found.status_code == 200 else None
