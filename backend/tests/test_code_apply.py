from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from db.code_models import CodeApply, CodeRemote, CodeRepo
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration


def _repo_id(e: Env) -> str:
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        return session.scalar(select(CodeRepo.id).where(CodeRepo.space_id == e.sid))


def unprotect(e: Env) -> None:
    e.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": True,
        },
    )


def set_production(e: Env, **values) -> None:
    production = e.ok("GET", "/environments")[0]
    e.ok(
        "PUT",
        "/environments/production",
        admin=True,
        json={
            "auto_deploy": production["auto_deploy"],
            "approvers": production.get("approvers", []),
            "expected_revision": production["revision"],
            **values,
        },
    )


def test_one_record_per_person_and_idempotency_key(env: Env) -> None:  # noqa: F811
    env.ok("GET", "")
    repo_id = _repo_id(env)

    def row() -> CodeApply:
        return CodeApply(
            id=str(uuid.uuid4()),
            tenant_id=env.tenant,
            repo_id=repo_id,
            created_by="u1",
            idempotency_key="k1",
            base_commit="a" * 40,
            resources=[],
            state="applied",
        )

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(row())
    with pytest.raises(IntegrityError), env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(row())
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        other = row()
        other.created_by = "u2"
        session.add(other)


def test_apply_ready_only_when_publishing_needs_no_approval(env: Env) -> None:  # noqa: F811
    unprotect(env)
    set_production(env, auto_deploy=True, approvers=[])
    summary = env.ok("GET", "")
    assert summary["apply_ready"] is True and summary["apply_blocked_reason"] is None

    set_production(env, auto_deploy=False)
    assert "自动上线" in env.ok("GET", "")["apply_blocked_reason"]
    set_production(env, auto_deploy=True, approvers=["someone"])
    assert "部署审批人" in env.ok("GET", "")["apply_blocked_reason"]
    set_production(env, approvers=[])
    assert env.ok("GET", "")["apply_ready"] is True

    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": False,
            "allow_self_approval": True,
        },
    )
    summary = env.ok("GET", "")
    assert summary["apply_ready"] is False and "批准" in summary["apply_blocked_reason"]
    unprotect(env)

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(
            CodeRemote(
                repo_id=_repo_id(env),
                tenant_id=env.tenant,
                mode="upstream",
                url="https://example.invalid/repo.git",
                username="u",
                credential="c",
                enabled=True,
                updated_by="u",
            )
        )
    assert "外部 Git" in env.ok("GET", "")["apply_blocked_reason"]


def test_my_draft_lists_changed_resources(env: Env) -> None:  # noqa: F811
    draft = env.ok("POST", "/draft", "writer")["id"]
    env.write(draft, "notes.md", "hello\n", "writer")
    env.write(draft, "reports/monthly/chart.yaml", "name: 月度\nmodel: m\nview: v\n", "writer")
    items = env.ok("GET", "/draft", "writer")["items"]
    assert {(i["kind"], i["code"], i["status"]) for i in items} == {
        ("file", "notes.md", "added"),
        ("chart", "monthly", "added"),
    }


def test_activity_of_a_space_without_a_repo_is_empty_and_creates_nothing(env: Env) -> None:  # noqa: F811
    from sqlalchemy import func

    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "还没有代码仓库的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    space = created.json()["id"]
    response = env.client.get(f"/api/v1/spaces/{space}/code/activity", headers=env.auth())
    assert response.status_code == 200 and response.json() == []
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert not session.scalar(
            select(func.count()).select_from(CodeRepo).where(CodeRepo.space_id == space)
        )


