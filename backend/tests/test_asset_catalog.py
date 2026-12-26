import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.dataset import DatasetSpec
from core.settings import get_settings
from db.asset_models import AssetDirectory
from db.models import TableAsset
from modules.data_platform import repository
from modules.governance.tokens import issue_token
from tests.editions import MULTI_TENANT


@pytest.fixture
def catalog(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()

    def session_dependency():
        with factory() as session:
            try:
                yield session
                session.commit()
            except Exception:
                session.rollback()
                raise

    app.dependency_overrides[get_session] = session_dependency
    ids = []
    tenant = "tenant_" + uuid.uuid4().hex[:8]

    def auth(t=tenant):
        return {
            "Authorization": "Bearer "
            + issue_token(actor_type="user", actor_id="catalog-editor", role="admin", tenant_id=t)
        }

    with TestClient(app) as client:
        yield client, auth, ids, tenant, factory
    with engine.begin() as conn:
        conn.execute(delete(TableAsset.__table__).where(TableAsset.__table__.c.id.in_(ids)))
        conn.execute(delete(AssetDirectory).where(AssetDirectory.tenant_id == tenant))
    engine.dispose()
    get_settings.cache_clear()


def spec(identifier):
    return DatasetSpec(
        id=identifier,
        name="租约资产",
        primary_key=["id"],
        columns=[{"column": "id", "type": "string", "nullable": False}],
    ).model_dump(mode="json")


def save(factory, tenant, identifier, **changes):

    with factory.begin() as session:
        session.info.update(tenant_id=tenant, actor_id="catalog-editor")
        repository.save_dataset(
            session, DatasetSpec.model_validate({**spec(identifier), **changes})
        )


@pytest.mark.integration
def test_catalog_tenant_scope_and_revision(catalog):
    client, auth, ids, tenant, factory = catalog
    identifier = "asset_" + uuid.uuid4().hex[:10]
    ids.append(identifier)
    save(factory, tenant, identifier, tags=[" 租约 ", "租约", ""])
    base = "/api/v1"
    saved = client.get(f"{base}/datasets/{identifier}", headers=auth())
    assert saved.status_code == 200, saved.text
    assert saved.json()["tags"] == ["租约"]
    retired = {"kind": "fact", "relations": [], "hierarchy": None, "segments": []}
    assert not (retired.keys() & saved.json().keys())
    from sqlalchemy import inspect

    with factory() as session:
        columns = {c["name"] for c in inspect(session.connection()).get_columns("table_asset")}
    assert not (retired.keys() & columns)
    result = client.get(
        f"{base}/dataset-assets", params={"search": identifier, "tag": "租约"}, headers=auth()
    ).json()
    assert result["total"] == 1
    row = result["items"][0]
    assert row["tenant_id"] == tenant
    assert row["created_by"] == "catalog-editor"
    assert row["revision"] == 1 and row["data_updated_at"] is None
    assert client.get(f"{base}/datasets/{identifier}", headers=auth("default")).status_code == 404
    assert (
        client.get(
            f"{base}/dataset-assets", params={"search": identifier}, headers=auth("default")
        ).json()["total"]
        == 0
    )

    save(factory, tenant, identifier)
    listed = client.get(f"{base}/dataset-assets", params={"search": identifier}, headers=auth())
    assert listed.json()["items"][0]["revision"] == 2
    if MULTI_TENANT:
        assert (
            client.get(f"{base}/datasets/{identifier}/versions", headers=auth()).status_code == 403
        )
        assert client.get(f"{base}/connections", headers=auth()).status_code == 403

    assert client.post(f"{base}/query", json={}, headers=auth()).status_code == 422


@pytest.mark.integration
def test_directory_cycles(catalog):

    client, auth, ids, tenant, factory = catalog
    base = "/api/v1"
    folder = {"id": "group_a", "name": "A"}
    assert (
        client.put(f"{base}/asset-folders/group_a", json=folder, headers=auth()).status_code == 200
    )
    folder["parent_id"] = "group_a"
    assert (
        client.put(f"{base}/asset-folders/group_a", json=folder, headers=auth()).status_code == 400
    )


@pytest.mark.integration
def test_collection_references_include_published_and_sql_without_leaking_spaces(catalog):
    from datetime import datetime, timezone

    from db.models import CollectionRevision, DatasetCollection
    from db.space_models import Space

    client, auth, ids, tenant, factory = catalog
    identifier = "asset_" + uuid.uuid4().hex[:10]
    ids.append(identifier)
    save(factory, tenant, identifier)
    collection_id = "refs_" + uuid.uuid4().hex[:10]
    space_id = str(uuid.uuid4())
    collection_ids = [
        collection_id,
        collection_id + "_hidden",
        collection_id + "_other",
        collection_id + "_deleted",
    ]
    direct = {
        "id": "direct",
        "name": "明细入口",
        "source": {"kind": "table_asset", "table_asset_id": identifier},
    }
    sql = {
        "id": "sql",
        "name": "汇总入口",
        "storage_mode": "materialized",
        "source": {
            "kind": "sql",
            "sql": 'SELECT * FROM "a"',
            "inputs": [
                {"alias": "a", "table_asset_id": identifier},
                {"alias": "b", "table_asset_id": identifier},
            ],
        },
    }
    try:
        with factory.begin() as session:
            session.add(
                Space(
                    id=space_id, tenant_id=tenant, name="不可见空间", kind="team", owner_id="other"
                )
            )
            session.flush()
            for cid in collection_ids:
                session.execute(
                    DatasetCollection.__table__.insert().values(
                        id=cid,
                        tenant_id="other" if cid.endswith("_other") else tenant,
                        space_id=space_id if cid.endswith("_hidden") else None,
                        draft={"id": cid, "name": "引用集合", "tables": [sql]},
                        draft_revision=3,
                        published_revision=2,
                        published_draft={"id": cid, "name": "引用集合", "tables": [direct]},
                        deleted_at=datetime.now(timezone.utc) if cid.endswith("_deleted") else None,
                    )
                )
                for revision in (1, 2):
                    session.execute(
                        CollectionRevision.__table__.insert().values(
                            collection_id=cid,
                            tenant_id="other" if cid.endswith("_other") else tenant,
                            revision=revision,
                            definition={"id": cid, "name": "引用集合", "tables": [direct]},
                        )
                    )
        url = f"/api/v1/dataset-assets/{identifier}/collection-references"
        response = client.get(url, headers=auth())
        assert response.status_code == 200, response.text

        assert {row["collection_id"] for row in response.json()} == {
            collection_id,
            collection_id + "_hidden",
        }
        rows = [row for row in response.json() if row["collection_id"] == collection_id]
        assert {
            (row["table_id"], row["reference_kind"], row["stage"], row["revision"]) for row in rows
        } == {
            ("sql", "sql_input", "draft", 3),
            ("direct", "table_asset", "published", 2),
            ("direct", "table_asset", "historical", 1),
        }
        assert len(rows) == 3
        assert client.get(url, headers=auth("default")).status_code == 404
        assert (
            client.get(url.replace(identifier, "missing_asset"), headers=auth()).status_code == 404
        )
    finally:
        with factory.begin() as session:
            session.execute(
                delete(CollectionRevision.__table__).where(
                    CollectionRevision.collection_id.in_(collection_ids)
                )
            )
            session.execute(
                delete(DatasetCollection.__table__).where(DatasetCollection.id.in_(collection_ids))
            )
            session.execute(delete(Space).where(Space.id == space_id))


@pytest.mark.integration
def test_storage_overview_uses_version_evidence(catalog):
    from db.models import CubeSnapshotPublication, DataVersion, LandingJob

    client, auth, ids, tenant, factory = catalog
    identifier = "asset_" + uuid.uuid4().hex[:10]
    ids.append(identifier)
    save(factory, tenant, identifier)
    job_id = str(uuid.uuid4())
    try:
        with factory.begin() as session:
            session.execute(
                DataVersion.__table__.insert().values(
                    source_id=identifier,
                    tenant_id=tenant,
                    version_id="v1",
                    path="/not-exposed",
                    status="ready",
                    is_current=True,
                    row_counts={identifier: 5, "companion": 10},
                )
            )
            session.add(
                LandingJob(
                    id=job_id,
                    dataset_id=identifier,
                    source="upload",
                    status="success",
                    version_id="v1",
                    file_name="客户.xlsx",
                )
            )
            session.add(
                CubeSnapshotPublication(
                    source_id=identifier,
                    version_id="v1",
                    tables={identifier: {"schema": "private", "table": "private"}},
                )
            )
        url = f"/api/v1/dataset-assets/{identifier}/storage"
        response = client.get(url, headers=auth())
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["sources"][0]["name"] == "客户.xlsx"
        assert result["versions"][0]["row_count"] == 5
        assert result["versions"][0]["query_copy_at"] is not None

        assert "jobs" not in result and "copy_enabled" not in result
        assert "/not-exposed" not in response.text and "private" not in response.text
        assert client.get(url, headers=auth("default")).status_code == 404
        with factory.begin() as session:
            session.execute(LandingJob.__table__.delete().where(LandingJob.id == job_id))
            session.execute(
                CubeSnapshotPublication.__table__.delete().where(
                    CubeSnapshotPublication.source_id == identifier
                )
            )
        result = client.get(url, headers=auth()).json()
        assert result["sources"] == []
        assert result["versions"][0]["query_copy_at"] is None
    finally:
        with factory.begin() as session:
            session.execute(LandingJob.__table__.delete().where(LandingJob.id == job_id))
            session.execute(
                CubeSnapshotPublication.__table__.delete().where(
                    CubeSnapshotPublication.source_id == identifier
                )
            )


@pytest.mark.integration
def test_storage_overview_distinguishes_producer_from_visible_update_configuration(catalog):
    from db.models import (
        CollectionOutput,
        DatasetCollection,
        DataVersion,
        Workflow,
        WorkflowVersion,
    )
    from db.space_models import Space

    client, auth, ids, tenant, factory = catalog
    identifier = "asset_" + uuid.uuid4().hex[:10]
    ids.append(identifier)
    save(factory, tenant, identifier)
    prefix = "source_" + uuid.uuid4().hex[:10]
    space_id = str(uuid.uuid4())
    entry = {
        "id": "prepared",
        "name": "客户整理",
        "source": {"kind": "sql", "sql": "SELECT 1", "inputs": []},
        "storage_mode": "materialized",
    }
    try:
        with factory.begin() as session:
            session.add(
                Space(id=space_id, tenant_id=tenant, name="隐藏空间", kind="team", owner_id="other")
            )
            session.flush()
            session.execute(
                DataVersion.__table__.insert().values(
                    source_id=identifier,
                    tenant_id=tenant,
                    version_id="v2",
                    path="/not-exposed",
                    status="ready",
                    is_current=True,
                )
            )
            for hidden in (False, True):
                rid = prefix + ("_hidden" if hidden else "")
                session.execute(
                    DatasetCollection.__table__.insert().values(
                        id=rid,
                        tenant_id=tenant,
                        space_id=space_id if hidden else None,
                        draft={"id": rid, "name": rid, "tables": [entry]},
                        draft_revision=1,
                    )
                )
                session.execute(
                    CollectionOutput.__table__.insert().values(
                        job_id=str(uuid.uuid4()),
                        collection_id=rid,
                        tenant_id=tenant,
                        revision=1,
                        table_id="prepared",
                        asset_id=identifier,
                        version_id="v2",
                        definition=entry,
                    )
                )
                session.execute(
                    Workflow.__table__.insert().values(
                        id=rid, name=rid, tenant_id=tenant, space_id=space_id if hidden else None
                    )
                )
                session.add(
                    WorkflowVersion(
                        workflow_id=rid,
                        version=0,
                        graph={"nodes": [{"kind": "land", "config": {"dataset_id": identifier}}]},
                    )
                )
        response = client.get(f"/api/v1/dataset-assets/{identifier}/storage", headers=auth())
        assert response.status_code == 200, response.text
        result = response.json()

        assert sorted((s["kind"], s["resource_id"]) for s in result["sources"]) == [
            ("collection", prefix),
            ("collection", prefix + "_hidden"),
        ]
        assert {(u["kind"], u["resource_id"]) for u in result["updates"]} == {
            ("collection", prefix),
            ("workflow", prefix),
            ("collection", prefix + "_hidden"),
            ("workflow", prefix + "_hidden"),
        }

        with factory.begin() as session:
            session.execute(
                CollectionOutput.__table__.update()
                .where(CollectionOutput.asset_id == identifier)
                .values(version_id="v1")
            )
        assert (
            client.get(f"/api/v1/dataset-assets/{identifier}/storage", headers=auth()).json()[
                "sources"
            ]
            == []
        )

        with factory.begin() as session:
            session.execute(
                TableAsset.__table__.update()
                .where(TableAsset.id == identifier)
                .values(tenant_id="other_" + tenant)
            )
        assert (
            client.get(f"/api/v1/dataset-assets/{identifier}/storage", headers=auth()).status_code
            == 404
        )
    finally:
        with factory.begin() as session:
            session.execute(
                CollectionOutput.__table__.delete().where(CollectionOutput.asset_id == identifier)
            )
            session.execute(
                DatasetCollection.__table__.delete().where(
                    DatasetCollection.id.in_([prefix, prefix + "_hidden"])
                )
            )
            session.execute(
                Workflow.__table__.delete().where(Workflow.id.in_([prefix, prefix + "_hidden"]))
            )
            session.execute(Space.__table__.delete().where(Space.id == space_id))


@pytest.mark.parametrize(
    "field,value",
    [
        ("kind", "fact"),
        ("relations", []),
        ("hierarchy", None),
        ("segments", []),
    ],
)
def test_table_asset_rejects_removed_semantic_configuration(field, value):
    from pydantic import ValidationError

    from contracts.dataset import DatasetSpec

    physical = {
        "id": "physical_only",
        "name": "物理表",
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }
    assert not ({"kind", "relations", "hierarchy", "segments"} & DatasetSpec.model_fields.keys())
    assert DatasetSpec.model_validate(physical).table == "physical_only"
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        DatasetSpec.model_validate({**physical, field: value})
