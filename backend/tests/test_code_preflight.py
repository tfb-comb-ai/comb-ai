# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest

from contracts.code import CodeIssue
from db.code_models import CodeRepo
from modules.codebase import deploy, service
from modules.codebase.publishing import warnings_of
from modules.governance.tokens import Principal
from tests.test_code_publish import LOOSE, my_draft, publish
from tests.test_code_references import FILES
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

SEED = FILES | {"lonely/dataset.yaml": "name: 孤立\n"}


def seed_main(env: Env, files: dict[str, str] = SEED) -> None:
    env.ok("GET", "", "owner")
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.query(CodeRepo).filter_by(space_id=env.sid).one()
        owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=env.tenant)
        service.commit_to_main(session, repo, files, owner, "种子")

        models = [p.rpartition("/")[0] for p in files if p.endswith("/model.yaml")]
        deploy.ensure_environment(session, repo).row_policies = {
            code: {"unrestricted": True} for code in models
        }


def preflight(env: Env, change: str, user: str) -> dict:
    return env.ok("GET", f"/changes/{change}/preflight", user)


def remove(env: Env, change: str, path: str, user: str) -> None:
    current = env.ok("GET", "/file", user, params={"path": path, "change": change})
    response = env.call(
        "DELETE",
        f"/changes/{change}/files",
        user,
        params={"path": path, "expected_blob": current["blob"]},
    )
    assert response.status_code == 204, response.text


def test_preflight_lists_what_changed_with_names_and_status(env: Env) -> None:
    seed_main(env)
    change = env.ok("POST", "/draft", "maint")["id"]
    env.write(
        change, "raw/table.yaml", FILES["raw/table.yaml"].replace("原始订单", "原始订单表"), "maint"
    )
    env.write(change, "fresh/dataset.yaml", "name: 新数据集\n", "maint")
    env.write(change, "notes.md", "hi\n", "maint")
    remove(env, change, "clean/main.py", "maint")
    got = {(c["kind"], c["code"]): c for c in preflight(env, change, "maint")["changes"]}
    assert (
        got[("table", "raw")]["status"] == "modified"
        and got[("table", "raw")]["name"] == "原始订单表"
    )
    assert (
        got[("dataset", "fresh")]["status"] == "added"
        and got[("dataset", "fresh")]["name"] == "新数据集"
    )
    assert got[("file", "notes.md")]["status"] == "added"
    assert got[("script", "clean")]["status"] == "modified"


def test_preflight_marks_a_whole_deleted_resource_as_deleted(env: Env) -> None:
    seed_main(env)
    change = env.ok("POST", "/draft", "maint")["id"]
    remove(env, change, "lonely/dataset.yaml", "maint")
    [item] = preflight(env, change, "maint")["changes"]
    assert (item["kind"], item["code"], item["status"], item["name"]) == (
        "dataset",
        "lonely",
        "deleted",
        "孤立",
    )


def test_preflight_counts_uncommitted_work(env: Env) -> None:
    change = my_draft(env, "maint")
    assert env.ok("GET", f"/changes/{change}", "maint")["pending_files"] == 1
    assert [c["code"] for c in preflight(env, change, "maint")["changes"]] == ["notes.md"]


def test_preflight_is_read_only(env: Env) -> None:
    change = my_draft(env, "maint")
    before = (
        env.ok("GET", "/draft", "maint"),
        env.ok("GET", f"/changes/{change}", "maint")["pending_files"],
        len(env.ok("GET", "/history", "maint", params={"change": change})),
    )
    for _ in range(2):
        preflight(env, change, "maint")
    after = (
        env.ok("GET", "/draft", "maint"),
        env.ok("GET", f"/changes/{change}", "maint")["pending_files"],
        len(env.ok("GET", "/history", "maint", params={"change": change})),
    )
    assert before == after and after[1] == 1


