from dataclasses import replace
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from contracts.errors import ConflictError, InvalidRequestError, NotFoundError
from contracts.recycle import DeleteOptions
from core.settings import get_settings
from db.models import DataVersion, TableAsset, Workflow
from db.recycle_models import RecycleEntry, RecycleFilePurge
from db.variable_models import Variable, VariableGroup
from modules.governance import recycle
from modules.governance.tokens import Principal


@pytest.fixture
def unit():
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(
        bind=connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    principal = Principal(actor_type="user", actor_id="test_recycle", role="admin")
    yield factory, principal
    transaction.rollback()
    connection.close()
    engine.dispose()


def test_default_delete_hides_restores_and_reserves_id(unit):
    factory, principal = unit
    identifier = uuid4().hex
    with factory.begin() as s:
        s.add(Workflow(id=identifier, name="workflow", enabled=True))
    with factory.begin() as s:
        recycle.remove(s, principal, "workflow", identifier, DeleteOptions())
    with factory.begin() as s:
        assert s.get(Workflow, identifier) is None
        entry = s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == identifier))
        assert entry.expires_at - entry.deleted_at == timedelta(days=30)
        entry_id = entry.id
        assert entry_id in [r.id for r in recycle.listing(s, principal)]
    with factory.begin() as s:
        with pytest.raises(ConflictError), s.begin_nested():
            s.add(Workflow(id=identifier, name="replace"))
            s.flush()
        recycle.restore(s, principal, entry_id)
    with factory.begin() as s:
        assert s.get(Workflow, identifier).enabled
        assert s.get(RecycleEntry, entry_id) is None


def test_permanent_requires_confirmation_and_expiry_cannot_restore(unit):
    factory, principal = unit

    tenant = "recycle_" + uuid4().hex
    factory.configure(info={"tenant_id": tenant})
    principal = replace(principal, tenant_id=tenant)
    identifier = uuid4().hex
    with factory.begin() as s:
        s.add(Workflow(id=identifier, name="flow"))
        s.flush()
        with pytest.raises(InvalidRequestError):
            recycle.remove(s, principal, "workflow", identifier, DeleteOptions(recycle=False))
        recycle.remove(s, principal, "workflow", identifier, DeleteOptions())
    with factory.begin() as s:
        entry = s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == identifier))
        entry.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        with pytest.raises(ConflictError):
            recycle.restore(s, principal, entry.id)
        assert recycle.purge_expired(s) == 1
    with factory.begin() as s, recycle.including_recycled(s):
        assert s.get(Workflow, identifier) is None


def test_过期清理碰到资源已经不在的记录_去掉记录_不挡后面的(unit):

    factory, principal = unit
    tenant = "recycle_" + uuid4().hex
    factory.configure(info={"tenant_id": tenant})
    principal = replace(principal, tenant_id=tenant)
    alive = uuid4().hex
    expired = datetime.now(timezone.utc) - timedelta(seconds=1)
    with factory.begin() as s:
        s.add(Workflow(id=alive, name="flow"))
        s.flush()
        recycle.remove(s, principal, "workflow", alive, DeleteOptions())
        dangling = RecycleEntry(
            id=uuid4().hex[:32],
            tenant_id=tenant,
            kind="workflow",
            resource_id="gone_" + uuid4().hex,
            name="已经不在了",
            deleted_by="someone",
            deleted_at=expired - timedelta(days=31),
            expires_at=expired - timedelta(days=1),
        )
        s.add(dangling)
        s.flush()
        s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == alive)).expires_at = expired
        assert recycle.purge_expired(s) == 2
    with factory.begin() as s, recycle.including_recycled(s):
        assert s.get(Workflow, alive) is None
        assert s.get(RecycleEntry, dangling.id) is None


def test_personal_variable_owner_and_group_restore(unit):
    factory, principal = unit
    group_id, var_id = uuid4().hex, uuid4().hex
    owner = Principal(actor_type="user", actor_id="owner", role="viewer")
    with factory.begin() as s:
        s.add(
            VariableGroup(
                id=group_id, tenant_id="default", scope="personal", owner_id="owner", name=group_id
            )
        )
        s.flush()
        s.add(Variable(id=var_id, group_id=group_id, name="value"))
    with factory.begin() as s:
        with pytest.raises(NotFoundError):
            recycle.remove(s, principal, "variable_group", group_id, DeleteOptions())
        recycle.remove(s, owner, "variable_group", group_id, DeleteOptions())
    with factory.begin() as s:
        assert s.get(Variable, var_id) is None
        entry = s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == group_id))
        with pytest.raises(NotFoundError):
            recycle.restore(s, principal, entry.id)
        recycle.restore(s, owner, entry.id)
    with factory.begin() as s:
        assert s.get(Variable, var_id) is not None


