import secrets

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session

from apps.api.deps import get_principal
from apps.api.main import create_app
from contracts.errors import ConflictError
from contracts.semantic_model import SemanticModelDraft, SemanticModelSave
from core.settings import get_settings
from db.models import SemanticModel
from modules.governance.tokens import Principal
from modules.semantic_models import service as semantic_models


def _seed(engine, model_id: str, draft: dict, revision: int = 1) -> None:

    with Session(engine) as session:
        session.add(
            SemanticModel(
                id=model_id,
                tenant_id="default",
                draft={"id": model_id, **draft},
                revision=revision,
            )
        )
        session.commit()


@pytest.mark.integration
def test_draft_read_authorization_and_service_conflict():
    model_id = "canvas_api_" + secrets.token_hex(5)
    engine = create_engine(get_settings().database_url)
    app = create_app()
    principal = Principal(actor_type="user", actor_id="test", role="admin")
    app.dependency_overrides[get_principal] = lambda: principal
    client = TestClient(app)
    draft = {
        "name": "草稿",
        "native": {"cubes": [], "views": []},
        "description": "未完成关联也允许保存",
        "collections": ["col_sales"],
    }
    path = "/api/v1/semantic-models/" + model_id
    try:
        _seed(engine, model_id, draft, revision=2)
        assert client.get(path).json()["draft"]["description"] == "未完成关联也允许保存"
        assert client.get(path).json()["draft"]["collections"] == ["col_sales"]

        for method in ("put", "delete"):
            assert getattr(client, method)(path).status_code in (404, 405)
        assert client.post(path + "/publish", json={"expected_revision": 2}).status_code in (
            404,
            405,
        )
        principal = Principal(actor_type="user", actor_id="test", role="viewer")
        assert client.get(path).status_code == 403
        assert client.get("/api/v1/semantic-models/published").status_code == 200

        with Session(engine) as session, pytest.raises(ConflictError):
            semantic_models.save_model(
                session,
                SemanticModelSave(
                    draft=SemanticModelDraft.model_validate({"id": model_id, **draft}),
                    expected_revision=1,
                ),
            )
    finally:
        with Session(engine) as session:
            session.execute(delete(SemanticModel).where(SemanticModel.id == model_id))
            session.commit()
        engine.dispose()


@pytest.mark.integration
def test_canvas_notes_are_shared_without_changing_model_revision():
    model_id = "canvas_notes_" + secrets.token_hex(5)
    engine = create_engine(get_settings().database_url)
    app = create_app()
    identity = {"principal": Principal(actor_type="user", actor_id="alice", role="admin")}
    app.dependency_overrides[get_principal] = lambda: identity["principal"]
    client = TestClient(app)
    path = "/api/v1/semantic-models/" + model_id
    try:
        _seed(engine, model_id, {"name": "共享画布"})
        created = client.post(path + "/notes", json={"content": "待确认关联", "x": 10, "y": 20})
        assert created.status_code == 200, created.text
        note = created.json()
        identity["principal"] = Principal(actor_type="user", actor_id="bob", role="admin")
        assert client.get(path + "/notes").json()[0]["content"] == "待确认关联"
        assert (
            client.put(
                path + "/notes/" + note["id"],
                json={"content": "覆盖", "x": 10, "y": 20, "expected_revision": 1},
            ).status_code
            == 403
        )
        identity["principal"] = Principal(actor_type="user", actor_id="alice", role="admin")
        changed = client.put(
            path + "/notes/" + note["id"],
            json={"content": "已确认", "x": 30, "y": 40, "expected_revision": 1},
        )
        assert changed.status_code == 200, changed.text
        assert changed.json()["revision"] == 2
        assert (
            client.put(
                path + "/notes/" + note["id"],
                json={"content": "过期", "x": 30, "y": 40, "expected_revision": 1},
            ).status_code
            == 409
        )
        assert client.get(path).json()["revision"] == 1
    finally:
        with Session(engine) as session:
            session.execute(delete(SemanticModel).where(SemanticModel.id == model_id))
            session.commit()
        engine.dispose()


@pytest.mark.integration
def test_export_persists_full_model_artifact_identity():
    from db.models import ExportJobRecord
    from modules.cube_gateway.export import ExportOutput, mark_done

    engine = create_engine(get_settings().database_url)
    job_id = "canvas_export_" + secrets.token_hex(5)
    try:
        with Session(engine) as session:
            session.add(ExportJobRecord(id=job_id, query={}, format="parquet"))
            session.flush()
            mark_done(session, job_id, ExportOutput("result.parquet", 2, "a" * 64))
            session.commit()
        with Session(engine) as session:
            assert session.get(ExportJobRecord, job_id).version_id == "a" * 64
    finally:
        with Session(engine) as session:
            session.execute(delete(ExportJobRecord).where(ExportJobRecord.id == job_id))
            session.commit()
        engine.dispose()


@pytest.mark.integration
def test_check_reports_binding_and_structure_together_without_writing():

    model_id = "canvas_check_" + secrets.token_hex(5)
    engine = create_engine(get_settings().database_url)
    app = create_app()
    identity = {"principal": Principal(actor_type="user", actor_id="test", role="admin")}
    app.dependency_overrides[get_principal] = lambda: identity["principal"]
    client = TestClient(app)
    native = {
        "cubes": [
            {
                "name": "orders",
                "dimensions": [
                    {"name": "id", "sql": '{CUBE}."id"', "type": "number", "primary_key": True}
                ],
                "joins": [
                    {
                        "name": "ghost",
                        "relationship": "many_to_one",
                        "sql": '{CUBE}."id" = {ghost}."id"',
                    }
                ],
            }
        ],
        "views": [{"name": "sales", "cubes": [{"join_path": "orders", "includes": ["id"]}]}],
    }
    body = {
        "native": native,
        "bindings": {
            "orders": {"dataset_id": "missing_" + secrets.token_hex(4)},
            "bad-name": {"dataset_id": "missing_" + secrets.token_hex(4)},
        },
    }
    path = "/api/v1/semantic-models/" + model_id
    try:
        _seed(engine, model_id, {"name": "检查", "native": native})
        response = client.post("/api/v1/semantic-models/check", json=body)
        assert response.status_code == 200, response.text
        found = {(item["code"], tuple(item["path"])) for item in response.json()["issues"]}
        assert ("binding_unavailable", ("cubes", "orders", "binding")) in found

        unavailable = next(
            item["message"]
            for item in response.json()["issues"]
            if item["path"] == ["cubes", "orders", "binding"]
        )
        assert body["bindings"]["orders"]["dataset_id"] in unavailable
        assert "不存在或不可访问" in unavailable
        assert ("binding_unavailable", ("cubes", "bad-name", "binding")) in found
        assert ("join_target_missing", ("cubes", "orders", "joins", "ghost")) in found
        assert client.get(path).json()["revision"] == 1
        identity["principal"] = Principal(actor_type="user", actor_id="test", role="viewer")
        assert client.post("/api/v1/semantic-models/check", json=body).status_code == 403
    finally:
        with Session(engine) as session:
            session.execute(delete(SemanticModel).where(SemanticModel.id == model_id))
            session.commit()
        engine.dispose()