def test_filtered_activity_pages_through_publishes_until_it_has_enough(monkeypatch) -> None:

    from datetime import datetime, timedelta, timezone

    from contracts.code import CodeChangedResource, CodePublishRecord
    from modules.codebase import applying, publishing

    start = datetime(2026, 11, 1, tzinfo=timezone.utc)

    def record(i: int) -> CodePublishRecord:
        code = "alpha" if i % 10 == 0 else f"other{i}"
        return CodePublishRecord(
            id=f"p{i}",
            title=f"发布 {i}",
            created_by="u",
            created_by_name="u",
            merged_by="u",
            merged_by_name="u",
            merged_at=start - timedelta(minutes=i),
            merge_commit="c" * 40,
            changes=[CodeChangedResource(kind="chart", code=code, name=code, status="modified")],
            changed_total=1,
            live=True,
            deployment=None,
        )

    history = [record(i) for i in range(200)]
    calls: list[datetime | None] = []

    def list_records(_s, _p, _sid, limit=20, before=None, touching=None):
        if touching is None:
            calls.append(before)
        rows = [r for r in history if before is None or r.merged_at < before][:limit]
        if touching is not None:
            rows = [r for r in rows if any((c.kind, c.code) == touching for c in r.changes)]
        return rows

    monkeypatch.setattr(publishing, "list_records", list_records)
    found = applying._publishes(None, None, "s", "chart", "alpha", None, 12)  # type: ignore[arg-type]
    assert [r.id for r in found] == [f"p{i}" for i in range(0, 120, 10)]
    assert len(calls) == 3, "每页 50 条，凑够 12 条要翻三页"

    assert len(applying._publishes(None, None, "s", "chart", "alpha", None, 50)) == 20  # type: ignore[arg-type]

    calls.clear()
    assert len(applying._publishes(None, None, "s", None, None, None, 20)) == 20  # type: ignore[arg-type]
    assert len(calls) == 1


def test_filtering_finds_a_publish_whose_change_list_was_cut(env: Env) -> None:  # noqa: F811

    change = env.change("writer")
    paths = [f"notes/{i}.md" for i in range(9)]
    for path in paths:
        env.write(change, path, "x\n", "writer")
    env.ok("POST", f"/changes/{change}/submit", "writer")
    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    env.ok("POST", f"/changes/{change}/merge", "maint")
    everything = [i for i in env.ok("GET", "/activity") if i["id"] == change]
    assert everything and everything[0]["changed_total"] == 9
    shown = [c["code"] for c in everything[0]["changes"]]
    last = next(p for p in paths if p not in shown)
    found = env.ok("GET", "/activity", params={"kind": "file", "code": last})
    assert [i["id"] for i in found] == [change]
    assert last in [c["code"] for c in found[0]["changes"]]
    assert len(found[0]["changes"]) == 8


def test_space_admins_can_require_confirming_every_report_apply(env: Env) -> None:  # noqa: F811

    repo = env.ok("GET", "")
    assert repo["protection"]["always_confirm_reports"] is False
    body = repo["protection"] | {"always_confirm_reports": True}
    assert env.call("PUT", "/settings", "writer", json=body).status_code == 403
    saved = env.ok("PUT", "/settings", json=body)
    assert saved["protection"]["always_confirm_reports"] is True
    assert env.ok("GET", "", "reader")["protection"]["always_confirm_reports"] is True


def test_applying_a_report_first_thing_in_a_new_space_lists_it(env: Env) -> None:  # noqa: F811

    unprotect(env)
    for code, name in (("app_first", "第一个"), ("app_second", "第二个")):
        applied = env.ok(
            "POST",
            "/apply",
            json={
                "idempotency_key": str(uuid.uuid4()),
                "items": [
                    {
                        "kind": "dataapp",
                        "code": code,
                        "op": "save",
                        "definition": {"kind": "dataapp", "config": {"html": "<p>x</p>"}},
                        "name": name,
                        "directory": code,
                        "base": {},
                    }
                ],
            },
        )
        assert applied["state"] == "applied", applied["error"]

        assert applied["environment_commit"] == applied["candidate_commit"]
    listed = env.client.get(
        f"/api/v1/spaces/{env.sid}/files",
        params={"recursive": True, "kind": "dataapp"},
        headers=env.auth(),
    )
    assert listed.status_code == 200, listed.text
    assert {i["name"] for i in listed.json()["items"]} == {"第一个", "第二个"}
