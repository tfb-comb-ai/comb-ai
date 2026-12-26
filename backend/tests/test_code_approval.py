# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest

from tests.test_code_publish import LOOSE, dataset_draft, my_draft, publish, status_of
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


def approve(env: Env, change: str, user: str, comment: str = "", **kw: object) -> dict:
    return env.ok("POST", f"/changes/{change}/approve", user, json={"comment": comment}, **kw)


def approve_call(env: Env, change: str, user: str, **kw: object):
    return env.call("POST", f"/changes/{change}/approve", user, json={"comment": ""}, **kw)


def send_back(env: Env, change: str, user: str, comment: str = "口径写错了"):
    return env.call("POST", f"/changes/{change}/return", user, json={"comment": comment})


def requested(env: Env, user: str = "writer", path: str = "notes.md", content: str = "hello\n"):

    change = my_draft(env, user, path, content)
    assert publish(env, change, user)["state"] == "awaiting_approval"
    return change


def test_editor_requests_reviewer_approves_and_publishes(env: Env) -> None:
    change = requested(env)
    result = approve(env, change, "maint", "没问题")
    assert result["state"] == "published" and result["merge_commit"] and result["deployment_id"]
    assert env.main_text("notes.md") == "hello\n"
    assert env.ok("GET", "/draft", "writer") is None
    detail = env.ok("GET", f"/changes/{change}", "owner")
    assert detail["status"] == "merged"
    assert [(r["reviewer_id"], r["state"], r["comment"]) for r in detail["reviews"]] == [
        ("maint", "approved", "没问题")
    ]


def test_approve_refuses_work_saved_after_the_request(env: Env) -> None:

    change = requested(env)
    env.write(change, "later.md", "later\n", "writer")
    response = approve_call(env, change, "maint")
    assert response.status_code == 409, response.text
    assert "重新申请" in response.text
    assert env.call("GET", "/file", "owner", params={"path": "notes.md"}).status_code == 404
    detail = env.ok("GET", f"/changes/{change}", "writer")
    assert detail["status"] == "review" and detail["pending_files"] == 1
    assert detail["reviews"] == []


def test_return_sends_the_draft_back_with_the_reason(env: Env) -> None:
    change = requested(env)
    assert send_back(env, change, "maint", "").status_code == 422
    assert send_back(env, change, "maint").status_code == 200
    draft = env.ok("GET", "/draft", "writer")
    assert draft["id"] == change and draft["status"] == "open"
    assert draft["returned"]["comment"] == "口径写错了"
    assert draft["returned"]["by"] == "maint" and draft["returned"]["by_name"]
    assert env.call("GET", "/file", "owner", params={"path": "notes.md"}).status_code == 404


def test_returned_note_goes_away_once_the_request_is_made_again(env: Env) -> None:
    change = requested(env)
    send_back(env, change, "maint")
    env.write(change, "notes.md", "v2\n", "writer")
    assert env.ok("GET", "/draft", "writer")["returned"] is not None
    assert publish(env, change, "writer")["state"] == "awaiting_approval"
    draft = env.ok("GET", "/draft", "writer")
    assert draft["status"] == "review" and draft["returned"] is None


def test_stale_return_does_not_block_a_fresh_request_for_drafts(env: Env) -> None:
    change = requested(env)
    send_back(env, change, "maint")
    env.write(change, "notes.md", "v2\n", "writer")
    publish(env, change, "writer")
    assert approve(env, change, "maint2")["state"] == "published"
    assert env.main_text("notes.md") == "v2\n"


def test_the_same_return_still_blocks_a_manual_change(env: Env) -> None:

    change = env.change("writer", "手动变更")
    env.write(change, "notes.md", "v1\n", "writer")
    env.ok("POST", f"/changes/{change}/submit", "writer")
    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "changes_requested"})
    env.write(change, "notes.md", "v2\n", "writer")
    env.ok("POST", f"/changes/{change}/commit", "writer", json={"message": "改了"})
    env.ok("POST", f"/changes/{change}/reviews", "maint2", json={"state": "approved"})
    reasons = env.ok("GET", f"/changes/{change}", "maint2")["mergeability"]["reasons"]
    assert any("评审人要求修改" in reason for reason in reasons)


