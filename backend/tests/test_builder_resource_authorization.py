from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.dataset import DatasetSpec
from contracts.dataset_collection import DatasetCollectionDraft
from contracts.errors import AppError, ForbiddenError, InvalidRequestError
from core.settings import get_settings
from db.authorization_models import ResourceGrant, ResourcePolicy, SpaceMemberRole, SpaceRole
from db.models import (
    CollectionOutput,
    CollectionRevision,
    DataConnection,
    DatasetCollection,
    DataVersion,
    LandingJob,
    SemanticModel,
)
from db.space_models import Space, SpaceMember
from modules.data_platform import repository
from modules.data_platform.collection_revisions import resolve_entry
from modules.governance.collection_execution import authorize_sources
from modules.governance.tokens import Principal, issue_token

pytestmark = pytest.mark.integration


@pytest.fixture
def builders(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    tag = uuid4().hex[:10]
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection, expire_on_commit=False) as session:
            owner, editor = f"builder_owner_{tag}", f"builder_editor_{tag}"
            sid, rid = str(uuid4()), str(uuid4())
            session.add(
                Space(id=sid, tenant_id="default", name="建设权限回归", kind="team", owner_id=owner)
            )
            session.flush()
            session.add(SpaceMember(space_id=sid, user_id=editor, actions=[]))
            role = SpaceRole(
                space_id=sid,
                id=rid,
                name="空间建设者",
                actions=[
                    "models.create",
                    "models.edit",
                    "tables.create",
                    "tables.edit",
                    "datasets.create",
                    "datasets.edit",
                    "datasets.publish",
                ],
                revision=1,
            )
            session.add(role)
            session.flush()
            session.add(SpaceMemberRole(space_id=sid, user_id=editor, role_id=rid))
            session.flush()
            app = create_app()
            app.dependency_overrides[get_session] = lambda: session

            def auth(actor=editor, admin=False):
                return {
                    "Authorization": "Bearer "
                    + issue_token(
                        actor_type="user",
                        actor_id=actor,
                        role="admin" if admin else "viewer",
                        tenant_id="default",
                    )
                }

            with TestClient(app) as client:
                yield client, auth, session, role, sid, tag
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def seed_model(session, mid, sid, **draft):

    session.add(
        SemanticModel(
            id=mid,
            tenant_id="default",
            space_id=sid,
            draft={"id": mid, "name": "可授权模型", "space_id": sid, **draft},
            revision=1,
        )
    )
    session.flush()


def seed_collection(session, cid, sid, tables=None):
    session.add(
        DatasetCollection(
            id=cid,
            tenant_id="default",
            space_id=sid,
            draft={"id": cid, "name": "可授权数据集", "space_id": sid, "tables": tables or []},
            draft_revision=1,
        )
    )
    session.flush()


def table_body(tid, sid):
    return {
        "id": tid,
        "name": "可授权物理表",
        "table": tid,
        "space_id": sid,
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }


def seed_table(session, tid, sid, **changes):

    repository.save_dataset(
        session, DatasetSpec.model_validate({**table_body(tid, sid), **changes})
    )


def collection_body(cid, sid, tid):
    return {
        "id": cid,
        "name": "来源引用授权",
        "space_id": sid,
        "tables": [
            {
                "id": "source_table",
                "name": "来源表",
                "source": {"kind": "table_asset", "table_asset_id": tid},
            }
        ],
    }


@pytest.mark.parametrize(
    "path",
    [
        "/datasets",
        "/dataset-assets",
        "/data-factory/metadata",
        "/semantic-models",
        "/dataset-collections",
        "/dataset-collections/binding-candidates",
    ],
)
def test_external_clients_cannot_discover_builder_definitions(builders, path):
    client, auth, session, role, sid, tag = builders

    headers = {
        "Authorization": "Bearer "
        + issue_token(
            actor_type="client",
            actor_id=f"builder_editor_{tag}",
            role="viewer",
            tenant_id="default",
        )
    }
    response = client.get(f"/api/v1{path}", headers=headers)
    assert response.status_code == 403, response.text
    assert response.json()["error"]["code"] == "FORBIDDEN"


