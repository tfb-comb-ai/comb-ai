from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import TableAsset
from db.space_models import Space
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration
TENANT = "default"


def _headers(actor: str) -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=actor, role="admin", tenant_id=TENANT)
    return {"Authorization": f"Bearer {token}"}


def test_控制台的表清单按空间收口(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    tag = uuid.uuid4().hex[:8]
    alice, bob = f"alice_{tag}", f"bob_{tag}"
    space_a = str(uuid.uuid4())
    private, shared = f"sqlpriv_{tag}", f"sqlplat_{tag}"
    with (
        engine.connect() as connection,
        connection.begin() as transaction,
        Session(connection, info={"tenant_id": TENANT, "actor_id": "setup"}) as session,
    ):
        session.add(Space(id=space_a, tenant_id=TENANT, name="A", kind="team", owner_id=alice))
        session.flush()
        for dataset_id, space in ((private, space_a), (shared, None)):
            session.add(
                TableAsset(
                    id=dataset_id,
                    name=dataset_id,
                    table_name=dataset_id,
                    space_id=space,
                    primary_key=["id"],
                    columns=[
                        {"column": "id", "type": "string", "label": "编号", "nullable": False}
                    ],
                )
            )
            session.flush()
        session.flush()
        app = create_app()
        app.dependency_overrides[get_session] = lambda: session
        with TestClient(app) as client:
            handed: list[set[str]] = []

            def capture(session, *, schema, **kwargs):
                handed.append({d.source_id for d in schema.datasets()})
                return []

            monkeypatch.setattr("apps.api.routers.sql.visible_datasets", capture)

            def tables(actor: str) -> set[str]:
                response = client.get("/api/v1/sql/schema", headers=_headers(actor))
                assert response.status_code == 200, response.text
                return handed[-1]

            assert {private, shared} <= tables(alice)
            seen = tables(bob)
            assert shared in seen
            assert private in seen
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()
