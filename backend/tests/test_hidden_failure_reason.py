# ruff: noqa: F811  pytest


from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from db.code_models import CodeChange, CodeDeployment, CodeRepo
from modules.codebase import deploy
from tests.test_code_agents import DATASET, put
from tests.test_code_apply_visibility import member, role
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

SECRET = "列 secret_col 在表 hr_salary 里不存在"


def merged_change(e: Env) -> CodeChange:
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == e.sid))
        return session.scalar(
            select(CodeChange)
            .where(CodeChange.repo_id == repo.id, CodeChange.status == "merged")
            .order_by(CodeChange.merged_at.desc())
        )


def test_publish_approved_by_someone_else_then_failed(env: Env) -> None:

    put(env, {"数据集/sales/dataset.yaml": DATASET})
    requester = f"rp_{uuid.uuid4().hex[:8]}"
    member(env, requester, role(env, "报表", ["code.view", "code.edit"]))
    change = merged_change(env)
    now = datetime.now(timezone.utc)
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        environment = deploy.ensure_environment(session, repo)
        row = CodeDeployment(
            id=str(uuid.uuid4()),
            tenant_id=env.tenant,
            environment_id=environment.id,
            commit_sha=change.merge_commit,
            kind="deploy",
            status="failed",
            phase="compile",
            log=[{"at": now.isoformat(), "message": deploy.FAILED_LOG + SECRET}],
            error=SECRET,
            created_by="owner",
            finished_at=now,
        )
        session.add(row)
        session.flush()
        deployment = row.id

    seen = env.ok("GET", f"/changes/{change.id}/publication", requester)["deployment"]
    assert seen["status"] == "failed" and seen["error"] == "" and seen["error_hidden"] is True
    detail = env.ok("GET", f"/deployments/{deployment}", requester)
    assert SECRET not in str(detail)
    assert [x["message"] for x in detail["log"]] == [deploy.HIDDEN_REASON]

    full = env.ok("GET", f"/changes/{change.id}/publication", "owner")["deployment"]
    assert full["error"] == SECRET and full["error_hidden"] is False
    log = env.ok("GET", f"/deployments/{deployment}", "owner")["log"]
    assert [x["message"] for x in log] == [deploy.FAILED_LOG + SECRET]


def test_restore_and_staleness_name_only_what_the_reader_can_see(env: Env) -> None:
    editor = f"ed_{uuid.uuid4().hex[:8]}"
    member(env, editor, role(env, "报表", ["code.view", "code.edit"]))
    draft = env.ok("POST", "/draft", editor)["id"]
    put(env, {"数据集/sales/dataset.yaml": DATASET})

    def names(items: list[dict]) -> dict[str, str]:
        return {i["code"]: i["name"] for i in items if i["kind"] == "dataset"}

    stale = env.ok("GET", f"/changes/{draft}/staleness", editor)["stale"]
    assert names(stale) == {"sales": "sales"}
    assert names(env.ok("GET", f"/changes/{draft}/staleness", "owner")["stale"]) == {
        "sales": "销售"
    }

    change = merged_change(env).id
    restored = env.ok("POST", f"/publish-history/{change}/restore", editor)["restored"]
    assert names(restored) == {"sales": "sales"}
    restored = env.ok("POST", f"/publish-history/{change}/restore", "owner")["restored"]
    assert names(restored) == {"sales": "销售"}