def test_permanent_table_queues_exact_version_directory(unit, tmp_path):
    factory, principal = unit
    identifier = uuid4().hex
    directory = tmp_path / identifier / "v1"
    directory.mkdir(parents=True)
    (directory / "test.parquet").write_bytes(b"fixture")
    with factory.begin() as s:
        s.add(
            TableAsset(
                id=identifier,
                name="table",
                table_name="data",
                primary_key=["id"],
                columns=[],
                retention={},
            )
        )
        s.flush()
        s.add(
            DataVersion(
                source_id=identifier,
                version_id="v1",
                path=str(directory),
                status="ready",
                is_current=True,
            )
        )
    with factory.begin() as s:
        recycle.remove(
            s, principal, "table", identifier, DeleteOptions(recycle=False, confirmation="确认删除")
        )
        assert directory.exists(), "API must never write/delete Parquet"
        assert s.scalar(select(RecycleFilePurge.id)) is not None
    with factory.begin() as s:
        assert recycle.purge_files(s, tmp_path) == 1
        assert not directory.exists()


def test_recycled_table_preserves_versions_and_restores_them(unit):
    factory, principal = unit
    identifier = uuid4().hex
    with factory.begin() as s:
        s.add(TableAsset(id=identifier, name="t", table_name="t", retention={}))
        s.flush()
        s.add(
            DataVersion(
                source_id=identifier,
                version_id="v1",
                path="/unused/v1",
                status="ready",
                is_current=True,
            )
        )
    with factory.begin() as s:
        recycle.remove(s, principal, "table", identifier, DeleteOptions())
    with factory.begin() as s:
        assert s.scalar(select(DataVersion).where(DataVersion.source_id == identifier)) is None
        entry = s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == identifier))
        recycle.restore(s, principal, entry.id)
    with factory.begin() as s:
        version = s.scalar(select(DataVersion).where(DataVersion.source_id == identifier))
        assert version.status == "ready" and version.is_current


def test_http_default_recycle_and_permanent_confirmation(unit):
    from fastapi.testclient import TestClient

    from apps.api.deps import get_principal, get_session
    from apps.api.main import create_app

    factory, principal = unit
    identifier = uuid4().hex
    with factory.begin() as s:
        s.add(Workflow(id=identifier, name="wf"))
    app = create_app()

    def session_dep():
        with factory.begin() as s:
            yield s

    app.dependency_overrides[get_session] = session_dep
    app.dependency_overrides[get_principal] = lambda: principal
    with TestClient(app) as client:
        assert client.delete(f"/api/v1/flows/{identifier}").status_code == 204
        assert identifier not in [r["id"] for r in client.get("/api/v1/flows").json()]
        entries = client.get("/api/v1/recycle").json()
        entry = next(r for r in entries if r["resource_id"] == identifier)
        path = f"/api/v1/recycle/{entry['id']}"
        assert client.delete(path, params={"recycle": "false"}).status_code == 400
        assert client.post(path + "/restore").status_code == 204
        assert identifier in [r["id"] for r in client.get("/api/v1/flows").json()]

        assert client.delete(f"/api/v1/flows/{identifier}").status_code == 204
        entry = next(
            r for r in client.get("/api/v1/recycle").json() if r["resource_id"] == identifier
        )
        purge = client.delete(f"/api/v1/recycle/{entry['id']}", params={"confirmation": "确认删除"})
        assert purge.status_code == 204, purge.text
        assert identifier not in [r["resource_id"] for r in client.get("/api/v1/recycle").json()]
    with factory.begin() as s, recycle.including_recycled(s):
        assert s.get(Workflow, identifier) is None


def test_trash_is_tenant_scoped_and_cannot_overwrite_from_stale_session(unit):
    factory, principal = unit
    identifier = uuid4().hex
    with factory.begin() as s:
        s.add(Workflow(id=identifier, name="wf"))
    with factory.begin() as s:
        recycle.remove(s, principal, "workflow", identifier, DeleteOptions())
    other = Principal(
        actor_type="user", actor_id=principal.actor_id, role="admin", tenant_id="other"
    )
    with factory.begin() as s:
        entry = s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == identifier))
        assert recycle.listing(s, other) == []
        with pytest.raises(NotFoundError):
            recycle.restore(s, other, entry.id)
        with recycle.including_recycled(s):
            stale = s.get(Workflow, identifier)

        stale.deleted_at = None
        stale.name = "stale editor"
        with pytest.raises(ConflictError):
            s.flush()
        s.rollback()


def test_cube_gc_keeps_recycled_versions_and_their_ids(unit, monkeypatch):
    from types import SimpleNamespace

    from apps.scheduler.main import SchedulerApp
    from db.models import CubeSnapshotPublication
    from modules.data_platform.versioning import _unique_version_id

    factory, principal = unit
    identifier = uuid4().hex
    version = "20260918000000000"
    with factory.begin() as s:
        s.add(TableAsset(id=identifier, name="cube test", table_name="t", retention={}))
        s.flush()
        s.add(
            DataVersion(
                source_id=identifier,
                version_id=version,
                path="/unused/v1",
                status="ready",
                is_current=True,
            )
        )
        s.add(CubeSnapshotPublication(source_id=identifier, version_id=version))
    with factory.begin() as s:
        recycle.remove(s, principal, "table", identifier, DeleteOptions())
    dropped = []
    monkeypatch.setattr(
        "apps.scheduler.main.create_engine", lambda *a, **kw: SimpleNamespace(dispose=lambda: None)
    )
    monkeypatch.setattr(
        "modules.data_platform.cube_snapshot.drop_snapshot",
        lambda engine, source, version: dropped.append((source, version)),
    )
    app = object.__new__(SchedulerApp)
    app.session_factory = factory
    app.settings = SimpleNamespace(cube_snapshot_database_url="postgresql://fixture")
    app.purge_cube_snapshots()
    assert (identifier, version) not in dropped
    with factory.begin() as s:
        assert _unique_version_id(s, identifier, version) != version
        assert s.get(CubeSnapshotPublication, (identifier, version)) is not None


