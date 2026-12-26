# ruff: noqa: F811  pytest


from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine, delete

from core.settings import get_settings
from db.models import AiTenantPolicy, AiUsageDaily
from modules.codebase.codecs import report_id
from modules.governance import ai_agent
from tests.test_code_deploy import (  # noqa: F401  pytest
    default_env,
    env,
    run,
    ship,
)
from tests.test_code_deploy import request as deploy_request
from tests.test_code_repository import Env
from tests.test_code_repository import env as repo_env  # noqa: F401
from tests.test_code_tenant_instances import _deploy, other  # noqa: F401

pytestmark = pytest.mark.integration

MCP = "/api/v1/mcp"
NOT_FOUND = "Report not found or not visible to you"


def _enable(target: Env, *, quota: int | None = None, enabled: bool = True) -> None:

    with target.factory.begin() as session:
        session.add(
            AiTenantPolicy(
                tenant_id=target.tenant, enabled=enabled, model_ids=[], daily_token_quota=quota
            )
        )


@pytest.fixture(autouse=True)
def _forget_policies():
    yield
    engine = create_engine(get_settings().database_url)
    with engine.begin() as conn:
        conn.execute(delete(AiTenantPolicy).where(AiTenantPolicy.tenant_id.like("code\\_%")))
        conn.execute(delete(AiUsageDaily).where(AiUsageDaily.tenant_id.like("code\\_%")))
    engine.dispose()


def _call(target: Env, body: dict, *, user: str = "owner", admin: bool = False, space=None):
    headers = target.auth(user, admin=admin) | ({"X-Shuzi-Space": space} if space else {})
    return target.client.post(MCP, json={"jsonrpc": "2.0", "id": 1, **body}, headers=headers)


def _tool(name: str, **arguments) -> dict:
    return {"method": "tools/call", "params": {"name": name, "arguments": arguments}}


def test_a_tenant_that_is_not_enabled_gets_nothing_from_mcp(other: Env) -> None:
    for body in (
        {"method": "initialize", "params": {}},
        {"method": "tools/list", "params": {}},
        _tool("cube_list_models"),
        _tool("report_get", report_id="whatever"),
    ):
        response = _call(other, body)
        assert response.status_code == 403, (body["method"], response.text)
        assert ai_agent.TENANT_NOT_ENABLED in response.text

    _enable(other, enabled=False)
    assert _call(other, _tool("cube_list_models")).status_code == 403


def test_other_tenant_mcp_lists_only_its_own_models(env: Env, other: Env) -> None:
    tag = uuid.uuid4().hex[:8]
    sales, finance = f"sales_a{tag}", f"finance_a{tag}"
    _deploy(env, sales, finance)
    _enable(other)
    listed = _call(other, _tool("cube_list_models"))
    assert listed.status_code == 200, listed.text
    result = listed.json()["result"]

    assert result.get("isError") is not True and result["content"][0]["text"] == "[]"
    assert finance not in listed.text

    peek = _call(other, _tool("cube_get_metadata", model_id=finance)).json()
    assert peek["result"]["isError"] is True and "structuredContent" not in peek["result"]


def test_other_tenant_cannot_compare_a_model_it_does_not_own(env: Env, other: Env) -> None:

    tag = uuid.uuid4().hex[:8]
    sales, finance = f"sales_c{tag}", f"finance_c{tag}"
    _deploy(env, sales, finance)
    _enable(other)

    def compare(model_id: str, target: Env = other) -> dict:
        arguments = {
            "model_id": model_id,
            "view": "anything",
            "measure": "anything.amount",
            "time_dimension": "anything.day",
            "current": {"start": "2026-10-01", "end": "2026-10-31"},
            "previous": {"start": "2026-09-01", "end": "2026-09-30"},
        }
        return _call(target, _tool("cube_compare", **arguments)).json()

    foreign, missing = compare(finance), compare(f"ghost_{tag}")

    assert foreign["result"]["isError"] is True and "error" not in foreign
    assert foreign["result"]["content"] == missing["result"]["content"]

    owner = compare(finance, env)
    assert owner["result"]["content"][0] != missing["result"]["content"][0]
    assert finance not in str(foreign)


def test_other_tenant_cannot_read_default_tenant_reports(env: Env, other: Env) -> None:
    secret = f"绝密看板-{uuid.uuid4().hex[:6]}"
    board = {
        "kind": "dashboard",
        "config": {"tiles": [], "filters": {"dimensions": [], "metrics": []}, "tabs": []},
    }
    code = f"board_{uuid.uuid4().hex[:8]}"
    ship(env, [("dashboard", code, board, {"name": secret})])
    assert run(env, deploy_request(env)).status == "succeeded"
    _enable(other)
    target = report_id(env.sid, "dashboard", code)
    for space in (None, other.sid, env.sid):
        refused = _call(other, _tool("report_get", report_id=target), space=space).json()["result"]
        assert refused["isError"] is True, space
        text = refused["content"][0]["text"]
        assert text == NOT_FOUND and secret not in text, (space, text)

    ok = _call(env, _tool("report_get", report_id=target), space=env.sid).json()["result"]
    assert ok.get("isError") is not True and secret in ok["content"][0]["text"]


def test_tenant_admin_usage_is_only_its_own_tenant(other: Env) -> None:
    _enable(other, quota=500, enabled=False)
    today = datetime.now(timezone.utc).date()
    rows = [
        (other.tenant, "tenant-usage-own", 70),
        ("default", "tenant-usage-default-user", 30),
    ]
    engine = create_engine(get_settings().database_url)
    try:
        with engine.begin() as conn:
            for tenant, actor, tokens in rows:
                conn.execute(
                    AiUsageDaily.__table__.insert().values(
                        tenant_id=tenant,
                        actor_id=actor,
                        day=today,
                        model="m",
                        input_tokens=tokens,
                        cache_read_tokens=0,
                        cache_write_tokens=0,
                        output_tokens=0,
                        requests=1,
                        estimated_requests=0,
                    )  # fmt: skip
                )
        url = f"/api/v1/admin/ai-usage?from={today}&to={today}"
        headers = other.auth("owner", admin=True)
        body = other.client.get(f"{url}&group_by=user", headers=headers).json()
        assert [r["key"] for r in body["rows"]] == ["tenant-usage-own"]
        assert body["tenant_daily_token_quota"] == 500 and body["tenant_used_today"] == 70

        forbidden = other.client.get(f"{url}&group_by=tenant", headers=headers)
        assert forbidden.status_code == 403

        assert other.client.get(url, headers=other.auth("owner")).status_code == 403
    finally:
        with engine.begin() as conn:
            conn.execute(delete(AiUsageDaily).where(AiUsageDaily.actor_id.like("tenant-usage-%")))
        engine.dispose()