def test_preflight_blockers_match_publish(env: Env) -> None:

    empty = env.ok("POST", "/draft", "maint")["id"]
    assert [b["kind"] for b in preflight(env, empty, "maint")["blockers"]] == ["empty"]
    assert [b["kind"] for b in publish(env, empty, "maint")["blockers"]] == ["empty"]
    env.call("DELETE", "/draft", "maint")

    first = my_draft(env, "maint", "doc.md", "one\n")
    second = my_draft(env, "maint2", "doc.md", "two\n")
    publish(env, first, "maint")
    got = preflight(env, second, "maint2")["blockers"]
    assert [(b["kind"], b["paths"]) for b in got] == [("conflict", ["doc.md"])]
    assert [(b["kind"], b["paths"]) for b in publish(env, second, "maint2")["blockers"]] == [
        ("conflict", ["doc.md"])
    ]
    env.call("DELETE", "/draft", "maint2")

    broken = my_draft(env, "maint", "broken_data/dataset.yaml", "name: [没写完\n")
    got = preflight(env, broken, "maint")["blockers"]
    assert [(b["kind"], b["paths"]) for b in got] == [("error", ["broken_data/dataset.yaml"])]
    assert [b["kind"] for b in publish(env, broken, "maint")["blockers"]] == ["error"]


def test_preflight_reports_affected_downstream(env: Env) -> None:
    seed_main(env)
    change = env.ok("POST", "/draft", "maint")["id"]
    env.write(
        change, "raw/table.yaml", FILES["raw/table.yaml"].replace("原始订单", "原始订单表"), "maint"
    )
    got = preflight(env, change, "maint")
    assert {(a["kind"], a["code"]) for a in got["affected"]} == {
        ("dataset", "sales"),
        ("model", "finance"),
        ("workflow", "daily"),
    }
    assert all(a["name"] for a in got["affected"])


def test_approval_mode_follows_protection_and_level(env: Env) -> None:
    editor, reviewer = my_draft(env, "writer"), my_draft(env, "maint")
    assert preflight(env, editor, "writer")["approval"] == "needed"
    assert preflight(env, reviewer, "maint")["approval"] == "self"
    env.ok(
        "PUT", "/settings", json={**LOOSE, "required_approvals": 1, "allow_self_approval": False}
    )
    assert preflight(env, reviewer, "maint")["approval"] == "needed"
    env.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 2})
    assert preflight(env, reviewer, "maint")["approval"] == "needed"
    env.ok("PUT", "/settings", json=LOOSE | {"allow_self_approval": False})
    assert preflight(env, editor, "writer")["approval"] == "none"


def test_needs_admin_ignores_a_deleted_dataset(env: Env) -> None:

    seed_main(env)
    deleting = env.ok("POST", "/draft", "maint")["id"]
    remove(env, deleting, "lonely/dataset.yaml", "maint")
    assert preflight(env, deleting, "maint")["blockers"] == []
    assert publish(env, deleting, "maint")["state"] == "published"
    editing = env.ok("POST", "/draft", "maint2")["id"]
    env.write(editing, "sales/dataset.yaml", "name: 销售（改）\n", "maint2")
    assert [b["kind"] for b in preflight(env, editing, "maint2")["blockers"]] == ["needs_admin"]


def test_a_reader_cannot_preflight_and_neither_can_a_stranger_to_the_draft(env: Env) -> None:
    change = my_draft(env, "writer")
    assert env.call("GET", f"/changes/{change}/preflight", "reader").status_code == 403
    assert env.call("GET", f"/changes/{change}/preflight", "writer2").status_code == 403
    assert env.call("GET", f"/changes/{change}/preflight", "maint").status_code == 200


def test_warnings_keep_only_warnings_under_changed_resources() -> None:
    issues = [
        CodeIssue(path="a/dataset.yaml", message="提醒一", severity="warning"),
        CodeIssue(path="a/dataset.yaml", message="错误", severity="error"),
        CodeIssue(path="b/dataset.yaml", message="别处的提醒", severity="warning"),
        CodeIssue(path="notes.md", message="文件的提醒", severity="warning"),
    ]
    got = warnings_of(issues, directories=["a"], files=["notes.md"])
    assert [i.message for i in got] == ["提醒一", "文件的提醒"]
    many = [CodeIssue(path="a/x", message=str(n), severity="warning") for n in range(50)]
    assert len(warnings_of(many, directories=["a"], files=[])) == 20