def test_table_and_collection_metadata_are_delegatable_but_execution_is_not(builders):
    client, auth, session, role, sid, tag = builders
    tid, cid = f"builder_table_{tag}", f"builder_collection_{tag}"
    seed_table(session, tid, sid)
    assert client.get(f"/api/v1/dataset-assets/{tid}", headers=auth()).status_code == 200
    seed_collection(session, cid, sid)
    assert client.get(f"/api/v1/dataset-collections/{cid}", headers=auth()).status_code == 200
    for suffix in ("snapshots", "active-job"):
        response = client.get(f"/api/v1/dataset-collections/{cid}/{suffix}", headers=auth())
        assert response.status_code == 200, response.text

    response = client.post(f"/api/v1/dataset-collections/{cid}/refresh", headers=auth(), json={})
    assert response.status_code == 403, response.text


@pytest.mark.parametrize("status_route", ["ingest/jobs", "uploads"])
def test_ingest_job_errors_follow_table_reachability_and_current_acl(
    builders, monkeypatch, status_route
):
    client, auth, session, role, sid, tag = builders
    tid = f"ingest_table_{tag}"
    seed_table(session, tid, sid)
    job = LandingJob(
        dataset_id=tid,
        source="push",
        mode="full",
        status="failed",
        actor_id=f"builder_owner_{tag}",
        request={"rows": []},
        error=f"private upstream error {tag}",
    )
    session.add(job)
    session.flush()
    path = f"/api/v1/{status_route}/{job.id}"
    assert client.get(path, headers=auth(admin=True)).json()["error"] == job.error

    member = client.get(path, headers=auth())
    assert member.status_code == (404 if status_route == "uploads" else 403), member.text
    assert job.error not in member.text

    response = client.get(path, headers=auth(actor=f"ingest_outsider_{tag}", admin=True))
    assert response.status_code == 200, response.text

    session.add(ResourcePolicy(space_id=sid, kind="table", resource_id=tid, inherit=False))
    session.flush()
    response = client.get(path, headers=auth(admin=True))

    assert response.status_code == 404, response.text
    assert job.error not in response.text
    missing = client.get(f"/api/v1/{status_route}/{uuid4()}", headers=auth(admin=True))
    assert missing.status_code == 404, missing.text
    assert (response.json()["error"]["code"], response.json()["error"]["message"]) == (
        missing.json()["error"]["code"],
        missing.json()["error"]["message"],
    )
    grant = ResourceGrant(
        space_id=sid,
        kind="table",
        resource_id=tid,
        subject_type="user",
        subject_id=f"builder_editor_{tag}",
        actions=["view"],
    )
    session.add(grant)
    session.flush()
    assert client.get(path, headers=auth(admin=True)).json()["error"] == job.error

    from modules.data_platform import landing

    monkeypatch.setattr(landing, "enqueue", lambda *_args, **_kwargs: job)
    response = client.post(f"/api/v1/ingest/{tid}", headers=auth(admin=True), json={"rows": []})
    assert response.status_code == 403, response.text
    grant.actions = ["view", "edit"]
    session.flush()
    response = client.post(f"/api/v1/ingest/{tid}", headers=auth(admin=True), json={"rows": []})
    assert response.status_code == 202, response.text
    assert (
        client.post(f"/api/v1/ingest/{tid}", headers=auth(), json={"rows": []}).status_code == 403
    )
    session.delete(grant)
    session.flush()
    revoked = client.get(path, headers=auth(admin=True))
    assert revoked.status_code == 404, revoked.text
    assert job.error not in revoked.text


