# ruff: noqa: F811

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlalchemy.orm import sessionmaker

from contracts.errors import ForbiddenError
from db.models import (
    CollectionJob,
    CollectionSnapshot,
    CollectionUpload,
    DatasetCollection,
)
from db.space_models import Space, SpaceMember
from modules.governance.collection_execution import bind_runtime
from tests.test_settings_resource_enforcement import resource_api as base_resource_api  # noqa: F401

pytestmark = pytest.mark.integration


@pytest.fixture
def resource_api(base_resource_api):
    client, auth, sid, ids, users, sessions = base_resource_api
    with sessions() as session:
        factory = sessionmaker(session.get_bind(), expire_on_commit=False)
    yield client, auth, sid, ids, users, factory
    with factory.begin() as session:
        session.execute(
            delete(CollectionSnapshot).where(CollectionSnapshot.collection_id == ids["collection"])
        )


def _role(client, auth, sid, user, actions):
    role = client.post(
        f"/api/v1/spaces/{sid}/roles",
        headers=auth(),
        json={"name": "Collection reader", "actions": actions},
    )
    assert role.status_code == 201, role.text
    assigned = client.put(
        f"/api/v1/spaces/{sid}/members/{user}",
        headers=auth(),
        json={"actions": [], "role_ids": [role.json()["id"]]},
    )
    assert assigned.status_code == 200, assigned.text


def _hide(client, auth, sid, kind, resource):
    response = client.put(
        f"/api/v1/spaces/{sid}/resources/{kind}/{resource}/access",
        headers=auth(),
        json={"inherit": False, "grants": [], "expected_revision": 0},
    )
    assert response.status_code == 200, response.text


def _publish(sessions, cid, actor):

    from modules.data_platform import collection_jobs
    from modules.governance.collection_execution import record_identity
    from modules.governance.tokens import Principal

    admin = Principal(actor_type="user", actor_id=actor, role="admin", tenant_id="default")
    with sessions() as session:
        job = collection_jobs.enqueue(session, collection_id=cid, kind="publish", actor_id=actor)
        record_identity(session, admin, job)
        job_id = job.id
        session.commit()
    return job_id


