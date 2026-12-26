# ruff: noqa: F811  pytest


from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import delete, select

from contracts.user import UserTokenCreate
from core.crypto import token_digest
from db.code_models import CodeApply, CodeChange, CodeDeployment, CodeRepo
from db.models import AppUser, UserToken
from modules.codebase import deploy
from modules.governance import users as user_service
from tests.test_code_agents import DATASET, put
from tests.test_code_repository import Env, default_env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

SECRET = "列 secret_col 在表 hr_salary 里不存在"
ISSUE = "hr_salary.bonus_col 类型不对"
NAME = "工资明细"
HIDDEN = (SECRET, ISSUE, NAME, "销售")


def role(e: Env, name: str, actions: list[str]) -> str:
    made = e.client.post(
        f"/api/v1/spaces/{e.sid}/roles", headers=e.auth(), json={"name": name, "actions": actions}
    )
    assert made.status_code == 201, made.text
    return made.json()["id"]


def member(e: Env, user: str, role_id: str) -> None:
    e.client.get("/api/v1/spaces", headers=e.auth(user))
    put_member = e.client.put(
        f"/api/v1/spaces/{e.sid}/members/{user}",
        headers=e.auth(),
        json={"actions": [], "role_ids": [role_id]},
    )
    assert put_member.status_code == 200, put_member.text


def seed(e: Env, creator: str) -> dict[str, str]:

    now = datetime.now(timezone.utc)
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == e.sid))
        change = session.scalar(
            select(CodeChange)
            .where(CodeChange.repo_id == repo.id, CodeChange.status == "merged")
            .order_by(CodeChange.merged_at.desc())
        )
        env = deploy.ensure_environment(session, repo)
        failed_deploy = CodeDeployment(
            id=str(uuid.uuid4()),
            tenant_id=e.tenant,
            environment_id=env.id,
            commit_sha=change.merge_commit,
            kind="deploy",
            status="failed",
            phase="compile",
            state={
                "issues": [
                    {"resource_kind": "dataset", "resource_code": "sales", "message": ISSUE}
                ],
                "model_compile": {"payroll_model": 1.5},
            },
            log=[{"at": now.isoformat(), "message": deploy.FAILED_LOG + SECRET}],
            error=SECRET,
            created_by=creator,
            finished_at=now,
        )
        session.add(failed_deploy)
        session.flush()
        env.deployment_id = failed_deploy.id

        def apply(state: str, **extra) -> str:
            row = CodeApply(
                id=str(uuid.uuid4()),
                tenant_id=e.tenant,
                repo_id=repo.id,
                created_by=creator,
                idempotency_key=uuid.uuid4().hex,
                base_commit="0" * 40,
                resources=[{"kind": "dataset", "code": "sales", "op": "save", "name": NAME}],
                state=state,
                **extra,
            )
            session.add(row)
            session.flush()
            return row.id

        request = {"items": [{"kind": "dataset", "code": "sales", "definition": {"name": NAME}}]}
        failed = apply("failed", error=SECRET, deployment_id=failed_deploy.id)
        return {
            "change": change.id,
            "deployment": failed_deploy.id,
            "failed": failed,
            "returned": apply("returned", error=SECRET, request=request),
            "pending": apply("pending_review", request=request),
            "approved": apply("approved", request=request, result_id=failed),
        }


def reads(e: Env, user: str, ids: dict[str, str]) -> list[str]:

    out = []
    for path in (
        f"/applies/{ids['failed']}",
        f"/applies/{ids['returned']}",
        f"/applies/{ids['pending']}",
        "/environments",
        "/environments/production/deployments",
        f"/deployments/{ids['deployment']}",
        f"/changes/{ids['change']}/publication",
        "/activity",
        "/publish-history",
    ):
        got = e.call("GET", path, user)
        assert got.status_code == 200, (path, got.text)
        out.append(got.text)
    return out


def test_error_text_follows_what_the_reader_can_see(default_env: Env) -> None:

    e = default_env
    put(e, {"数据集/sales/dataset.yaml": DATASET})
    tag = uuid.uuid4().hex[:8]
    viewer, creator, approver, blind = (f"{p}_{tag}" for p in ("v2", "v3", "ok", "rv"))
    code_only = role(e, "只看代码", ["code.view"])
    for user in (viewer, creator):
        member(e, user, code_only)
    member(
        e,
        approver,
        role(
            e,
            "审批",
            ["code.view", "code.review", "datasets.view", "tables.view", "workflows.view"],
        ),
    )
    member(e, blind, role(e, "只审代码", ["code.view", "code.review"]))
    ids = seed(e, creator)

    hidden = "\n".join(reads(e, viewer, ids))
    for text in HIDDEN:
        assert text not in hidden, text
    detail = e.ok("GET", f"/deployments/{ids['deployment']}", viewer)
    assert detail["status"] == "failed" and detail["model_compile"] == {}
    assert detail["issues"] == [] and detail["error"] == ""

    record = e.ok("GET", f"/applies/{ids['returned']}", viewer)
    assert record["request"] is None and record["resources"][0]["name"] == ""

    for user in (creator, "owner", approver):
        seen = "\n".join(reads(e, user, ids))
        assert SECRET in seen and ISSUE in seen, user
        assert e.ok("GET", f"/applies/{ids['failed']}", user)["issues"], user
        assert e.ok("GET", f"/applies/{ids['returned']}", user)["request"] is not None, user
    assert e.ok("GET", f"/deployments/{ids['deployment']}", "owner")["model_compile"]

    for action, key in (("return", "pending"), ("approve", "approved")):
        got = e.call("POST", f"/applies/{ids[key]}/{action}", blind, json={})
        assert got.status_code == 403, got.text
        assert SECRET not in got.text and NAME not in got.text
    returned = e.ok("POST", f"/applies/{ids['pending']}/return", approver, json={})
    assert returned["state"] == "returned" and returned["request"] is not None

    with e.factory.begin() as session:
        account = AppUser(id=viewer, tenant_id=e.tenant, code=viewer, role="viewer")
        session.add(account)
        session.flush()
        token, _ = user_service.create_token(session, account, UserTokenCreate(name="mcp-" + tag))
    try:
        for key in ("failed", "returned"):
            got = e.client.post(
                "/api/v1/mcp",
                headers={"Authorization": f"Bearer {token}"},
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": "code_apply_status",
                        "arguments": {"space_id": e.sid, "apply_id": ids[key]},
                    },
                },
            )
            assert got.status_code == 200, got.text
            result = got.json()["result"]
            assert result.get("isError") is not True, result
            body = json.dumps(result, ensure_ascii=False)
            for text in HIDDEN:
                assert text not in body, (key, text)
    finally:
        with e.factory.begin() as session:
            session.execute(delete(UserToken).where(UserToken.token_hash == token_digest(token)))
            session.execute(delete(AppUser).where(AppUser.id == viewer))