def test_model_purge_preserves_artifacts_referenced_by_another_model(unit):
    from db.models import (
        CollectionReference,
        CubeModelArtifact,
        SemanticModel,
        SemanticModelRelease,
    )

    factory, principal = unit
    first, second, artifact, collection = [uuid4().hex for _ in range(4)]
    with factory.begin() as s:
        for identifier in (first, second):
            s.add(
                SemanticModel(id=identifier, draft={}, revision=1, published_artifact_id=artifact)
            )
        s.add(
            CubeModelArtifact(
                id=artifact,
                model_key=artifact,
                source_id=first,
                version_id="v1",
                semantic_revision="r",
                definition={},
                model={},
            )
        )
        s.flush()
        for identifier in (first, second):
            s.add(
                SemanticModelRelease(
                    id=f"release_{identifier}",
                    model_id=identifier,
                    artifact_id=artifact,
                    semantic_revision="r",
                    cube_metadata={},
                )
            )
        s.flush()
        for identifier in (first, second):
            s.get(SemanticModel, identifier).published_release_id = f"release_{identifier}"
        s.add(CollectionReference(collection_id=collection, revision=1, owner_id=artifact))
    with factory.begin() as s:
        recycle.remove(
            s, principal, "model", first, DeleteOptions(recycle=False, confirmation="确认删除")
        )
        assert s.get(CubeModelArtifact, artifact) is not None
        assert s.get(CollectionReference, (collection, 1, artifact)) is not None
        recycle.remove(
            s, principal, "model", second, DeleteOptions(recycle=False, confirmation="确认删除")
        )
    with factory.begin() as s:
        assert s.get(CubeModelArtifact, artifact) is None
        assert s.get(CollectionReference, (collection, 1, artifact)) is None


@pytest.mark.parametrize("where", ["current", "history", "dashboard", "dashboard_history"])
def test_被报表引用的语义模型不能删除(unit, where):

    from db.models import SemanticModel
    from db.report_models import LibraryEntry, ReportRevision
    from db.space_models import Space

    factory, principal = unit
    model_id, space_id, file_id = uuid4().hex, str(uuid4()), str(uuid4())
    cube_doc = {
        "kind": "perspective",
        "binding": {"kind": "cube", "model": {"id": model_id}, "view_name": "v"},
        "config": {},
    }
    dataset_doc = {
        "kind": "perspective",
        "binding": {"kind": "dataset", "dataset_id": "d"},
        "config": {},
    }

    dashboard_doc = {
        "kind": "dashboard",
        "binding": None,
        "config": {
            "tiles": [],
            "charts": {
                "k": {
                    "binding": {"kind": "cube", "model": {"id": model_id}, "view_name": "v"},
                    "config": {},
                }
            },
        },
    }
    empty_dashboard = {"kind": "dashboard", "binding": None, "config": {"tiles": []}}
    kind = "dashboard" if where.startswith("dashboard") else "perspective"
    current = {
        "current": cube_doc,
        "history": dataset_doc,
        "dashboard": dashboard_doc,
        "dashboard_history": empty_dashboard,
    }[where]
    with factory.begin() as s:
        s.add(SemanticModel(id=model_id, draft={}, revision=1))
        s.add(Space(id=space_id, tenant_id="default", name="s", kind="team", owner_id="t"))
        s.flush()
        s.add(
            LibraryEntry(
                id=file_id,
                space_id=space_id,
                name="r",
                kind=kind,
                document=current,
                created_by="t",
                updated_by="t",
            )
        )
        s.flush()
        if where in ("history", "dashboard_history"):
            s.add(
                ReportRevision(
                    file_id=file_id,
                    version=1,
                    document=cube_doc if where == "history" else dashboard_doc,
                    note="",
                    actor_id="t",
                    reason="save",
                )
            )
    blocks = where in ("current", "dashboard")
    with factory.begin() as s:
        if blocks:
            trashed = s.get(LibraryEntry, file_id)
            trashed.deleted_at = datetime.now(timezone.utc)
            s.flush()
            recycle._validate(s, "model", s.get(SemanticModel, model_id))
            trashed.deleted_at = None
            s.flush()
            with pytest.raises(ConflictError, match="仍被报表"):
                recycle.retire(s, principal, "model", model_id)
        else:
            recycle.retire(s, principal, "model", model_id)
            assert s.get(SemanticModel, model_id) is None