def test_unchanged_re_request_is_still_blocked_by_the_return(env: Env) -> None:
    change = requested(env)
    send_back(env, change, "maint")
    assert publish(env, change, "writer")["state"] == "awaiting_approval"
    assert approve(env, change, "maint2")["state"] == "awaiting_approval"
    assert approve(env, change, "maint")["state"] == "published"


def test_withdraw_returns_to_editing_and_keeps_approvals_on_the_same_head(env: Env) -> None:
    env.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 2})
    change = requested(env)
    assert approve(env, change, "maint")["state"] == "awaiting_approval"
    draft = env.ok("POST", f"/changes/{change}/withdraw", "writer")
    assert draft["status"] == "open"
    publish(env, change, "writer")
    assert env.ok("GET", f"/changes/{change}", "maint")["mergeability"]["approvals"] == 1
    env.ok("POST", f"/changes/{change}/withdraw", "writer")
    env.write(change, "notes.md", "v2\n", "writer")
    publish(env, change, "writer")
    assert env.ok("GET", f"/changes/{change}", "maint")["mergeability"]["approvals"] == 0


def test_withdraw_is_only_for_a_pending_request_by_its_author_or_a_reviewer(env: Env) -> None:
    change = my_draft(env, "writer")
    assert env.call("POST", f"/changes/{change}/withdraw", "writer").status_code == 409
    publish(env, change, "writer")
    assert env.call("POST", f"/changes/{change}/withdraw", "writer2").status_code == 403
    assert env.call("POST", f"/changes/{change}/withdraw", "maint").status_code == 200
    assert status_of(env, change) == "open"


def test_approve_needs_admin_for_admin_only_content(env: Env) -> None:
    change = dataset_draft(env, "writer")
    assert publish(env, change, "writer", ask_admin=True)["state"] == "awaiting_approval"
    blocked = approve(env, change, "maint")
    assert blocked["state"] == "blocked" and blocked["blockers"][0]["kind"] == "needs_admin"
    assert env.ok("GET", f"/changes/{change}", "owner")["reviews"] == []
    assert approve(env, change, "maint2", admin=True)["state"] == "published"


def test_approve_by_the_author_follows_the_repo_setting(env: Env) -> None:
    env.ok("PUT", "/settings", json=LOOSE | {"required_approvals": 1, "allow_self_approval": False})
    change = my_draft(env, "maint")
    assert publish(env, change, "maint")["state"] == "awaiting_approval"
    assert approve_call(env, change, "maint").status_code == 403
    env.ok("PUT", "/settings", json=LOOSE | {"required_approvals": 1})
    assert approve(env, change, "maint")["state"] == "published"


def test_approving_something_already_handled_is_a_conflict(env: Env) -> None:
    open_draft = my_draft(env, "writer")
    assert approve_call(env, open_draft, "maint").status_code == 409
    env.call("DELETE", "/draft", "writer")
    change = requested(env, "writer2", "other.md", "x\n")
    approve(env, change, "maint")
    assert approve_call(env, change, "maint2").status_code == 409
    withdrawn = requested(env, "writer", "w.md", "x\n")
    env.ok("POST", f"/changes/{withdrawn}/withdraw", "writer")
    assert approve_call(env, withdrawn, "maint").status_code == 409


def test_an_editor_cannot_approve_or_return(env: Env) -> None:
    change = requested(env)
    assert approve_call(env, change, "writer2").status_code == 403
    assert send_back(env, change, "writer2").status_code == 403
    assert approve_call(env, change, "reader").status_code == 403
    assert status_of(env, change) == "review"


