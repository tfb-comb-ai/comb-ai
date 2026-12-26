from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import SemanticModel, TableAsset
from db.space_models import Space
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration
TENANT = "default"


def _headers(actor: str) -> dict[str, str]:

    role = "viewer" if actor.startswith("bob") else "admin"
    token = issue_token(actor_type="user", actor_id=actor, role=role, tenant_id=TENANT)
    return {"Authorization": f"Bearer {token}"}


class Env:
    def __init__(self, session: Session, client: TestClient) -> None:
        self.session = session
        self.client = client
        tag = uuid.uuid4().hex[:8]
        self.alice, self.bob = f"alice_{tag}", f"bob_{tag}"
        self.space_a, self.space_b = str(uuid.uuid4()), str(uuid.uuid4())
        for space_id, owner in ((self.space_a, self.alice), (self.space_b, self.bob)):
            session.add(
                Space(
                    id=space_id,
                    tenant_id=TENANT,
                    name=f"空间{space_id[:6]}",
                    kind="team",
                    owner_id=owner,
                )
            )
        session.flush()
        self.ds_a, self.ds_b, self.ds_platform = (f"{n}_{tag}" for n in ("ds_a", "ds_b", "ds_p"))
        for dataset_id, space in (
            (self.ds_a, self.space_a),
            (self.ds_b, self.space_b),
            (self.ds_platform, None),
        ):
            session.add(
                TableAsset(id=dataset_id, name=dataset_id, table_name=dataset_id, space_id=space)
            )
        session.flush()
        self.tag = tag

    def draft(self, name: str, space_id: str | None = None, dataset: str | None = None) -> dict:
        draft: dict = {"id": f"m_{name}_{self.tag}", "name": name, "space_id": space_id}
        if dataset:
            draft["bindings"] = {"fact": {"dataset_id": dataset}}
        return draft

    def put(self, draft: dict) -> None:

        self.session.add(
            SemanticModel(
                id=draft["id"],
                tenant_id=TENANT,
                space_id=draft["space_id"],
                draft=draft,
                revision=1,
            )
        )
        self.session.flush()

    def get(self, actor: str, model_id: str, suffix: str = ""):
        return self.client.get(
            f"/api/v1/semantic-models/{model_id}{suffix}", headers=_headers(actor)
        )


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with (
        engine.connect() as connection,
        connection.begin() as transaction,
        Session(connection, info={"tenant_id": TENANT, "actor_id": "setup"}) as session,
    ):
        app = create_app()
        app.dependency_overrides[get_session] = lambda: session
        with TestClient(app) as client:
            yield Env(session, client)
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def test_空间里的模型只有该空间的人看得见_别人一律_404(env: Env) -> None:
    draft = env.draft("sales", env.space_a)
    env.put(draft)

    assert env.get(env.alice, draft["id"]).status_code == 200
    assert env.get(env.bob, draft["id"]).status_code == 404

    for suffix in ("/publications", "/notes"):
        assert env.get(env.bob, draft["id"], suffix).status_code == 404, suffix
    assert env.get(env.alice, draft["id"], "/publications").status_code == 200
    note = env.client.post(
        f"/api/v1/semantic-models/{draft['id']}/notes",
        json={"content": "x", "x": 0, "y": 0},
        headers=_headers(env.bob),
    )
    assert note.status_code == 404

    def ids(actor: str) -> set[str]:
        rows = env.client.get("/api/v1/semantic-models", headers=_headers(actor)).json()
        return {m["draft"]["id"] for m in rows}

    assert draft["id"] in ids(env.alice)
    assert draft["id"] not in ids(env.bob)


def test_数据工厂目录也按空间过滤模型(env: Env) -> None:
    draft = env.draft("catalog", env.space_a)
    env.put(draft)

    def models(actor: str) -> set[str]:
        rows = env.client.get("/api/v1/data-factory/metadata", headers=_headers(actor)).json()
        return {r["id"] for r in rows if r["kind"] == "model"}

    assert draft["id"] in models(env.alice)
    assert draft["id"] not in models(env.bob)
