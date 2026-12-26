from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, event, select, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import (
    AuditLog,
    CollectionJob,
    DataConnection,
    DatasetCollection,
    DataVersion,
    FlowCredential,
    LandingJob,
    SyncRun,
    TableAsset,
    Workflow,
    WorkflowRun,
    WorkflowVersion,
)
from db.recycle_models import RecycleEntry
from db.space_models import Space, SpacePerson
from db.variable_models import Variable, VariableGroup
from modules.governance.tokens import issue_token


@pytest.fixture
def resource_api(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    prefix = "settings_" + uuid4().hex[:10]
    users = [prefix + "_owner", prefix + "_reader"]
    identifiers = {
        kind: prefix + "_" + kind
        for kind in (
            "workflow",
            "connection",
            "credential",
            "variable_group",
            "table",
            "collection",
        )
    }

    def auth(reader=False, admin=True):
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type="user", actor_id=users[bool(reader)], role="admin" if admin else "viewer"
            )
        }

    def sessions():
        with factory.begin() as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_session] = sessions
    with TestClient(app) as client:
        created = client.post("/api/v1/spaces", headers=auth(), json={"name": prefix})
        assert created.status_code == 201, created.text
        sid = created.json()["id"]
        client.get("/api/v1/spaces", headers=auth(reader=True, admin=False))
        added = client.put(
            f"/api/v1/spaces/{sid}/members/{users[1]}", headers=auth(), json={"actions": []}
        )
        assert added.status_code == 200, added.text
        with factory.begin() as session:
            session.add(Workflow(id=identifiers["workflow"], name=prefix, space_id=sid))
            session.add(
                DatasetCollection(
                    id=identifiers["collection"],
                    space_id=sid,
                    draft={"id": identifiers["collection"], "name": prefix, "tables": []},
                )
            )
            session.add(
                TableAsset(
                    id=identifiers["table"],
                    name=prefix,
                    table_name="data",
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "string", "nullable": False}],
                    space_id=sid,
                    retention={},
                )
            )
            session.add(
                DataConnection(
                    id=identifiers["connection"],
                    name=prefix,
                    kind="postgresql",
                    dsn="postgresql://example.invalid/db",
                    space_id=sid,
                )
            )
            session.add(
                FlowCredential(
                    id=identifiers["credential"],
                    code=prefix,
                    name=prefix,
                    secret_enc="never-decrypted",
                    space_id=sid,
                )
            )
            session.add(
                VariableGroup(
                    id=identifiers["variable_group"], scope="space", owner_id=sid, name=prefix
                )
            )
            session.flush()
            session.add(
                WorkflowVersion(
                    workflow_id=identifiers["workflow"], version=0, graph={"nodes": [], "edges": []}
                )
            )
            session.add(
                Variable(
                    group_id=identifiers["variable_group"],
                    name="scoped",
                    type="text",
                    value="space-value",
                )
            )
        yield client, auth, sid, identifiers, users, contextmanager(sessions)
        with factory.begin() as session:
            session.info["include_recycled"] = True
            session.execute(delete(RecycleEntry).where(RecycleEntry.space_id == sid))
            session.execute(delete(LandingJob).where(LandingJob.dataset_id == identifiers["table"]))
            session.execute(
                delete(CollectionJob).where(
                    CollectionJob.collection_id == identifiers["collection"]
                )
            )
            session.execute(
                delete(WorkflowRun).where(WorkflowRun.workflow_id == identifiers["workflow"])
            )
            for model, kind in (
                (Workflow, "workflow"),
                (DatasetCollection, "collection"),
                (DataConnection, "connection"),
                (FlowCredential, "credential"),
                (VariableGroup, "variable_group"),
                (TableAsset, "table"),
            ):
                session.execute(delete(model).where(model.id == identifiers[kind]))
            session.execute(delete(AuditLog).where(AuditLog.actor_id.in_(users)))
            session.execute(delete(Space).where(Space.owner_id.in_(users)))
            session.execute(
                delete(SpacePerson).where(
                    SpacePerson.user_id.in_(users), SpacePerson.tenant_id == "default"
                )
            )
    engine.dispose()
    get_settings.cache_clear()


