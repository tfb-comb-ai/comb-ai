import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.dataset_collection import DatasetCollectionDraft
from contracts.semantic_model import SemanticModelDraft, SemanticModelSave
from core.settings import get_settings
from db.models import (
    CubeModelArtifact,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    TableAsset,
    Workflow,
    WorkflowVersion,
)
from db.report_models import LibraryEntry
from db.space_models import Space
from modules.data_platform.collections import save_draft
from modules.governance.tokens import issue_token
from modules.semantic_models.service import save_model
from tests.editions import MULTI_TENANT


@pytest.mark.integration
def test_factory_catalog_audit_references_and_scope(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    tenant = "default"
    with (
        engine.connect() as connection,
        connection.begin() as transaction,
        Session(connection, info={"tenant_id": tenant, "actor_id": "creator"}) as session,
    ):
        collection_id = "collection_" + uuid.uuid4().hex[:8]
        model_id = "model_" + uuid.uuid4().hex[:8]
        asset_id = "asset_" + uuid.uuid4().hex[:8]
        collection = save_draft(
            session,
            DatasetCollectionDraft(id=collection_id, name="销售数据集"),
            expected_revision=0,
        )
        draft = SemanticModelDraft(
            id=model_id,
            name="销售模型",
            collections=[collection_id],
            bindings={
                "Sales": {
                    "collection_id": collection_id,
                    "definition_revision": 1,
                    "table_id": "sales",
                },
            },
        )
        save_model(session, SemanticModelSave(draft=draft))
        session.info["actor_id"] = "editor"
        save_model(session, SemanticModelSave(draft=draft, expected_revision=1))

        artifact_id = uuid.uuid4().hex + uuid.uuid4().hex
        session.add(
            CubeModelArtifact(
                id=artifact_id,
                model_key="k" * 64,
                semantic_revision="r" * 64,
                source_id="warehouse",
                version_id="live",
                model={},
                definition={
                    "bindings": {
                        "Sales": {
                            "registration_id": "reg",
                            "sql": "select 1",
                            "primary_key": ["id"],
                        }
                    },
                    "direct_sources": {
                        "Sales": {
                            "collection_id": collection_id,
                            "definition_revision": 1,
                            "table_id": "sales",
                        }
                    },
                },
            )
        )
        session.flush()
        session.get(SemanticModel, model_id).published_artifact_id = artifact_id
        session.flush()
        refreshed = datetime(2026, 9, 1, tzinfo=timezone.utc)
        session.add(TableAsset(id=asset_id, name="销售明细", table_name=asset_id))
        session.flush()
        session.add_all(
            [
                DataVersion(
                    source_id=asset_id,
                    version_id="ready",
                    path="/test-only",
                    status="ready",
                    created_at=refreshed,
                ),
                DataVersion(
                    source_id=asset_id,
                    version_id="failed",
                    path="/test-only",
                    status="failed",
                    created_at=datetime(2026, 9, 2, tzinfo=timezone.utc),
                ),
            ]
        )
        published = {
            "tables": [
                {
                    "id": "sales",
                    "name": "销售明细",
                    "source": {"kind": "sql", "inputs": [{"table_asset_id": asset_id}]},
                }
            ]
        }
        collection.published_draft = published
        collection.published_revision = 1
        visible = Space(
            id=str(uuid.uuid4()),
            tenant_id=tenant,
            name="可访问空间",
            kind="team",
            owner_id="editor",
        )
        session.add(visible)
        session.flush()
        workflow_id = "wf_" + uuid.uuid4().hex[:8]
        session.add(Workflow(id=workflow_id, name="写入销售数据", space_id=visible.id))
        session.flush()
        session.add(
            WorkflowVersion(
                workflow_id=workflow_id,
                version=0,
                graph={
                    "nodes": [{"id": "land", "kind": "land", "config": {"dataset_id": asset_id}}]
                },
            )
        )
        report_id = str(uuid.uuid4())
        session.add(
            LibraryEntry(
                id=report_id,
                space_id=visible.id,
                name="销售报表",
                kind="graphic",
                created_by="creator",
                updated_by="editor",
                document={"binding": {"kind": "cube", "model": {"id": model_id}}},
            )
        )

        for kind, document in (
            ("dashboard", {"kind": "dashboard", "binding": None, "config": {"tiles": []}}),
            ("dataapp", {"kind": "dataapp", "binding": None, "config": {"html": "<p>x</p>"}}),
        ):
            session.add(
                LibraryEntry(
                    id=str(uuid.uuid4()),
                    space_id=visible.id,
                    name="无绑定的" + kind,
                    kind=kind,
                    created_by="creator",
                    updated_by="editor",
                    document=document,
                )
            )
        private = Space(
            id=str(uuid.uuid4()),
            tenant_id=tenant,
            name="不可访问空间",
            kind="team",
            owner_id="someone-else",
        )
        session.add(private)
        session.flush()
        hidden = DatasetCollection(
            id="hidden_" + uuid.uuid4().hex[:8],
            tenant_id=tenant,
            space_id=private.id,
            draft={"id": "hidden", "name": "保密数据集", **published},
        )
        session.add(hidden)
        session.flush()
        app = create_app()
        app.dependency_overrides[get_session] = lambda: session
        headers = {
            "Authorization": "Bearer "
            + issue_token(actor_type="user", actor_id="editor", role="admin", tenant_id=tenant)
        }
        with TestClient(app) as client:
            response = client.get("/api/v1/data-factory/metadata", headers=headers)
            assert response.status_code == 200, response.text
            rows = {(row["kind"], row["id"]): row for row in response.json()}

            assert ("collection", hidden.id) in rows
            assert rows[("collection", collection_id)]["created_by"] == "creator"
            model = rows[("model", model_id)]
            assert model["created_by"] == "creator"
            assert model["updated_by"] == "editor"
            assert model["created_at"] <= model["updated_at"]
            assert model["data_updated_at"] is None
            assert model["references"][0]["id"] == report_id
            asset = rows[("table", asset_id)]
            assert (
                datetime.fromisoformat(asset["data_updated_at"].replace("Z", "+00:00")) == refreshed
            )

            assert {(r["kind"], r["id"], r["stage"]) for r in asset["references"]} == {
                ("collection", collection_id, "published"),
                ("collection", hidden.id, "draft"),
                ("workflow", workflow_id, "draft"),
            }
            refs = rows[("collection", collection_id)]["references"]
            assert {(ref["kind"], ref["id"], ref["stage"]) for ref in refs} == {
                ("model", model_id, "draft"),
                ("model", model_id, "published"),
            }
            other = {
                "Authorization": "Bearer "
                + issue_token(
                    actor_type="user",
                    actor_id="editor",
                    role="admin",
                    tenant_id=tenant + "_other",
                )
            }
            if MULTI_TENANT:
                assert client.get("/api/v1/data-factory/metadata", headers=other).status_code == 403
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()