def requests_of(env: Env, user: str) -> list[dict]:
    return env.ok("GET", "/publish-requests", user)


def results_of(env: Env, user: str) -> list[dict]:
    return env.ok("GET", "/publish-results", user)


def test_request_list_shows_requests_i_can_approve(env: Env) -> None:
    change = requested(env)
    [item] = requests_of(env, "maint")
    assert item["id"] == change and item["title"]
    assert item["created_by"] == "writer" and item["created_by_name"]
    assert item["changed"] == 1 and item["stale_work"] == 0 and item["my_review"] == "none"
    assert requests_of(env, "writer") == []


def test_request_list_hides_own_requests_unless_self_approval_is_allowed(env: Env) -> None:
    env.ok("PUT", "/settings", json=LOOSE | {"required_approvals": 1, "allow_self_approval": False})
    change = my_draft(env, "maint")
    assert publish(env, change, "maint")["state"] == "awaiting_approval"
    assert requests_of(env, "maint") == []
    assert [i["id"] for i in requests_of(env, "maint2")] == [change]
    env.ok("PUT", "/settings", json=LOOSE | {"required_approvals": 1})
    assert [i["id"] for i in requests_of(env, "maint")] == [change]


def test_request_list_is_empty_below_review_level(env: Env) -> None:
    requested(env)
    for user in ("writer2", "reader"):
        assert requests_of(env, user) == []


def test_request_list_only_has_pending_requests(env: Env) -> None:
    open_draft = my_draft(env, "writer")
    assert requests_of(env, "maint") == []
    publish(env, open_draft, "writer")
    assert len(requests_of(env, "maint")) == 1
    env.ok("POST", f"/changes/{open_draft}/withdraw", "writer")
    assert requests_of(env, "maint") == []


def test_request_list_reports_work_saved_after_the_request(env: Env) -> None:
    change = requested(env)
    env.write(change, "later.md", "later\n", "writer")
    [item] = requests_of(env, "maint")
    assert item["stale_work"] == 1 and item["changed"] == 1


def test_my_review_tracks_the_current_head(env: Env) -> None:
    env.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 2})
    change = requested(env)
    assert approve(env, change, "maint")["state"] == "awaiting_approval"
    assert requests_of(env, "maint")[0]["my_review"] == "approved"
    assert requests_of(env, "maint2")[0]["my_review"] == "none"
    env.write(change, "notes.md", "v2\n", "writer")
    publish(env, change, "writer")
    assert requests_of(env, "maint")[0]["my_review"] == "none"
    send_back(env, change, "maint2")
    assert env.ok("GET", "/draft", "writer")["returned"]["by"] == "maint2"


def test_results_show_requests_published_by_someone_else(env: Env) -> None:
    change = requested(env)
    assert results_of(env, "writer") == []
    approve(env, change, "maint")
    [outcome] = results_of(env, "writer")
    assert outcome["id"] == change and outcome["title"]
    assert outcome["merged_by"] == "maint" and outcome["merged_by_name"] and outcome["merged_at"]
    assert results_of(env, "maint") == []


def test_results_leave_out_self_published_and_returned_requests(env: Env) -> None:
    own = my_draft(env, "maint", "mine.md", "x\n")
    assert publish(env, own, "maint")["state"] == "published"
    assert results_of(env, "maint") == []
    returned = requested(env, "writer", "r.md", "y\n")
    send_back(env, returned, "maint")
    assert results_of(env, "writer") == []


def test_request_list_is_empty_for_people_without_any_code_access(env: Env) -> None:
    requested(env)
    assert requests_of(env, "outsider") == []


def test_polling_the_request_list_does_not_create_the_repo(env: Env) -> None:

    from sqlalchemy import func, select

    from db.code_models import CodeRepo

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

    assert repos() == 0
    response = env.client.get(
        f"/api/v1/spaces/{space}/code/publish-requests", headers=env.auth("owner")
    )
    assert response.status_code == 200 and response.json() == []
    assert repos() == 0
