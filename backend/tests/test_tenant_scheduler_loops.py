from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import Session, sessionmaker

from apps.scheduler.main import SchedulerApp
from contracts.dataset import DatasetSpec
from core.settings import Settings, get_settings
from db.code_models import CodeApply, CodeDeployment, CodeEnvironment
from db.models import AuditLog, DataVersion, TableAsset, Workflow, WorkflowRun, WorkflowVersion
from db.space_models import Space
from modules.data_platform import repository

pytestmark = pytest.mark.integration

TENANT = "t_loops"


@pytest.fixture
def app(tmp_path):
    engine = create_engine(get_settings().database_url)
    scheduler = SchedulerApp.__new__(SchedulerApp)
    scheduler.settings = Settings(
        DATA_ROOT=tmp_path,
        CUBE_SNAPSHOT_DATABASE_URL=get_settings().database_url,
        CUBE_SNAPSHOT_READER="",
        CUBEJS_API_SECRET="x" * 32,
    )
    scheduler.session_factory = sessionmaker(bind=engine, expire_on_commit=False)
    scheduler._registered = {}
    added: list[str] = []
    scheduler.scheduler = SimpleNamespace(
        add_job=lambda *a, **k: added.append(k["id"]),
        remove_job=lambda *a, **k: None,
        get_job=lambda *a: None,
    )
    scheduler.added = added
    yield scheduler
    with Session(engine) as session:
        session.info["tenant_id"] = TENANT
        for model in (WorkflowRun, WorkflowVersion):
            session.execute(delete(model).where(model.workflow_id.like("loops_%")))
        session.execute(delete(Workflow).where(Workflow.id.like("loops_%")))
        session.execute(delete(DataVersion).where(DataVersion.source_id.like("loops_%")))
        session.execute(delete(TableAsset).where(TableAsset.id.like("loops_%")))
        session.execute(delete(Space).where(Space.id.like("loops_%")))
        session.commit()
    engine.dispose()


def _workflow(app) -> str:
    workflow_id = f"loops_{uuid4().hex[:8]}"
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        session.add(
            Workflow(id=workflow_id, name="定时", schedule="0 3 * * *", published_version=1)
        )
        session.flush()
        session.add(
            WorkflowVersion(
                workflow_id=workflow_id, version=1, graph={"nodes": [], "edges": []}, note=""
            )
        )
        session.commit()
    return workflow_id


def _table(app) -> str:
    source = f"loops_{uuid4().hex[:8]}"
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        repository.save_dataset(
            session,
            DatasetSpec(
                id=source,
                name="别的租户",
                table="fact",
                primary_key=["id"],
                columns=[{"column": "id", "type": "integer", "nullable": False}],
            ),
        )
        session.add(
            DataVersion(
                source_id=source,
                version_id="v20261018T000000000",
                path=str(app.settings.data_root / source),
                status="ready",
            )
        )
        session.commit()
    return source


def test_scheduled_workflows_of_other_tenants_are_registered_and_run(app) -> None:
    workflow_id = _workflow(app)
    app.reconcile_jobs()
    assert f"workflow:{workflow_id}" in app.added

    app.run_workflow(workflow_id)
    with app.session_factory() as session:
        run = session.execute(
            select(WorkflowRun.__table__).where(WorkflowRun.__table__.c.workflow_id == workflow_id)
        ).first()
    assert run is not None and run.tenant_id == TENANT


def test_version_purge_covers_other_tenants(app, monkeypatch) -> None:
    from modules.data_platform import collection_snapshots, versioning

    source = _table(app)
    seen: list[str] = []
    monkeypatch.setattr(
        versioning, "purge_expired", lambda session, source_id, **_: seen.append(source_id) or []
    )
    monkeypatch.setattr(collection_snapshots, "purge", lambda *a, **k: 0)
    monkeypatch.setattr(app, "purge_cube_snapshots", lambda: None)
    app.purge_versions()
    assert source in seen