def test_collection_build_metadata_uses_current_resource_view(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    cid = ids["collection"]
    _role(client, auth, sid, users[1], ["datasets.view"])
    for path in ("snapshots", "active-job"):
        response = client.get(
            f"/api/v1/dataset-collections/{cid}/{path}", headers=auth(reader=True, admin=False)
        )
        assert response.status_code == 200, response.text
    _hide(client, auth, sid, "collection", cid)
    statuses = client.get("/api/v1/dataset-collections/status", headers=auth())
    assert statuses.status_code == 200, statuses.text
    assert cid not in [record["collection_id"] for record in statuses.json()]
    for path in ("snapshots", "active-job"):
        denied = client.get(f"/api/v1/dataset-collections/{cid}/{path}", headers=auth())
        assert denied.status_code in (403, 404), denied.text


def test_collection_cancel_own_view_and_other_requires_run(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    _role(client, auth, sid, users[1], ["datasets.view"])
    restricted = client.put(
        f"/api/v1/spaces/{sid}/resources/collection/{ids['collection']}/access",
        headers=auth(),
        json={
            "inherit": False,
            "expected_revision": 0,
            "grants": [
                {
                    "subject_type": "user",
                    "subject_id": users[0],
                    "actions": ["view", "run", "publish", "schedule"],
                },
                {"subject_type": "user", "subject_id": users[1], "actions": ["view"]},
            ],
        },
    )
    assert restricted.status_code == 200, restricted.text
    with sessions() as session:
        mine = CollectionJob(
            id=str(uuid4()), collection_id=ids["collection"], kind="refresh", actor_id=users[1]
        )
        other = CollectionJob(
            id=str(uuid4()), collection_id=ids["collection"], kind="refresh", actor_id=users[0]
        )
        session.add_all([mine, other])
        session.commit()
    cancelled = client.post(
        f"/api/v1/dataset-collections/jobs/{mine.id}/cancel",
        headers=auth(reader=True, admin=False),
    )
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    denied = client.post(
        f"/api/v1/dataset-collections/jobs/{other.id}/cancel", headers=auth(reader=True)
    )
    assert denied.status_code == 403, denied.text
    denied = client.post(
        f"/api/v1/dataset-collections/{ids['collection']}/refresh",
        headers=auth(reader=True),
        json={},
    )
    assert denied.status_code == 403, denied.text


def test_collection_runtime_rechecks_revoked_resource(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    job_id = _publish(sessions, ids["collection"], users[0])
    with sessions() as session:
        job = session.get(CollectionJob, job_id)
        bind_runtime(session, job)
        session.rollback()
    _hide(client, auth, sid, "collection", ids["collection"])
    with sessions() as session, pytest.raises(ForbiddenError):
        bind_runtime(session, session.get(CollectionJob, job_id))


def test_collection_runtime_refuses_unproven_actor_before_snapshot(resource_api, tmp_path):
    from modules.data_platform.collection_builds import run_build

    client, auth, sid, ids, users, sessions = resource_api
    with sessions() as session:
        row = session.get(DatasetCollection, ids["collection"])
        job = CollectionJob(
            id=str(uuid4()),
            collection_id=row.id,
            kind="publish",
            status="running",
            actor_id=users[0],
            definition={**row.draft, "space_id": sid},
            definition_revision=1,
        )
        session.add(job)
        session.commit()
    run_build(
        job.id, sessions, data_root=tmp_path, reachable_space_ids={sid}, bind_execution=bind_runtime
    )
    with sessions() as session:
        failed = session.get(CollectionJob, job.id)
        assert failed.status == "failed"
        assert "受信身份" in failed.error
        assert failed.snapshot_id is None


def test_collection_runtime_rechecks_original_source_each_entry(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    with sessions() as session:
        collection = session.get(DatasetCollection, ids["collection"])
        collection.draft = {
            **collection.draft,
            "tables": [
                {
                    "id": "input",
                    "name": "Input",
                    "source": {"kind": "table_asset", "table_asset_id": ids["table"]},
                    "columns": [{"column": "id", "type": "string", "nullable": False}],
                    "grain": ["id"],
                }
            ],
        }
        session.commit()
    job_id = _publish(sessions, ids["collection"], users[0])
    with sessions() as session:
        bind_runtime(session, session.get(CollectionJob, job_id))
        recheck = session.info["authorize_collection_run"]
        session.rollback()
        _hide(client, auth, sid, "table", ids["table"])
        with pytest.raises(ForbiddenError):
            recheck(session)


@pytest.mark.parametrize("operation", ["status", "cancel", "active-job", "directory-status"])
def test_collection_job_wrong_tenant_is_hidden_even_when_target_is_visible(resource_api, operation):
    client, auth, sid, ids, users, sessions = resource_api
    job_id = str(uuid4())
    with sessions() as session:
        session.add(
            CollectionJob(
                id=job_id,
                tenant_id="other_tenant",
                collection_id=ids["collection"],
                kind="refresh",
                status="queued",
                actor_id=users[0],
                error="other-tenant-private-error",
            )
        )
        session.commit()
    if operation in {"active-job", "directory-status"}:
        path = f"/{ids['collection']}/active-job" if operation == "active-job" else "/status"
        response = client.get(f"/api/v1/dataset-collections{path}", headers=auth())
        assert response.status_code == 200, response.text
        if operation == "active-job":
            assert response.json() is None
        else:
            status = next(
                item for item in response.json() if item["collection_id"] == ids["collection"]
            )
            assert status["active"] is None
        assert job_id not in response.text
        assert "other-tenant-private-error" not in response.text
        return
    suffix = "/cancel" if operation == "cancel" else ""
    method = client.post if operation == "cancel" else client.get
    hidden = method(f"/api/v1/dataset-collections/jobs/{job_id}{suffix}", headers=auth())
    missing = method(f"/api/v1/dataset-collections/jobs/{uuid4()}{suffix}", headers=auth())
    assert hidden.status_code == missing.status_code == 404
    hidden_error = {k: v for k, v in hidden.json()["error"].items() if k != "request_id"}
    missing_error = {k: v for k, v in missing.json()["error"].items() if k != "request_id"}
    assert hidden_error == missing_error
    assert "other-tenant-private-error" not in hidden.text
    with sessions() as session:
        assert session.get(CollectionJob, job_id).status == "queued"


def test_collection_metadata_does_not_select_wrong_tenant_latest_job_or_snapshot(resource_api):
    client, auth, sid, ids, users, sessions = resource_api
    cid = ids["collection"]
    job_id, wrong_job_id = str(uuid4()), str(uuid4())
    owned_ready_id, owned_failed_id, foreign_ready_id, foreign_failed_id = [
        str(uuid4()) for _ in range(4)
    ]
    with sessions() as session:
        session.add_all(
            [
                CollectionJob(
                    id=job_id,
                    tenant_id="default",
                    collection_id=cid,
                    kind="refresh",
                    status="queued",
                    actor_id=users[0],
                    snapshot_id=foreign_ready_id,
                    created_at=datetime.now(timezone.utc) - timedelta(days=1),
                ),
                CollectionJob(
                    id=wrong_job_id,
                    tenant_id="other_tenant",
                    collection_id=cid,
                    kind="refresh",
                    status="queued",
                    actor_id="foreign-person",
                    error="foreign-error-secret",
                    progress={"current_table": "foreign-progress-secret", "total": 998, "done": 99},
                ),
                CollectionSnapshot(
                    id=owned_ready_id,
                    tenant_id="default",
                    collection_id=cid,
                    number=1,
                    definition_revision=1,
                    trigger="manual",
                    status="ready",
                ),
                CollectionSnapshot(
                    id=owned_failed_id,
                    tenant_id="default",
                    collection_id=cid,
                    number=2,
                    definition_revision=1,
                    trigger="manual",
                    status="failed",
                    job_id=wrong_job_id,
                ),
                CollectionSnapshot(
                    id=foreign_ready_id,
                    tenant_id="other_tenant",
                    collection_id=cid,
                    number=999,
                    definition_revision=1,
                    trigger="manual",
                    status="ready",
                    created_by="foreign-person",
                ),
                CollectionSnapshot(
                    id=foreign_failed_id,
                    tenant_id="other_tenant",
                    collection_id=cid,
                    number=1000,
                    definition_revision=1,
                    trigger="manual",
                    status="failed",
                    job_id=wrong_job_id,
                    failed_tables={"private": "foreign-snapshot-secret"},
                ),
            ]
        )
        session.commit()
    active = client.get(f"/api/v1/dataset-collections/{cid}/active-job", headers=auth())
    assert active.status_code == 200, active.text
    assert active.json()["job_id"] == job_id
    assert active.json()["snapshot_number"] is None
    snapshots = client.get(f"/api/v1/dataset-collections/{cid}/snapshots", headers=auth())
    assert snapshots.status_code == 200, snapshots.text
    assert [item["id"] for item in snapshots.json()] == [owned_failed_id, owned_ready_id]
    assert snapshots.json()[0]["error"] is None
    assert snapshots.json()[1]["current"] is True
    directory = client.get("/api/v1/dataset-collections/status", headers=auth())
    assert directory.status_code == 200, directory.text
    status = next(item for item in directory.json() if item["collection_id"] == cid)
    assert status["current"]["id"] == owned_ready_id
    assert status["last_failure"]["id"] == owned_failed_id
    assert status["last_failure"]["error"] is None
    assert status["active"]["job_id"] == job_id
    for response in (active, snapshots, directory):
        assert "foreign-error-secret" not in response.text
        assert "foreign-progress-secret" not in response.text
        assert "foreign-snapshot-secret" not in response.text
        assert foreign_ready_id not in response.text
        assert foreign_failed_id not in response.text


def test_collection_rejects_upload_shared_from_another_space(resource_api):

    client, auth, sid, ids, users, sessions = resource_api
    source_sid, upload_id = str(uuid4()), str(uuid4())
    try:
        with sessions() as session:
            session.add(
                Space(
                    id=source_sid,
                    tenant_id="default",
                    name="Shared upload source",
                    owner_id=users[1],
                    kind="team",
                )
            )
            session.flush()
            session.add(SpaceMember(space_id=source_sid, user_id=users[0], actions=[]))
            session.add(
                CollectionUpload(
                    id=upload_id,
                    tenant_id="default",
                    space_id=source_sid,
                    created_by=users[1],
                    file=b"id\nprivate\n",
                    file_name="private.csv",
                )
            )
            collection = session.get(DatasetCollection, ids["collection"])
            collection.draft = {
                **collection.draft,
                "space_id": sid,
                "tables": [
                    {
                        "id": "uploaded",
                        "name": "Shared upload",
                        "source": {"kind": "upload", "upload_id": upload_id},
                        "storage_mode": "materialized",
                    }
                ],
            }
            session.commit()
        from apps.api.routers.collection_guards import authorize_collection_sources
        from contracts.dataset_collection import DatasetCollectionDraft
        from contracts.errors import InvalidRequestError
        from modules.governance.tokens import Principal

        admin = Principal(actor_type="user", actor_id=users[0], role="admin", tenant_id="default")
        with sessions() as session:
            draft = DatasetCollectionDraft.model_validate(
                session.get(DatasetCollection, ids["collection"]).draft
            )
            with pytest.raises(InvalidRequestError, match="另一个空间"):
                authorize_collection_sources(session, admin, draft, raw=True)
    finally:
        with sessions() as session:
            session.execute(delete(CollectionUpload).where(CollectionUpload.id == upload_id))
            session.execute(delete(Space).where(Space.id == source_sid))
            session.commit()
