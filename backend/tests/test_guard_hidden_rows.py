from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import DataConnection, DatasetCollection, DataVersion, SemanticModel, TableAsset
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration

PATHS = {
    "table": [
        "/api/v1/datasets/{id}",
        "/api/v1/datasets/{id}/versions",
        "/api/v1/datasets/{id}/current-version",
        "/api/v1/dataset-assets/{id}",
        "/api/v1/dataset-assets/{id}/collection-references",
        "/api/v1/dataset-assets/{id}/storage",
        "/api/v1/platform/storage/{id}/versions/v1/tables",
    ],
    "collection": [
        "/api/v1/dataset-collections/{id}",
        "/api/v1/dataset-collections/{id}/runs",
        "/api/v1/dataset-collections/{id}/schedule",
        "/api/v1/dataset-collections/{id}/freshness",
        "/api/v1/dataset-collections/{id}/snapshots",
        "/api/v1/dataset-collections/{id}/active-job",
        "/api/v1/dataset-collections/{id}/revisions",
    ],
    "model": [
        "/api/v1/semantic-models/{id}",
        "/api/v1/semantic-models/{id}/notes",
        "/api/v1/semantic-models/{id}/lineage",
        "/api/v1/semantic-models/{id}/freshness",
        "/api/v1/semantic-models/{id}/publications",
    ],
    "connection": [
        "/api/v1/connections/{id}",
        "/api/v1/connections/{id}/schemas",
        "/api/v1/connections/{id}/tables",
    ],
}
CASES = [(kind, path) for kind, paths in PATHS.items() for path in paths]


@pytest.fixture(scope="module")
def env():

    import os

    old = os.environ.get("DEV_SKIP_AUTH")
    os.environ["DEV_SKIP_AUTH"] = "false"
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()

    def sessions():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = sessions
    suffix = uuid4().hex[:8]
    owner, outsider = f"hid_owner_{suffix}", f"hid_outsider_{suffix}"

    def auth(user: str) -> dict[str, str]:
        token = issue_token(
            actor_type="user",
            actor_id=user,
            role="viewer",
            tenant_id="default",
            scopes=("spaces.create",),
        )
        return {"Authorization": "Bearer " + token}

    with TestClient(app) as client:
        created = client.post("/api/v1/spaces", json={"name": "隐藏行"}, headers=auth(owner))
        assert created.status_code == 201, created.text
        client.get("/api/v1/spaces", headers=auth(outsider))
        yield client, auth, outsider, created.json()["id"], contextmanager(sessions)
    with engine.begin() as conn:
        for table, column in (
            ("workspace", "owner_id"),
            ("workspace_person", "user_id"),
        ):
            conn.execute(
                text(f"DELETE FROM {table} WHERE {column} IN (:a, :b)"), {"a": owner, "b": outsider}
            )
    engine.dispose()
    if old is None:
        os.environ.pop("DEV_SKIP_AUTH", None)
    else:
        os.environ["DEV_SKIP_AUTH"] = old
    get_settings.cache_clear()


def _row(kind: str, rid: str, tenant: str, sid: str) -> object:
    if kind == "table":
        return TableAsset(
            id=rid,
            tenant_id=tenant,
            space_id=sid,
            name="隐藏表",
            table_name="hidden_" + rid[-8:],
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        )
    if kind == "collection":
        return DatasetCollection(id=rid, tenant_id=tenant, space_id=sid, draft={"name": "隐藏"})
    if kind == "model":
        return SemanticModel(
            id=rid, tenant_id=tenant, space_id=sid, draft={"name": "隐藏"}, revision=1
        )
    return DataConnection(
        id=rid,
        tenant_id=tenant,
        space_id=sid,
        name="隐藏",
        kind="postgresql",
        dsn="postgresql://localhost/db",
    )


@pytest.mark.parametrize("state", ["space", "recycled", "environment"])
@pytest.mark.parametrize(("kind", "path"), CASES)
def test_hidden_ids_are_not_found(env, tmp_path, state, kind, path):
    client, auth, outsider, sid, sessions = env
    tenant = "default"
    if state == "environment" and kind == "connection":
        pytest.skip("连接不按环境分")
    rid = f"hid_{kind}_{uuid4().hex[:12]}"
    row = _row(kind, rid, tenant, sid)
    if state == "recycled":
        row.deleted_at = datetime.now(timezone.utc)  # type: ignore[attr-defined]
    elif state == "environment":
        row.environment_id = str(uuid4())  # type: ignore[attr-defined]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.info["include_recycled"] = True
        session.add(row)
        if kind == "table":
            (tmp_path / "t.parquet").write_bytes(b"")
            session.flush()
            session.add(
                DataVersion(
                    tenant_id=tenant,
                    source_id=rid,
                    version_id="v1",
                    path=str(tmp_path),
                    status="ready",
                    is_current=True,
                )
            )
    try:
        response = client.get(path.format(id=rid), headers=auth(outsider))
        assert response.status_code == 404, (state, path, response.status_code, response.text)
    finally:
        with sessions() as session:
            session.info["tenant_id"] = tenant
            session.info["include_recycled"] = True
            if kind == "table":
                session.query(DataVersion).filter(DataVersion.source_id == rid).delete()
            model = type(row)
            session.query(model).execution_options(include_recycled=True).filter(
                model.id == rid  # type: ignore[attr-defined]
            ).delete()
