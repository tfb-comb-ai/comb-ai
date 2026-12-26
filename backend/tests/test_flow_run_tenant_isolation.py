from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from tests.test_api import (
    _auth,
    admin_token,  # noqa: F401
    api_env,  # noqa: F401
    client,  # noqa: F401
)

pytestmark = pytest.mark.integration


@pytest.fixture
def runs(api_env: dict[str, Any]) -> Iterator[dict[str, dict[str, str]]]:  # noqa: F811

    from db.models import Workflow, WorkflowNodeRun, WorkflowRun

    tag = uuid.uuid4().hex[:8]
    workflow_id = f"wf_tenant_{tag}"

    later = datetime.now(timezone.utc) + timedelta(days=1)
    made: dict[str, dict[str, str]] = {}
    with api_env["factory"]() as s:
        s.add(Workflow(id=workflow_id, tenant_id="default", name=f"跨租户{tag}"))
        s.flush()
        for case, wf in (("saved", workflow_id), ("adhoc", "(未保存)")):
            made[case] = {}
            for status in ("success", "running"):
                run_id = str(uuid.uuid4())
                s.add(
                    WorkflowRun(
                        id=run_id,
                        workflow_id=wf,
                        version=0,
                        trigger_type="manual",
                        status=status,
                        tenant_id="default",
                        actor_type="user",
                        actor_id="tester",
                        started_at=later,
                        finished_at=later if status == "success" else None,
                        lane="",
                    )
                )
                s.flush()
                s.add(
                    WorkflowNodeRun(
                        run_id=run_id,
                        node_id="n1",
                        label="取数",
                        kind="sql",
                        status="success",
                        sample=[{"secret": "默认租户的数据"}],
                    )
                )
                made[case][status] = run_id
        s.commit()
    yield made
    ids = [r for case in made.values() for r in case.values()]
    with api_env["factory"]() as s:
        s.execute(delete(WorkflowNodeRun).where(WorkflowNodeRun.run_id.in_(ids)))
        s.execute(delete(WorkflowRun).where(WorkflowRun.id.in_(ids)))
        s.execute(delete(Workflow).where(Workflow.id == workflow_id))
        s.commit()


def _intruder() -> dict[str, str]:
    from modules.governance.tokens import issue_token

    tenant = f"t_{uuid.uuid4().hex[:8]}"
    return _auth(
        issue_token(actor_type="user", actor_id="intruder", role="admin", tenant_id=tenant)
    )


def _listed(http: TestClient, headers: dict[str, str]) -> set[str]:
    response = http.get("/api/v1/flows/runs", params={"limit": 200}, headers=headers)
    assert response.status_code == 200, response.text
    return {r["id"] for r in response.json()}


@pytest.mark.parametrize("case", ["saved", "adhoc"])
def test_别的租户的运行_不列出_详情实时流取消都是不存在(
    api_env: dict[str, Any],  # noqa: F811
    client: TestClient,  # noqa: F811
    admin_token: str,  # noqa: F811
    runs: dict[str, dict[str, str]],
    case: str,
) -> None:
    from db.models import WorkflowRun

    done, running = runs[case]["success"], runs[case]["running"]

    own = _auth(admin_token)
    assert {done, running} <= _listed(client, own)
    assert client.get(f"/api/v1/flows/runs/{done}", headers=own).status_code == 200

    other = _intruder()
    assert not {done, running} & _listed(client, other)
    missing = client.get(f"/api/v1/flows/runs/{uuid.uuid4()}", headers=other)
    for response in (
        client.get(f"/api/v1/flows/runs/{done}", headers=other),
        client.get(f"/api/v1/flows/runs/{done}/stream", headers=other),
        client.post(f"/api/v1/flows/runs/{running}/cancel", headers=other),
    ):
        assert response.status_code == 404, response.text
        assert response.json()["error"]["code"] == missing.json()["error"]["code"]
        assert "默认租户的数据" not in response.text
    with api_env["factory"]() as s:
        row = s.get(WorkflowRun, running)
        assert row is not None
        assert (row.status, row.cancel_requested) == ("running", False)