def test_snapshot_publication_and_refresh_cover_other_tenants(app, monkeypatch) -> None:
    from modules.data_platform import cube_snapshot
    from modules.semantic_models import service

    source = _table(app)
    published: list[str] = []
    refreshed: list[str | None] = []

    def publish(engine, source_id, version_id, directory, reader_role):
        if source_id != source:
            raise RuntimeError("不是这条用例的版本")
        published.append((source_id, reader_role))
        return {"fact": {"schema": "s", "table": "t"}}

    monkeypatch.setattr(cube_snapshot, "publish_query_snapshot", publish)
    woken: list[str] = []
    monkeypatch.setattr(app, "_wake", woken.append)
    from modules.data_platform import snapshot_readers

    try:
        app.publish_cube_snapshots()
        assert published == []
        monkeypatch.setattr(
            snapshot_readers,
            "reader_role",
            lambda session, tenant, default: "cube_reader_t" if tenant == TENANT else default,
        )
        for _ in range(5):
            app.publish_cube_snapshots()
            if published:
                break
        assert published == [(source, "cube_reader_t")]

        assert "published_models" in woken
        rows = [
            SimpleNamespace(id="m_default", tenant_id="default"),
            SimpleNamespace(id="m_t", tenant_id=TENANT),
        ]

        class Fake:
            def __init__(self) -> None:
                self.info: dict = {}

            def __enter__(self):
                return self

            def __exit__(self, *_a) -> None:
                return None

            def execute(self, _statement):
                return SimpleNamespace(all=lambda: [(r.id, r.tenant_id) for r in rows])

            def scalar(self, _statement):
                return SimpleNamespace(id=self.info["tenant_id"])

            def commit(self) -> None:
                return None

        def advance(session, _settings, row, **_kwargs):
            refreshed.append(session.info.get("tenant_id"))

        monkeypatch.setattr(service, "_advance", advance)
        service.refresh_published_models(Fake, app.settings)
        assert refreshed == ["default", TENANT]
    finally:
        from db.models import CubeSnapshotPublication

        with app.session_factory() as session:
            session.execute(
                delete(CubeSnapshotPublication).where(CubeSnapshotPublication.source_id == source)
            )
            session.commit()


def test_owned_query_without_tenant_is_logged(app, monkeypatch) -> None:
    from db import tenancy

    logged: list[dict] = []
    monkeypatch.setattr(
        tenancy,
        "logger",
        SimpleNamespace(warning=lambda event, **kw: logged.append({"event": event, **kw})),
    )
    with app.session_factory() as session:
        session.scalars(select(TableAsset).limit(1)).all()
        session.execute(select(TableAsset.__table__.c.id).limit(1)).all()
        session.info["tenant_id"] = TENANT
        session.scalars(select(TableAsset).limit(1)).all()
    assert [entry["models"] for entry in logged if entry["event"] == "tenant_missing"] == [
        ["TableAsset"]
    ]


def test_tenant_missing_is_rate_limited_per_call_site(app, monkeypatch) -> None:

    from db import tenancy

    logged: list[dict] = []
    monkeypatch.setattr(
        tenancy,
        "logger",
        SimpleNamespace(warning=lambda event, **kw: logged.append({"event": event, **kw})),
    )
    monkeypatch.setattr(tenancy, "_reported", {})

    def loop(times: int) -> None:
        with app.session_factory() as session:
            for _ in range(times):
                session.scalars(select(TableAsset).limit(1)).all()

    loop(5)
    assert len(logged) == 1
    assert logged[0]["models"] == ["TableAsset"]
    assert logged[0]["site"].endswith(".py:" + logged[0]["site"].rsplit(":", 1)[1])
    assert "test_tenant_scheduler_loops.py" in logged[0]["site"]
    assert logged[0]["repeated"] == 0
    monkeypatch.setattr(tenancy, "TENANT_MISSING_EVERY_SECONDS", 0.0)
    loop(1)
    assert len(logged) == 2 and logged[1]["repeated"] == 4


def test_demo_completion_check_session_has_the_demo_tenant(app) -> None:

    from modules.demo import seeder

    with seeder._scope(app.session_factory) as session:
        assert session.info["tenant_id"] == seeder.TENANT


def _capture_tenant_missing(monkeypatch) -> list[dict]:
    from db import tenancy

    logged: list[dict] = []
    monkeypatch.setattr(
        tenancy,
        "logger",
        SimpleNamespace(warning=lambda event, **kw: logged.append({"event": event, **kw})),
    )
    monkeypatch.setattr(tenancy, "_reported", {})
    return logged


@pytest.fixture
def other_tenant_repo(app, monkeypatch, tmp_path):

    from modules.codebase import deploy, service
    from modules.governance.tokens import Principal
    from modules.repository import engine as git_engine

    monkeypatch.setenv("CODE_STORE_ROOT", str(tmp_path / "code"))
    get_settings.cache_clear()
    space_id = f"loops_{uuid4().hex[:8]}"
    principal = Principal(actor_type="user", actor_id="owner", role="admin", tenant_id=TENANT)
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        space = Space(
            id=space_id, tenant_id=TENANT, name="别的租户仓库", kind="team", owner_id="owner"
        )
        session.add(space)
        session.flush()
        repo = service._ensure_repo(session, principal, space)
        env = deploy.ensure_environment(session, repo)
        head = service._ref(session, repo, service.MAIN).commit_sha
        store = service._store(repo)
        files = dict(git_engine.files_at(store, head))
        files["models/m_other/model.yaml"] = git_engine.put_blob(store, b"id: m_other\n")
        candidate = git_engine.create_commit(
            store,
            tree=git_engine.write_tree(store, files),
            parents=[head],
            author="owner <owner>",
            message="候选模型改动",
        )
        session.commit()
    tracked_resources: list[str] = [repo.id]
    yield SimpleNamespace(
        space_id=space_id,
        repo_id=repo.id,
        env_id=env.id,
        head=head,
        candidate=candidate,
        track_audit=tracked_resources.append,
    )
    with app.session_factory() as session:
        session.execute(delete(AuditLog).where(AuditLog.resource.in_(tracked_resources)))
        session.execute(delete(Space).where(Space.id == space_id))
        session.commit()
    get_settings.cache_clear()


