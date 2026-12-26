# ruff: noqa: F811  pytest


from __future__ import annotations

import uuid
from typing import Any

import pytest
from sqlalchemy import text

from tests.test_code_deploy import codes, dataset  # noqa: F401
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration
ACTION = "code.resource.assistant_write"


def save(
    env: Env,
    change: str,
    code: str,
    headers: dict[str, str],
    base: dict | None = None,
    name: str | None = None,
) -> Any:

    path = f"/api/v1/spaces/{env.sid}/code/changes/{change}/resources/dataset/{code}"
    if base is None:
        current = env.call("GET", f"/changes/{change}/resources/dataset/{code}", "owner")
        base = current.json()["files"] if current.status_code == 200 else {}
    definition = dataset(env) | ({"name": name} if name else {})
    return env.client.request(
        "PUT",
        path,
        headers=env.auth("owner") | headers,
        json={"definition": definition, "base": base},
    )


def audited(env: Env, change: str) -> list[dict[str, Any]]:
    with env.factory() as session:
        rows = session.execute(
            text("SELECT detail FROM audit_log WHERE action = :a AND resource = :r ORDER BY id"),
            {"a": ACTION, "r": change},
        ).all()
    return [r[0] for r in rows]


def test_a_save_via_the_assistant_is_audited_with_the_session(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    session_id = str(uuid.uuid4())
    response = save(
        env,
        change,
        sales,
        ({"X-Shuzi-Via": "assistant", "X-Shuzi-Assistant-Session": session_id}),
    )
    assert response.status_code == 200, response.text
    assert audited(env, change) == [{"kind": "dataset", "code": sales, "session": session_id}]


def test_an_ordinary_save_is_not_audited_as_the_assistant(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    assert save(env, change, sales, ({})).status_code == 200
    assert audited(env, change) == []


def test_only_the_value_assistant_counts(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    assert save(env, change, sales, ({"X-Shuzi-Via": "other"})).status_code == 200
    assert audited(env, change) == []


def test_a_session_header_that_is_not_a_uuid_is_dropped_but_the_save_goes_through(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    headers = {"X-Shuzi-Via": "assistant", "X-Shuzi-Assistant-Session": "'; drop table x; --"}
    assert save(env, change, sales, (headers)).status_code == 200
    assert audited(env, change) == [{"kind": "dataset", "code": sales, "session": None}]


def test_a_refused_save_leaves_no_audit_row(env: Env) -> None:

    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    stale = save(env, change, sales, {"X-Shuzi-Via": "assistant"}, base={"x.yaml": "0" * 40})
    assert stale.status_code in (400, 409), stale.text
    assert audited(env, change) == []


VIA = {"X-Shuzi-Via": "assistant"}


def assisted_write(env: Env, change: str, code: str, session_id: str | None) -> None:
    headers = VIA | ({"X-Shuzi-Assistant-Session": session_id} if session_id else {})
    response = save(env, change, code, headers, name=f"销售 {uuid.uuid4().hex[:6]}")
    assert response.status_code == 200, response.text


def commit(env: Env, change: str, message: str = "") -> str:

    head = env.ok("POST", f"/changes/{change}/commit", "owner", json={"message": message})["head"]
    return env.ok("GET", f"/commits/{head}", "owner")["message"]


def test_a_commit_of_assisted_writes_names_the_conversation(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    session_id = str(uuid.uuid4())
    assisted_write(env, change, sales, session_id)
    message = commit(env, change)
    assert message.endswith(f"\n\nAI-Assisted: {session_id}")
    assert message.startswith("更新 "), "默认的提交说明还在，trailer 接在后面"

    other = str(uuid.uuid4())
    assisted_write(env, change, sales, other)
    assert commit(env, change, "我的说明") == f"我的说明\n\nAI-Assisted: {other}"


def test_a_commit_without_assisted_writes_has_no_trailer(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    assert save(env, change, sales, {}).status_code == 200
    assert "AI-Assisted" not in commit(env, change)


def test_one_line_per_conversation_in_first_seen_order(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    first, second = str(uuid.uuid4()), str(uuid.uuid4())
    for session_id in (first, second, first):
        assisted_write(env, change, sales, session_id)
    message = commit(env, change)
    assert message.endswith(f"AI-Assisted: {first}\nAI-Assisted: {second}")
    assert message.count("AI-Assisted") == 2


def test_writes_before_the_previous_commit_are_not_repeated(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    first, second = str(uuid.uuid4()), str(uuid.uuid4())
    assisted_write(env, change, sales, first)
    assert first in commit(env, change)
    assisted_write(env, change, sales, second)
    message = commit(env, change)
    assert second in message and first not in message


def test_a_write_whose_session_header_was_dropped_adds_no_line(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    assisted_write(env, change, sales, None)
    assert "AI-Assisted" not in commit(env, change)


def test_submitting_for_review_commits_with_the_trailer_too(env: Env) -> None:

    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    session_id = str(uuid.uuid4())
    assisted_write(env, change, sales, session_id)
    head = env.ok("POST", f"/changes/{change}/submit", "owner")["head"]
    assert env.ok("GET", f"/commits/{head}", "owner")["message"].endswith(
        f"AI-Assisted: {session_id}"
    )


def delete_resource(env: Env, change: str, code: str, headers: dict[str, str], base: dict) -> Any:
    path = f"/api/v1/spaces/{env.sid}/code/changes/{change}/resources/dataset/{code}"
    return env.client.request(
        "DELETE", path, headers=env.auth("owner") | headers, json={"base": base}
    )


def audited_deletes(env: Env, change: str) -> list[dict[str, Any]]:
    with env.factory() as session:
        rows = session.execute(
            text("SELECT detail FROM audit_log WHERE action = :a AND resource = :r ORDER BY id"),
            {"a": "code.resource.assistant_delete", "r": change},
        ).all()
    return [r[0] for r in rows]


def test_deleting_via_the_assistant_is_audited_with_the_session(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    assert save(env, change, sales, {}, base={}).status_code == 200
    files = env.ok("GET", f"/changes/{change}/resources/dataset/{sales}", "owner")["files"]
    session_id = str(uuid.uuid4())
    gone = delete_resource(
        env, change, sales, VIA | {"X-Shuzi-Assistant-Session": session_id}, files
    )
    assert gone.status_code == 204, gone.text
    assert audited_deletes(env, change) == [
        {"kind": "dataset", "code": sales, "session": session_id}
    ]


def test_an_ordinary_or_refused_delete_is_not_audited_as_the_assistant(env: Env) -> None:
    sales, _ = codes(env)
    change = env.ok("POST", "/draft", "owner")["id"]
    assert save(env, change, sales, {}, base={}).status_code == 200
    files = env.ok("GET", f"/changes/{change}/resources/dataset/{sales}", "owner")["files"]
    stale = delete_resource(env, change, sales, VIA, {"x.yaml": "0" * 40})
    assert stale.status_code in (400, 409)
    assert audited_deletes(env, change) == []
    assert delete_resource(env, change, sales, {"X-Shuzi-Via": "other"}, files).status_code == 204
    assert audited_deletes(env, change) == []


def file_audits(env: Env, change: str) -> list[tuple[str, dict[str, Any]]]:
    with env.factory() as session:
        rows = session.execute(
            text(
                "SELECT action, detail FROM audit_log"
                " WHERE action LIKE 'code.resource.assistant_%' AND resource = :r ORDER BY id"
            ),
            {"r": change},
        ).all()
    return [(r[0], r[1]) for r in rows]


def save_file(env: Env, change: str, path: str, headers: dict[str, str], expected=None) -> Any:
    return env.client.request(
        "PUT",
        f"/api/v1/spaces/{env.sid}/code/changes/{change}/files",
        headers=env.auth("owner") | headers,
        json={"path": path, "content": f"# 说明 {uuid.uuid4().hex}\n", "expected_blob": expected},
    )


def delete_file(env: Env, change: str, path: str, headers: dict[str, str], blob: str) -> Any:
    return env.client.request(
        "DELETE",
        f"/api/v1/spaces/{env.sid}/code/changes/{change}/files",
        headers=env.auth("owner") | headers,
        params={"path": path, "expected_blob": blob},
    )


def test_writing_a_file_via_the_assistant_is_audited_as_a_doc(env: Env) -> None:
    change = env.ok("POST", "/draft", "owner")["id"]
    session_id = str(uuid.uuid4())
    saved = save_file(env, change, "AGENTS.md", VIA | {"X-Shuzi-Assistant-Session": session_id})
    assert saved.status_code == 200, saved.text
    assert file_audits(env, change) == [
        (ACTION, {"kind": "doc", "code": "AGENTS.md", "session": session_id})
    ]

    assert commit(env, change).endswith(f"AI-Assisted: {session_id}")


def test_an_ordinary_or_refused_file_write_is_not_audited(env: Env) -> None:
    change = env.ok("POST", "/draft", "owner")["id"]
    assert save_file(env, change, "AGENTS.md", {}).status_code == 200
    assert save_file(env, change, "a/AGENTS.md", {"X-Shuzi-Via": "other"}).status_code == 200
    stale = save_file(env, change, "AGENTS.md", VIA, expected="0" * 40)
    assert stale.status_code == 409, stale.text
    assert file_audits(env, change) == []


def test_deleting_a_file_via_the_assistant_is_audited(env: Env) -> None:
    change = env.ok("POST", "/draft", "owner")["id"]
    blob = save_file(env, change, "AGENTS.md", {}).json()["blob"]
    refused = delete_file(env, change, "AGENTS.md", VIA, "0" * 40)
    assert refused.status_code == 409, refused.text
    assert file_audits(env, change) == []
    session_id = str(uuid.uuid4())
    gone = delete_file(
        env, change, "AGENTS.md", VIA | {"X-Shuzi-Assistant-Session": session_id}, blob
    )
    assert gone.status_code == 204, gone.text
    assert file_audits(env, change) == [
        (
            "code.resource.assistant_delete",
            {"kind": "doc", "code": "AGENTS.md", "session": session_id},
        )
    ]