def test_upload_replacement_and_diff_use_current_table_permissions(builders, monkeypatch):
    import json

    from apps.api.routers import uploads

    client, auth, session, role, sid, tag = builders
    tid = f"upload_table_{tag}"
    seed_table(session, tid, sid)
    job = LandingJob(dataset_id=tid, source="upload", mode="full", request={"rows": []})
    session.add(job)
    session.add(ResourcePolicy(space_id=sid, kind="table", resource_id=tid, inherit=False))
    session.flush()
    payload = {
        "dataset_id": tid,
        "name": "上传表",
        "table": tid,
        "sheet": "CSV",
        "columns": table_body(tid, sid)["columns"],
        "primary_key": ["id"],
        "existing": True,
    }

    def post(path, **changes):
        return client.post(
            f"/api/v1/uploads{path}",
            headers=auth(admin=True),
            files={"file": ("data.csv", b"id\nfirst\n", "text/csv")},
            data={"payload": json.dumps({**payload, **changes})},
        )

    monkeypatch.setattr(uploads.landing, "enqueue", lambda *_args, **_kwargs: job)

    assert post("").status_code == 403
    grant = ResourceGrant(
        space_id=sid,
        kind="table",
        resource_id=tid,
        subject_type="user",
        subject_id=f"builder_editor_{tag}",
        actions=["edit"],
    )
    session.add(grant)
    session.flush()
    assert post("").status_code == 202

    assert post("/diff").status_code == 403
    grant.actions = ["edit", "preview"]
    session.flush()
    monkeypatch.setattr(uploads.sync, "current_table_path", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(
        uploads.diff_module, "diff_against_version", lambda **_kwargs: uploads.UploadDiff()
    )
    response = post("/diff")
    assert response.status_code == 200, response.text
    assert response.json()["changed_rows"] == []


@pytest.mark.parametrize("kind", ["model", "table", "collection"])
def test_disabling_inheritance_removes_resource_from_lists_and_direct_routes(builders, kind):
    client, auth, session, role, sid, tag = builders
    rid = f"builder_{kind}_{tag}"
    if kind == "model":
        path = f"/api/v1/semantic-models/{rid}"
        seed_model(session, rid, sid)
        response = client.get(path, headers=auth())
        listing, id_path = "/api/v1/semantic-models", ("draft", "id")
    elif kind == "table":
        path = f"/api/v1/datasets/{rid}"
        seed_table(session, rid, sid)
        response = client.get(path, headers=auth())
        listing, id_path = "/api/v1/datasets", ("id",)
    else:
        path = f"/api/v1/dataset-collections/{rid}"
        seed_collection(session, rid, sid)
        response = client.get(path, headers=auth())
        listing, id_path = "/api/v1/dataset-collections", ("draft", "id")
    assert response.status_code == 200, response.text
    session.add(ResourcePolicy(space_id=sid, kind=kind, resource_id=rid, inherit=False, revision=1))
    session.flush()
    response = client.get(path, headers=auth())
    assert response.status_code in {403, 404}, response.text
    rows = client.get(listing, headers=auth())
    assert rows.status_code == 200, rows.text

    def identity(row):
        for key in id_path:
            row = row[key]
        return row

    assert rid not in {identity(row) for row in rows.json()}
    metadata = client.get("/api/v1/data-factory/metadata", headers=auth())
    assert metadata.status_code == 200, metadata.text
    assert rid not in {row["id"] for row in metadata.json()}


def test_collection_sources_and_asset_references_follow_current_acl(builders):
    client, auth, session, role, sid, tag = builders
    tid, cid = f"source_table_{tag}", f"source_collection_{tag}"
    seed_table(session, tid, sid)
    seed_collection(session, cid, sid, collection_body(cid, sid, tid)["tables"])
    version = f"v{tag}"
    session.add(
        DataVersion(
            source_id=tid, version_id=version, path="/unused", status="ready", is_current=True
        )
    )
    session.add(
        CollectionOutput(
            job_id=str(uuid4()),
            collection_id=cid,
            revision=1,
            table_id="source_table",
            asset_id=tid,
            version_id=version,
            definition=collection_body(cid, sid, tid)["tables"][0],
        )
    )
    session.flush()
    storage = client.get(f"/api/v1/dataset-assets/{tid}/storage", headers=auth())
    assert storage.status_code == 200, storage.text
    assert any(source["resource_id"] == cid for source in storage.json()["sources"])
    references = client.get(f"/api/v1/dataset-assets/{tid}/collection-references", headers=auth())
    assert any(row["collection_id"] == cid for row in references.json())
    session.add(ResourcePolicy(space_id=sid, kind="collection", resource_id=cid, inherit=False))
    session.flush()
    references = client.get(f"/api/v1/dataset-assets/{tid}/collection-references", headers=auth())
    assert references.status_code == 200, references.text
    assert not any(row["collection_id"] == cid for row in references.json())
    metadata = client.get("/api/v1/data-factory/metadata", headers=auth()).json()
    source = next(row for row in metadata if row["id"] == tid)
    assert not any(reference["id"] == cid for reference in source["references"])
    storage = client.get(f"/api/v1/dataset-assets/{tid}/storage", headers=auth())
    assert storage.status_code == 200, storage.text
    assert not any(source["resource_id"] == cid for source in storage.json()["sources"])
    assert not any(update["resource_id"] == cid for update in storage.json()["updates"])

    session.add(ResourcePolicy(space_id=sid, kind="table", resource_id=tid, inherit=False))
    session.flush()
    editor = Principal(
        actor_type="user", actor_id=f"builder_editor_{tag}", role="viewer", tenant_id="default"
    )
    with pytest.raises(ForbiddenError):
        authorize_sources(
            session,
            editor,
            DatasetCollectionDraft.model_validate(collection_body(f"{cid}_new", sid, tid)),
        )


def test_model_source_use_does_not_grant_metadata_view(builders):
    client, auth, session, role, sid, tag = builders
    tid = f"use_table_{tag}"
    seed_table(session, tid, sid)
    session.add(ResourcePolicy(space_id=sid, kind="table", resource_id=tid, inherit=False))
    session.flush()
    bindings = {"source": {"dataset_id": tid}}

    def unavailable():
        response = client.post(
            "/api/v1/semantic-models/check",
            headers=auth(),
            json={"native": {"cubes": [], "views": []}, "bindings": bindings},
        )
        assert response.status_code == 200, response.text

        return any(
            issue["code"] == "binding_unavailable" and "不存在或不可访问" in issue["message"]
            for issue in response.json()["issues"]
        )

    assert unavailable()

    grant = ResourceGrant(
        space_id=sid,
        kind="table",
        resource_id=tid,
        subject_type="user",
        subject_id=f"builder_editor_{tag}",
        actions=["use"],
    )
    session.add(grant)
    session.flush()
    assert not unavailable()
    assert client.get(f"/api/v1/datasets/{tid}", headers=auth()).status_code == 403
    session.delete(grant)
    session.flush()
    assert unavailable()


def test_sources_must_live_in_the_consumers_space(builders):

    client, auth, session, role, sid, tag = builders
    oid = str(uuid4())
    session.add(
        Space(
            id=oid,
            tenant_id="default",
            name="另一个空间",
            kind="team",
            owner_id=f"builder_editor_{tag}",
        )
    )
    session.flush()
    tid, cid = f"foreign_table_{tag}", f"foreign_collection_{tag}"
    seed_table(session, tid, oid)
    editor = Principal(
        actor_type="user", actor_id=f"builder_editor_{tag}", role="viewer", tenant_id="default"
    )

    def draft(space):
        return DatasetCollectionDraft.model_validate(collection_body(cid, space, tid))

    with pytest.raises(InvalidRequestError, match="另一个空间"):
        authorize_sources(session, editor, draft(sid))
    authorize_sources(session, editor, draft(oid))
    seed_collection(session, cid, oid, collection_body(cid, oid, tid)["tables"])

    session.add(
        CollectionRevision(collection_id=cid, revision=1, definition=collection_body(cid, oid, tid))
    )
    session.add(
        DataVersion(
            source_id=tid, version_id=f"v{tag}", path="/unused", status="ready", is_current=True
        )
    )
    session.flush()
    candidates = "/api/v1/dataset-collections/binding-candidates"
    here = client.get(candidates, headers=auth(), params={"space_id": sid})
    assert here.status_code == 200, here.text
    assert not any(row["collection_id"] == cid for row in here.json())
    there = client.get(candidates, headers=auth(), params={"space_id": oid})
    assert any(row["collection_id"] == cid for row in there.json())

    binding = {"collection_id": cid, "definition_revision": 1, "table_id": "source_table"}
    check = client.post(
        "/api/v1/semantic-models/check",
        headers=auth(),
        json={"space_id": sid, "native": {"cubes": [], "views": []}, "bindings": {"t": binding}},
    )
    assert check.status_code == 200, check.text
    assert any("另一个空间" in issue["message"] for issue in check.json()["issues"])

    legacy = f"legacy_collection_{tag}"
    seed_collection(session, legacy, sid)
    session.add(
        CollectionRevision(
            collection_id=legacy, revision=1, definition=collection_body(legacy, sid, tid)
        )
    )
    session.flush()
    with pytest.raises(Exception, match="不存在或不可访问"):
        resolve_entry(session, legacy, 1, "source_table", reachable={sid, oid})


def test_binding_candidates_do_not_scale_with_revision_history(builders):

    from sqlalchemy import event

    from db.models import CubeSnapshotPublication

    client, auth, session, role, sid, tag = builders
    tid, cid = f"history_table_{tag}", f"history_collection_{tag}"
    seed_table(session, tid, sid)
    seed_collection(session, cid, sid, collection_body(cid, sid, tid)["tables"])
    session.add(
        DataVersion(
            source_id=tid, version_id=f"v{tag}", path="/unused", status="ready", is_current=True
        )
    )
    session.add(CubeSnapshotPublication(source_id=tid, version_id=f"v{tag}"))
    session.flush()

    def measure(revisions: int) -> tuple[int, list[dict]]:
        for n in range(1, revisions + 1):
            if session.get(CollectionRevision, (cid, n)) is None:
                session.add(
                    CollectionRevision(
                        collection_id=cid, revision=n, definition=collection_body(cid, sid, tid)
                    )
                )
        session.flush()
        statements: list[str] = []

        def capture(conn, cursor, statement, *args):
            statements.append(statement)

        event.listen(session.connection(), "before_cursor_execute", capture)
        try:
            response = client.get(
                "/api/v1/dataset-collections/binding-candidates",
                headers=auth(),
                params={"space_id": sid},
            )
        finally:
            event.remove(session.connection(), "before_cursor_execute", capture)
        assert response.status_code == 200, response.text
        return len(statements), [r for r in response.json() if r["collection_id"] == cid]

    few, rows_few = measure(2)
    many, rows_many = measure(30)
    print(f"binding-candidates statements: 2 revisions={few}, 30 revisions={many}")
    assert many <= few, (few, many)
    [latest] = rows_many
    assert latest["definition_revision"] == 30 and latest["available"], latest
    assert latest["table_asset_id"] == tid and latest["version"] == f"v{tag}"


def test_binding_candidates_unavailable_tables_do_not_scale_with_revisions(builders):

    from sqlalchemy import event

    from db.models import CubeSnapshotPublication

    client, auth, session, _role, sid, tag = builders
    ready, waiting = f"cand_ready_{tag}", f"cand_waiting_{tag}"
    for tid in (ready, waiting):
        seed_table(session, tid, sid)
        session.add(
            DataVersion(
                source_id=tid,
                version_id=f"v_{tid}",
                path="/unused",
                status="ready",
                is_current=True,
            )
        )
    session.add(CubeSnapshotPublication(source_id=ready, version_id=f"v_{ready}"))
    cid = f"cand_collection_{tag}"

    def body(n: int) -> dict:
        def table(key: str, name: str, source: str) -> dict:
            return {
                "id": key,
                "name": f"{name}{n}",
                "source": {"kind": "table_asset", "table_asset_id": source},
            }

        return {
            "id": cid,
            "name": f"候选{n}",
            "space_id": sid,
            "tables": [
                table("moved", "改过来源", ready if n == 1 else waiting),
                table("stuck", "一直等", waiting),
            ],
        }

    seed_collection(session, cid, sid, body(1)["tables"])

    def measure(revisions: int) -> tuple[int, list[dict]]:
        for n in range(1, revisions + 1):
            if session.get(CollectionRevision, (cid, n)) is None:
                session.add(CollectionRevision(collection_id=cid, revision=n, definition=body(n)))
        session.flush()
        statements: list[str] = []

        def capture(conn, cursor, statement, *args):
            statements.append(statement)

        event.listen(session.connection(), "before_cursor_execute", capture)
        try:
            response = client.get(
                "/api/v1/dataset-collections/binding-candidates",
                headers=auth(),
                params={"space_id": sid},
            )
        finally:
            event.remove(session.connection(), "before_cursor_execute", capture)
        assert response.status_code == 200, response.text
        return len(statements), [r for r in response.json() if r["collection_id"] == cid]

    few, _rows = measure(2)
    many, rows = measure(30)
    assert many <= few, (few, many)
    by = {(r["table_id"], r["definition_revision"]): r for r in rows}
    assert len(rows) == 60, "两张表都一直有一版用不了，每一版都要列出"
    for n in range(1, 31):
        stuck = by["stuck", n]
        assert stuck["name"] == f"一直等{n}" and not stuck["available"], stuck
        assert stuck["reason"] == "数据已准备，等待查询副本发布", stuck
        assert stuck["table_asset_id"] == waiting and stuck["version"] == f"v_{waiting}"
    assert not by["moved", 30]["available"]
    oldest = by["moved", 1]
    assert oldest["available"] and oldest["table_asset_id"] == ready, oldest
    assert oldest["name"] == "改过来源1"


def test_binding_candidates_source_without_use_permission(builders):

    from db.models import CubeSnapshotPublication

    client, auth, session, _role, sid, tag = builders
    allowed, denied = f"use_ok_{tag}", f"use_denied_{tag}"
    for tid in (allowed, denied):
        seed_table(session, tid, sid)
        session.add(
            DataVersion(
                source_id=tid,
                version_id=f"v_{tid}",
                path="/unused",
                status="ready",
                is_current=True,
            )
        )
        session.add(CubeSnapshotPublication(source_id=tid, version_id=f"v_{tid}"))

    session.add(ResourcePolicy(space_id=sid, kind="table", resource_id=denied, inherit=False))
    cid = f"use_collection_{tag}"

    def body(n: int) -> dict:
        return {
            "id": cid,
            "name": f"权限{n}",
            "space_id": sid,
            "tables": [
                {
                    "id": key,
                    "name": f"{key}{n}",
                    "source": {"kind": "table_asset", "table_asset_id": source},
                }
                for key, source in (("ok", allowed), ("denied", denied))
            ],
        }

    seed_collection(session, cid, sid, body(1)["tables"])
    for n in range(1, 11):
        session.add(CollectionRevision(collection_id=cid, revision=n, definition=body(n)))
    session.flush()
    response = client.get(
        "/api/v1/dataset-collections/binding-candidates",
        headers=auth(),
        params={"space_id": sid},
    )
    assert response.status_code == 200, response.text
    rows = [r for r in response.json() if r["collection_id"] == cid]
    no = [r for r in rows if r["table_id"] == "denied"]
    assert [r["definition_revision"] for r in no] == list(range(10, 0, -1)), "每一版都列出"
    assert not any(r["available"] for r in no)
    assert len({r["reason"] for r in no}) == 1 and no[0]["reason"], no[0]
    assert all(r["table_asset_id"] is None and r["version"] is None for r in no)
    [ok] = [r for r in rows if r["table_id"] == "ok"]
    assert ok["available"] and ok["definition_revision"] == 10, ok
    assert ok["table_asset_id"] == allowed


def test_dataset_connections_must_live_in_the_datasets_space(builders):

    _client, _auth, session, _role, sid, tag = builders
    owner = f"builder_owner_{tag}"
    other = str(uuid4())
    session.add(
        Space(id=other, tenant_id="default", name=f"别的组{tag}", kind="team", owner_id=owner)
    )
    session.flush()
    ids = {space: f"conn_{n}_{tag}" for n, space in enumerate((sid, other, None))}
    for space, cid in ids.items():
        session.add(
            DataConnection(
                id=cid, space_id=space, name=cid, kind="postgresql", dsn="postgresql://u@h/db"
            )
        )
    session.flush()

    def draft(connection, space):
        return DatasetCollectionDraft.model_validate(
            {
                "id": f"connection_space_{tag}",
                "name": "销售",
                "space_id": space,
                "tables": [
                    {
                        "id": "orders",
                        "name": "订单",
                        "source": {
                            "kind": "sql",
                            "sql": "select 1 as id",
                            "query_context": {"connection_id": connection},
                        },
                    }
                ],
            }
        )

    def person(actor, role="viewer"):
        return Principal(actor_type="user", actor_id=actor, role=role, tenant_id="default")

    for principal in (person(owner), person(f"builder_admin_{tag}", "admin")):
        for raw in (False, True):
            for allowed in (ids[sid], ids[None]):
                authorize_sources(session, principal, draft(allowed, sid), raw=raw)
            authorize_sources(session, principal, draft(ids[other], other), raw=raw)
            with pytest.raises(InvalidRequestError, match="不属于本空间") as refused:
                authorize_sources(session, principal, draft(ids[other], sid), raw=raw)

            assert (
                other not in refused.value.message and f"别的组{tag}" not in refused.value.message
            )

    said = []
    for connection in (ids[other], f"gone_{tag}"):
        with pytest.raises(AppError) as hidden:
            authorize_sources(session, person(f"builder_editor_{tag}"), draft(connection, sid))
        said.append(hidden.value.message.replace(connection, "X"))
    assert said[0] == said[1] and "不属于本空间" not in said[0]