def test_applying_dispatch_covers_other_tenants(app, other_tenant_repo, monkeypatch) -> None:

    from modules.codebase import applying

    apply_id = str(uuid4())
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        session.add(
            CodeApply(
                id=apply_id,
                tenant_id=TENANT,
                repo_id=other_tenant_repo.repo_id,
                created_by="owner",
                idempotency_key=f"dispatch-{apply_id}",
                base_commit=other_tenant_repo.head,
                candidate_commit=other_tenant_repo.candidate,
                resources=[{"kind": "model", "code": "m_other", "op": "save"}],
                state="queued",
                requester={"actor_id": "owner", "tenant_id": TENANT},
            )
        )
        session.commit()

    logged = _capture_tenant_missing(monkeypatch)
    applying.dispatch(app.session_factory)

    assert [entry for entry in logged if entry["event"] == "tenant_missing"] == []
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        row = session.get(CodeApply, apply_id)
        assert row is not None and row.deployment_id is not None
        deployment = session.get(CodeDeployment, row.deployment_id)
        assert deployment is not None
        assert deployment.tenant_id == TENANT
        assert deployment.status == "queued"
        assert deployment.state.get("apply_id") == apply_id


@pytest.mark.parametrize("how", ["cancelled", "missing"])
def test_applying_reconcile_finalizes_stuck_apply_of_other_tenants(
    app, other_tenant_repo, monkeypatch, how: str
) -> None:

    from modules.codebase import applying

    apply_id = str(uuid4())
    deployment_id = str(uuid4())
    other_tenant_repo.track_audit(apply_id)
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        if how == "cancelled":
            session.add(
                CodeDeployment(
                    id=deployment_id,
                    tenant_id=TENANT,
                    environment_id=other_tenant_repo.env_id,
                    commit_sha=other_tenant_repo.candidate,
                    kind="deploy",
                    status="cancelled",
                    phase="compile",
                    error="被取消",
                    created_by="owner",
                )
            )
            session.flush()
        session.add(
            CodeApply(
                id=apply_id,
                tenant_id=TENANT,
                repo_id=other_tenant_repo.repo_id,
                created_by="owner",
                idempotency_key=f"reconcile-{how}-{apply_id}",
                base_commit=other_tenant_repo.head,
                candidate_commit=other_tenant_repo.candidate,
                deployment_id=deployment_id,
                resources=[{"kind": "model", "code": "m_other", "op": "save"}],
                state="building",
            )
        )
        session.commit()

    logged = _capture_tenant_missing(monkeypatch)
    applying.reconcile(app.session_factory)

    assert [entry for entry in logged if entry["event"] == "tenant_missing"] == []
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        row = session.get(CodeApply, apply_id)
        assert row is not None
        assert row.state == "failed"
        assert row.finished_at is not None
        assert row.error == ("被取消" if how == "cancelled" else applying.LOST_MESSAGE)


def test_applying_reconcile_releases_row_policy_slot_of_other_tenants(
    app, other_tenant_repo, monkeypatch
) -> None:

    from modules.codebase import applying

    apply_id = str(uuid4())
    other_tenant_repo.track_audit(apply_id)
    choice = {"unrestricted": False, "policy_id": "rp_1"}
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        env = session.get(CodeEnvironment, other_tenant_repo.env_id)
        assert env is not None
        env.row_policies = {"m_existing": choice, "m_copy": choice}
        before_revision = env.revision
        session.add(
            CodeApply(
                id=apply_id,
                tenant_id=TENANT,
                repo_id=other_tenant_repo.repo_id,
                created_by="owner",
                idempotency_key=f"release-{apply_id}",
                base_commit=other_tenant_repo.head,
                candidate_commit=other_tenant_repo.candidate,
                resources=[{"kind": "model", "code": "m_copy", "op": "save", "row_policy": choice}],
                state="failed",
                error="上线失败",
            )
        )
        session.commit()

    logged = _capture_tenant_missing(monkeypatch)
    applying.reconcile(app.session_factory)

    assert [entry for entry in logged if entry["event"] == "tenant_missing"] == []
    with app.session_factory() as session:
        session.info["tenant_id"] = TENANT
        env = session.get(CodeEnvironment, other_tenant_repo.env_id)
        row = session.get(CodeApply, apply_id)
        assert env is not None and row is not None
        assert env.row_policies == {"m_existing": choice}
        assert env.revision == before_revision + 1
        assert all("row_policy" not in item for item in row.resources)
