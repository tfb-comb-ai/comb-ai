from __future__ import annotations

import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session

from apps.api import tenant_gate
from contracts.errors import LicenseRequiredError
from core.settings import get_settings
from db.models import CollectionJob, Workflow, WorkflowRun, WorkflowVersion
from modules.data_platform import collection_jobs
from modules.flow import repository as flows
from modules.governance import users
from tests.test_code_deploy import (  # noqa: F401  pytest
    codes,
    dataset,
    default_env,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env
from tests.test_code_repository import env as repo_env  # noqa: F401


def _get(target: Env, path: str, *, admin: bool = True, method: str = "GET", **kw):  # noqa: F811
    return target.client.request(
        method, f"/api/v1{path}", headers=target.auth("owner", admin=admin), **kw
    )


@pytest.mark.integration
def test_without_registered_families_other_tenants_get_nothing(
    repo_env: Env,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    assert _get(repo_env, "/spaces").status_code == 200
    monkeypatch.setattr(tenant_gate, "_families", ())
    for path in ("/spaces", "/semantic-models", "/auth/me"):
        response = _get(repo_env, path)
        assert response.status_code == 403, (path, response.text)
        assert "只有默认租户" in response.text


def test_without_multi_tenant_no_login_method_reaches_another_tenant(
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    monkeypatch.setattr(users, "_tenant_slot", None)
    with pytest.raises(LicenseRequiredError) as raised:
        users.require_tenant_slot(None, "t_new")  # type: ignore[arg-type]
    assert raised.value.params == {"feature": "multi_tenant"}


@pytest.mark.integration
def test_other_tenants_resources_are_not_found(env: Env, repo_env: Env) -> None:  # noqa: F811

    sales, finance = codes(env)
    ship(env, [("dataset", sales, dataset(env), {}), ("model", finance, model(env), {})])
    assert run(env, request(env)).status == "succeeded"
    workflow = f"wf_gate_{uuid.uuid4().hex[:8]}"
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        session.add(Workflow(id=workflow, name=workflow, space_id=env.sid))
        session.flush()

        session.add(
            WorkflowVersion(
                workflow_id=workflow,
                version=flows.DRAFT,
                graph={"nodes": [], "edges": []},
                note="租户A的草稿",
            )
        )
        job = session.scalar(
            CollectionJob.__table__.select()
            .with_only_columns(CollectionJob.__table__.c.id)
            .where(CollectionJob.__table__.c.collection_id == sales)
            .limit(1)
        )
    try:
        assert _get(env, f"/semantic-models/{finance}").status_code == 200
        assert _get(env, f"/dataset-collections/{sales}").status_code == 200
        assert _get(env, f"/flows/{workflow}/draft").status_code == 200
        assert "租户A的草稿" in _get(env, f"/flows/{workflow}/versions").text
        for path in (
            f"/semantic-models/{finance}",
            f"/dataset-collections/{sales}",
            f"/dataset-collections/jobs/{job}",
            f"/flows/{workflow}/draft",
            f"/flows/{workflow}/versions",
            f"/schema?model_id={finance}",
        ):
            for admin in (True, False):
                response = _get(repo_env, path, admin=admin)

                assert response.status_code in (403, 404, 422), (path, admin, response.text)
                assert "租户A的草稿" not in response.text
        listed = _get(repo_env, "/dataset-collections")
        assert listed.status_code == 200
        assert sales not in {r["draft"]["id"] for r in listed.json()}
    finally:
        with env.factory.begin() as session:
            session.info["tenant_id"] = env.tenant
            session.execute(delete(WorkflowVersion).where(WorkflowVersion.workflow_id == workflow))
            session.execute(delete(Workflow).where(Workflow.id == workflow))


@pytest.mark.integration
def test_one_tenant_cannot_take_every_build_slot() -> None:

    engine = create_engine(get_settings().database_url)
    busy, other = f"t_busy_{uuid.uuid4().hex[:6]}", f"t_other_{uuid.uuid4().hex[:6]}"
    now = datetime.now(timezone.utc)

    def stamp(tenant: str, status: str) -> datetime:
        return now.replace(year=1999 if tenant == other else 1998 if status == "queued" else 1997)

    jobs, runs = [], []
    with Session(engine) as session:
        for tenant, status, n in ((busy, "running", 2), (busy, "queued", 1), (other, "queued", 1)):
            for _ in range(n):
                job = CollectionJob(
                    collection_id=f"gate_{uuid.uuid4().hex[:10]}",
                    kind="publish",
                    actor_id="tester",
                    tenant_id=tenant,
                    status=status,
                    created_at=stamp(tenant, status),
                )
                session.add(job)
                run_row = WorkflowRun(
                    workflow_id=f"gate_{uuid.uuid4().hex[:10]}",
                    version=1,
                    trigger_type="manual",
                    tenant_id=tenant,
                    status=status,
                    lane=f"lane_{uuid.uuid4().hex[:6]}",
                    started_at=stamp(tenant, status),
                )
                session.add(run_row)
                session.flush()
                jobs.append(job.id)
                runs.append(run_row.id)
        session.commit()
    try:
        with Session(engine) as session:
            claimed = collection_jobs.claim_next_build(session)
            assert claimed is not None and claimed.id in jobs and claimed.tenant_id == busy
            session.rollback()
            claimed = collection_jobs.claim_next_build(session, tenant_limit=2)
            assert claimed is not None and claimed.tenant_id == other
            session.rollback()
            picked = flows.claim_next_run(session, tenant_limit=2)
            assert picked is not None and picked.tenant_id == other
            session.rollback()
    finally:
        with engine.begin() as connection:
            connection.execute(delete(CollectionJob).where(CollectionJob.id.in_(jobs)))
            connection.execute(delete(WorkflowRun).where(WorkflowRun.id.in_(runs)))
        engine.dispose()