@pytest.mark.integration
@pytest.mark.parametrize(
    "kind,path",
    [
        ("workflow", "/flows/{id}/draft"),
        ("connection", "/connections/{id}"),
        ("credential", "/credentials/{id}/versions"),
    ],
)
def test_closed_inheritance_is_enforced_on_old_management_urls(resource_api, kind, path):
    client, auth, sid, ids, users, sessions = resource_api
    before = client.get("/api/v1" + path.format(id=ids[kind]), headers=auth())
    assert before.status_code == 200, before.text
    changed = client.put(
        f"/api/v1/spaces/{sid}/resources/{kind}/{ids[kind]}/access",
        headers=auth(),
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert changed.status_code == 200, changed.text
    denied = client.get("/api/v1" + path.format(id=ids[kind]), headers=auth())
    assert denied.status_code in {403, 404}, denied.text


@pytest.mark.integration
def test_hidden_connection_credential_and_variable_group_are_not_listed(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    for kind in ("connection", "credential", "variable_group"):
        response = client.put(
            f"/api/v1/spaces/{sid}/resources/{kind}/{ids[kind]}/access",
            headers=auth(),
            json={"inherit": False, "grants": [], "expected_revision": 0},
        )
        assert response.status_code == 200, response.text
    for kind, path in (
        ("connection", "/connections"),
        ("credential", "/credentials"),
        ("variable_group", "/variables/groups"),
    ):
        response = client.get("/api/v1" + path, headers=auth())
        assert response.status_code == 200, response.text
        assert ids[kind] not in [
            (item["spec"]["id"] if kind == "connection" else item["id"]) for item in response.json()
        ]
    values = client.get("/api/v1/variables", headers=auth())
    assert values.status_code == 200, values.text
    assert ids["variable_group"] not in [item["group_id"] for item in values.json()]


@pytest.mark.integration
def test_non_platform_builder_can_read_flow_definition_but_cannot_run_or_pause(resource_api):

    client, auth, sid, ids, users, sessions = resource_api
    role = client.post(
        f"/api/v1/spaces/{sid}/roles",
        headers=auth(),
        json={"name": "Workflow editor", "actions": ["workflows.view", "workflows.edit"]},
    )
    assert role.status_code == 201, role.text
    assigned = client.put(
        f"/api/v1/spaces/{sid}/members/{users[1]}",
        headers=auth(),
        json={"actions": [], "role_ids": [role.json()["id"]]},
    )
    assert assigned.status_code == 200, assigned.text
    draft = client.get(
        f"/api/v1/flows/{ids['workflow']}/draft", headers=auth(reader=True, admin=False)
    )
    assert draft.status_code == 200, draft.text
    paused = client.put(
        f"/api/v1/flows/{ids['workflow']}/enabled",
        headers=auth(reader=True, admin=False),
        json={"enabled": False},
    )
    assert paused.status_code == 403, paused.text
    denied = client.post(
        f"/api/v1/flows/{ids['workflow']}/run", headers=auth(reader=True, admin=False), json={}
    )
    assert denied.status_code == 403, denied.text
    changed = client.put(
        f"/api/v1/spaces/{sid}/resources/workflow/{ids['workflow']}/access",
        headers=auth(),
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert changed.status_code == 200, changed.text
    denied = client.get(
        f"/api/v1/flows/{ids['workflow']}/draft", headers=auth(reader=True, admin=False)
    )
    assert denied.status_code in {403, 404}, denied.text


@pytest.mark.integration
def test_closed_report_access_hides_content_and_listing(resource_api):
    client, auth, sid, ids, users, sessions = resource_api

    from contracts.report_library import LibraryCreate, ReportDocument
    from modules.governance import report_library
    from modules.governance.tokens import Principal

    owner = Principal(actor_type="user", actor_id=users[0], role="admin", tenant_id="default")
    with sessions() as session:
        created = report_library.create(
            session,
            owner,
            sid,
            LibraryCreate(
                name="Private report",
                kind="dataapp",
                document=ReportDocument(kind="dataapp", config={"html": "<p>content</p>"}),
            ),
        )
    report = {"id": created.id}
    changed = client.put(
        f"/api/v1/spaces/{sid}/resources/report/{report['id']}/access",
        headers=auth(),
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert changed.status_code == 200, changed.text
    denied = client.get(f"/api/v1/spaces/{sid}/files/{report['id']}", headers=auth())
    assert denied.status_code in {403, 404}, denied.text
    listed = client.get(f"/api/v1/spaces/{sid}/files", headers=auth())
    assert listed.status_code == 200, listed.text
    assert report["id"] not in [item["id"] for item in listed.json()["items"]]
    assert listed.json()["total"] == 0


@pytest.mark.integration
def test_delegated_workflow_delete_and_restore_preserve_resource_policy(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    role = client.post(
        f"/api/v1/spaces/{sid}/roles",
        headers=auth(),
        json={"name": "Workflow custodian", "actions": ["workflows.view", "workflows.delete"]},
    )
    assert role.status_code == 201, role.text
    assigned = client.put(
        f"/api/v1/spaces/{sid}/members/{users[1]}",
        headers=auth(),
        json={"actions": [], "role_ids": [role.json()["id"]]},
    )
    assert assigned.status_code == 200, assigned.text
    deleted = client.delete(
        f"/api/v1/flows/{ids['workflow']}", headers=auth(reader=True, admin=False)
    )
    assert deleted.status_code == 204, deleted.text
    listing = client.get("/api/v1/recycle", headers=auth(reader=True, admin=False))
    assert listing.status_code == 200, listing.text
    entry = next(item for item in listing.json() if item["resource_id"] == ids["workflow"])
    restored = client.post(
        f"/api/v1/recycle/{entry['id']}/restore", headers=auth(reader=True, admin=False)
    )
    assert restored.status_code == 204, restored.text
    assert (
        client.get(
            f"/api/v1/flows/{ids['workflow']}/draft", headers=auth(reader=True, admin=False)
        ).status_code
        == 200
    )


@pytest.mark.integration
def test_closed_workflow_access_hides_global_run_history(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    run_id = str(uuid4())
    with sessions() as session:
        session.add(WorkflowRun(id=run_id, workflow_id=ids["workflow"], status="success"))
    before = client.get("/api/v1/flows/runs", headers=auth())
    assert before.status_code == 200
    assert run_id in [item["id"] for item in before.json()]
    changed = client.put(
        f"/api/v1/spaces/{sid}/resources/workflow/{ids['workflow']}/access",
        headers=auth(),
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert changed.status_code == 200
    listed = client.get("/api/v1/flows/runs", headers=auth())
    assert listed.status_code == 200
    assert run_id not in [item["id"] for item in listed.json()]
    with sessions() as session:
        session.execute(delete(WorkflowRun).where(WorkflowRun.id == run_id))


@pytest.mark.integration
def test_variable_writer_completes_before_contending_recycle(resource_api):

    from concurrent.futures import ThreadPoolExecutor
    from threading import Event, get_ident

    from contracts.recycle import DeleteOptions
    from modules.governance import recycle, spaces
    from modules.governance.tokens import Principal

    _, _, sid, ids, users, sessions = resource_api
    principal = Principal(actor_type="user", actor_id=users[0], role="admin")
    waiting = Event()
    writer_thread = get_ident()

    def observe(_connection, _cursor, statement, _parameters, _context, _many):
        if (
            get_ident() != writer_thread
            and "FROM workspace" in statement
            and "FOR UPDATE" in statement
        ):
            waiting.set()

    def delete_variable(identifier):
        with sessions() as session:
            session.execute(text("SET LOCAL lock_timeout = '3s'"))
            recycle.remove(session, principal, "variable", identifier, DeleteOptions())

    with sessions() as session:
        variable_id = session.scalar(
            select(Variable.id).where(Variable.group_id == ids["variable_group"])
        )
        engine = session.get_bind()
    event.listen(engine, "before_cursor_execute", observe)
    try:
        with ThreadPoolExecutor(max_workers=1) as executor:
            with sessions() as writer:
                spaces.require_space(writer, principal, sid, write=True)
                deleted = executor.submit(delete_variable, variable_id)
                assert waiting.wait(2), "recycle did not reach the contended space mutex"
                value = writer.scalar(
                    select(Variable).where(Variable.id == variable_id).with_for_update(nowait=True)
                )
                value.value = "writer completed"
                writer.flush()
            deleted.result(timeout=5)
        with sessions() as session, recycle.including_recycled(session):
            value = session.get(Variable, variable_id)
            assert value.deleted_at is not None
            assert value.value == "writer completed"
    finally:
        event.remove(engine, "before_cursor_execute", observe)


@pytest.mark.integration
def test_storage_directory_and_job_counts_follow_resource_access(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    with sessions() as session:
        session.add(SyncRun(source_id=ids["table"], status="failed", error="private"))
        session.add(
            LandingJob(dataset_id=ids["table"], actor_id=users[0], status="failed", error="private")
        )
        session.add(
            WorkflowRun(
                workflow_id=ids["workflow"], actor_id=users[0], status="failed", error="private"
            )
        )
        session.add(
            CollectionJob(
                collection_id=ids["collection"],
                kind="refresh",
                definition_revision=1,
                trigger="manual",
                actor_id=users[0],
                status="failed",
                error="private",
            )
        )
    before = client.get("/api/v1/platform/storage", headers=auth()).json()
    before_jobs = client.get("/api/v1/jobs?bucket=done", headers=auth()).json()
    assert ids["table"] in [
        item["source_id"] for item in client.get("/api/v1/admin/runs", headers=auth()).json()
    ]
    for kind in ("table", "workflow", "collection"):
        changed = client.put(
            f"/api/v1/spaces/{sid}/resources/{kind}/{ids[kind]}/access",
            headers=auth(),
            json={"inherit": False, "grants": [], "expected_revision": 0},
        )
        assert changed.status_code == 200
    after = client.get("/api/v1/platform/storage", headers=auth()).json()
    assert ids["table"] not in [item["id"] for item in after["datasets"]]
    assert after["dataset_count"] == before["dataset_count"] - 1
    jobs = client.get("/api/v1/jobs?bucket=done", headers=auth()).json()
    assert not any(item["title"] == ids["table"] for item in jobs["items"])
    assert jobs["done_count"] == before_jobs["done_count"] - 3
    assert ids["table"] not in [
        item["source_id"] for item in client.get("/api/v1/admin/runs", headers=auth()).json()
    ]
    assert client.get(
        f"/api/v1/admin/runs?source_id={ids['table']}", headers=auth()
    ).status_code in {403, 404}


@pytest.mark.integration
@pytest.mark.parametrize("kind", ["workflow", "landing", "dataset"])
def test_job_cancel_cannot_bypass_closed_resource_access(resource_api, kind):
    client, auth, sid, ids, users, sessions = resource_api
    with sessions() as session:
        resource_kind = {"workflow": "workflow", "landing": "table", "dataset": "collection"}[kind]
        job = (
            WorkflowRun(workflow_id=ids["workflow"], actor_id=users[0], status="queued")
            if kind == "workflow"
            else LandingJob(dataset_id=ids["table"], actor_id=users[0], status="queued")
            if kind == "landing"
            else CollectionJob(
                collection_id=ids["collection"],
                kind="refresh",
                definition_revision=1,
                trigger="manual",
                actor_id=users[0],
                status="queued",
            )
        )
        session.add(job)
        session.flush()
        job_id = job.id
    changed = client.put(
        f"/api/v1/spaces/{sid}/resources/{resource_kind}/{ids[resource_kind]}/access",
        headers=auth(),
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert changed.status_code == 200
    denied = client.post(f"/api/v1/jobs/{kind}/{job_id}/cancel", headers=auth())
    assert denied.status_code in {403, 404}, denied.text


@pytest.mark.integration
@pytest.mark.parametrize("kind", ["workflow", "landing", "dataset"])
@pytest.mark.parametrize("own_task", [False, True])
def test_view_only_job_can_be_stopped_only_by_its_submitter(resource_api, kind, own_task):
    client, auth, sid, ids, users, sessions = resource_api
    resource_kind = {"workflow": "workflow", "landing": "table", "dataset": "collection"}[kind]
    owner = users[0] if own_task else users[1]
    with sessions() as session:
        if kind == "workflow":
            job = WorkflowRun(workflow_id=ids["workflow"], actor_id=owner, status="queued")
        elif kind == "landing":
            job = LandingJob(dataset_id=ids["table"], actor_id=owner, status="queued")
        else:
            job = CollectionJob(
                collection_id=ids["collection"],
                kind="refresh",
                definition_revision=1,
                trigger="manual",
                actor_id=owner,
                status="queued",
            )
        session.add(job)
        session.flush()
        job_id = job.id
        model = type(job)
    changed = client.put(
        f"/api/v1/spaces/{sid}/resources/{resource_kind}/{ids[resource_kind]}/access",
        headers=auth(),
        json={
            "inherit": False,
            "grants": [{"subject_type": "user", "subject_id": users[0], "actions": ["view"]}],
            "expected_revision": 0,
        },
    )
    assert changed.status_code == 200, changed.text
    visible = client.get(f"/api/v1/jobs?kind={kind}", headers=auth()).json()
    assert job_id in {item["id"] for item in visible["items"]}
    stopped = client.post(f"/api/v1/jobs/{kind}/{job_id}/cancel", headers=auth())
    assert stopped.status_code == (200 if own_task else 403), stopped.text
    if not own_task:
        with sessions() as session:
            unchanged = session.get(model, job_id)
            assert unchanged.status == "queued"
            if kind == "landing":
                assert unchanged.finished_at is None
            else:
                assert not unchanged.cancel_requested


@pytest.mark.integration
@pytest.mark.parametrize(
    "kind,resource_kind,model",
    [
        ("workflow", "workflow", Workflow),
        ("landing", "table", TableAsset),
        ("dataset", "collection", DatasetCollection),
    ],
)
def test_recycled_resource_cannot_reappear_through_job_history(
    resource_api, kind, resource_kind, model
):
    client, auth, sid, ids, users, sessions = resource_api
    with sessions() as session:
        if kind == "workflow":
            job = WorkflowRun(workflow_id=ids["workflow"], actor_id=users[0], status="failed")
        elif kind == "landing":
            job = LandingJob(dataset_id=ids["table"], actor_id=users[0], status="failed")
        else:
            job = CollectionJob(
                collection_id=ids["collection"],
                kind="refresh",
                definition_revision=1,
                trigger="manual",
                actor_id=users[0],
                status="failed",
            )
        session.add(job)
        session.flush()
        job_id = job.id
    path = f"/api/v1/jobs?bucket=done&kind={kind}"
    before = client.get(path, headers=auth()).json()
    assert job_id in {item["id"] for item in before["items"]}
    with sessions() as session:
        row = session.get(model, ids[resource_kind])
        row.deleted_at = datetime.now(timezone.utc)
    after = client.get(path, headers=auth()).json()
    assert job_id not in {item["id"] for item in after["items"]}
    assert after["done_count"] == before["done_count"] - 1
    hidden = client.post(f"/api/v1/jobs/{kind}/{job_id}/cancel", headers=auth())
    assert hidden.status_code == 404, hidden.text


@pytest.mark.integration
def test_version_sample_requires_preview_access(resource_api, monkeypatch, tmp_path):
    import pyarrow as pa
    import pyarrow.parquet as pq

    client, auth, sid, ids, users, sessions = resource_api
    pq.write_table(pa.table({"id": ["private sample"]}), tmp_path / "data.parquet")
    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    get_settings.cache_clear()
    with sessions() as session:
        session.add(
            DataVersion(source_id=ids["table"], version_id="v1", path=str(tmp_path), status="ready")
        )
    access_url = f"/api/v1/spaces/{sid}/resources/table/{ids['table']}/access"
    changed = client.put(
        access_url,
        headers=auth(),
        json={
            "inherit": False,
            "grants": [{"subject_type": "user", "subject_id": users[0], "actions": ["view"]}],
            "expected_revision": 0,
        },
    )
    assert changed.status_code == 200
    path = f"/api/v1/platform/storage/{ids['table']}/versions/v1/tables/data"
    denied = client.get(path, headers=auth())
    assert denied.status_code == 403, denied.text
    changed = client.put(
        access_url,
        headers=auth(),
        json={
            "inherit": False,
            "grants": [
                {"subject_type": "user", "subject_id": users[0], "actions": ["view", "preview"]}
            ],
            "expected_revision": changed.json()["revision"],
        },
    )
    assert changed.status_code == 200
    allowed = client.get(path, headers=auth())
    assert allowed.status_code == 200, allowed.text
    assert allowed.json()["sample"] == [{"id": "private sample"}]
