from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.errors import ConflictError, NotFoundError
from contracts.user import UserTokenCreate
from core.settings import get_settings
from modules.cube_gateway import execution
from modules.governance import users
from tests import test_row_policy_values as base
from tests.test_row_policy_values import TENANT, Env

env = base.env

pytestmark = pytest.mark.integration
SECRET = "sql-port-secret-at-least-32-bytes-long-xxxxx"
HEADERS = {"X-Cube-Model-Secret": SECRET}
AUTH = "/api/v1/internal/cube/sql-auth"
SESSION = "/api/v1/internal/cube/sql-session"


@pytest.fixture
def client(env: Env, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    with TestClient(app) as c:
        yield c
    get_settings.cache_clear()


def _token(env: Env, who: str) -> tuple[str, str]:
    token, record = users.create_token(env.s, env.users[who], UserTokenCreate(name="bi"))
    return token, record.id


def test_登录只认个人令牌_身份与_JSON_API_同源(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[dict] = []

    def resolved(session, model_id):
        seen.append({"model": model_id, **session.info["cube_identity"]})
        return {"kind": "cube-query", "model": "a" * 64, "actor": "x"}, "art-1"

    monkeypatch.setattr(execution, "sql_connection_context", resolved)
    token, token_id = _token(env, "zhang")
    body = {"user": f"m_{env.tag}", "password": token}

    assert client.post(AUTH, json=body).status_code == 401
    assert (
        client.post(AUTH, json={**body, "password": "secret"}, headers=HEADERS).status_code == 401
    )
    assert (
        client.post(AUTH, json={**body, "password": "pat_nope"}, headers=HEADERS).status_code == 401
    )

    ok = client.post(AUTH, json=body, headers=HEADERS)
    assert ok.status_code == 200, ok.text
    assert ok.json() == {
        "kind": "cube-query",
        "model": "a" * 64,
        "actor": "x",
        "channel": "sql",
        "artifact": "art-1",
        "credential": token_id,
    }
    assert token not in ok.text
    assert seen == [
        {
            "model": f"m_{env.tag}",
            "tenant": TENANT,
            "actor": env.users["zhang"].id,
            "actor_type": "user",
            "groups": [env.users["zhang"].role],
            "spaces": seen[0]["spaces"],
        }
    ]


def test_停用账号的令牌登录不了(env: Env, client: TestClient) -> None:
    token, _ = _token(env, "gone")
    response = client.post(AUTH, json={"user": "m", "password": token}, headers=HEADERS)
    assert response.status_code == 401


def test_每次查询复查_撤销即拒_并续快照引用(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    pinned: list[str] = []
    monkeypatch.setattr(execution, "pin_sql_snapshots", lambda s, artifact: pinned.append(artifact))
    _, token_id = _token(env, "zhang")
    body = {
        "tenant": TENANT,
        "actor": env.users["zhang"].id,
        "artifact": "art-1",
        "credential": token_id,
    }

    assert client.post(SESSION, json=body).status_code == 401
    assert client.post(SESSION, json=body, headers=HEADERS).status_code == 204
    assert pinned == ["art-1"]

    other = {**body, "actor": env.users["li"].id}
    assert client.post(SESSION, json=other, headers=HEADERS).status_code == 401

    users.revoke_token(env.s, env.users["zhang"].id, token_id)
    revoked = client.post(SESSION, json=body, headers=HEADERS)
    assert revoked.status_code == 401
    assert "已撤销" in revoked.json()["error"]["message"]
    assert pinned == ["art-1"]


def test_没有令牌记录的一次性上下文_只复查账号还在(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    pinned: list[str] = []
    monkeypatch.setattr(execution, "pin_sql_snapshots", lambda s, artifact: pinned.append(artifact))
    body = {"tenant": TENANT, "actor": env.users["zhang"].id, "artifact": "art-1"}
    assert client.post(SESSION, json=body, headers=HEADERS).status_code == 204
    assert pinned == ["art-1"]
    gone = {**body, "actor": env.users["gone"].id}
    assert client.post(SESSION, json=gone, headers=HEADERS).status_code == 401
    elsewhere = {**body, "tenant": "someone_else"}
    assert client.post(SESSION, json=elsewhere, headers=HEADERS).status_code == 401
    nobody = {**body, "actor": "no-such-user"}
    assert client.post(SESSION, json=nobody, headers=HEADERS).status_code == 401
    assert pinned == ["art-1"]


def test_快照已回收时拒绝而不是返回空结果(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def gone(session, artifact):
        raise ConflictError("版本 ds/v1 不可用，无法获取引用")

    monkeypatch.setattr(execution, "pin_sql_snapshots", gone)
    _, token_id = _token(env, "zhang")
    body = {
        "tenant": TENANT,
        "actor": env.users["zhang"].id,
        "artifact": "art-1",
        "credential": token_id,
    }
    response = client.post(SESSION, json=body, headers=HEADERS)
    assert response.status_code == 409
    assert "重新连接" in response.json()["error"]["message"]


def test_每个账号每分钟查询数有上限_超了报清楚的错_一次性上下文不限(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from collections import defaultdict

    from apps.api.routers import cube as cube_router

    monkeypatch.setattr(execution, "pin_sql_snapshots", lambda s, artifact: None)
    monkeypatch.setattr(cube_router._pg_port_throttle, "hits", defaultdict(list))
    monkeypatch.setenv("PG_PORT_QUERIES_PER_MINUTE", "2")
    get_settings.cache_clear()
    _, first = _token(env, "zhang")
    _, second = _token(env, "zhang")
    body = {"tenant": TENANT, "actor": env.users["zhang"].id, "artifact": "art-1"}

    assert (
        client.post(SESSION, json={**body, "credential": first}, headers=HEADERS).status_code == 204
    )
    assert (
        client.post(SESSION, json={**body, "credential": second}, headers=HEADERS).status_code
        == 204
    )
    over = client.post(SESSION, json={**body, "credential": first}, headers=HEADERS)
    assert over.status_code == 429
    assert over.json()["error"]["code"] == "RATE_LIMITED"
    assert "每分钟最多 2 条" in over.json()["error"]["message"]

    assert client.post(SESSION, json=body, headers=HEADERS).status_code == 204
    _, li_token = _token(env, "li")
    li = {**body, "actor": env.users["li"].id, "credential": li_token}
    assert client.post(SESSION, json=li, headers=HEADERS).status_code == 204


def test_条文要重新同意时_登录和每条查询都拒(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from modules.governance import signup

    monkeypatch.setattr(execution, "pin_sql_snapshots", lambda s, artifact: None)
    token, token_id = _token(env, "zhang")
    body = {
        "tenant": TENANT,
        "actor": env.users["zhang"].id,
        "artifact": "art-1",
        "credential": token_id,
    }
    assert client.post(SESSION, json=body, headers=HEADERS).status_code == 204
    monkeypatch.setattr(signup, "reconsent_required", lambda session, user_id: True)
    refused = client.post(SESSION, json=body, headers=HEADERS)
    assert refused.status_code == 403
    assert refused.json()["error"]["params"]["reason"] == "legal_reconsent_required"
    login = client.post(AUTH, json={"user": "m", "password": token}, headers=HEADERS)
    assert login.status_code == 403, login.text


def test_登录只认生产的模型_命名环境的实例编号找不到(
    env: Env, client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from sqlalchemy import select

    from db.models import SemanticModel

    instance = f"m_{env.tag}__0123abcd"
    env.s.add(
        SemanticModel(
            id=instance,
            tenant_id=TENANT,
            space_id=env.space.id,
            environment_id=str(uuid4()),
            draft={},
            revision=1,
        )
    )
    env.s.flush()
    seen: list[object] = []

    def resolved(session, model_id):
        seen.append(session.info.get("environment", "missing"))
        found = session.scalar(select(SemanticModel.id).where(SemanticModel.id == model_id))
        if found is None:
            raise NotFoundError("模型不存在或不可访问")
        return {"kind": "cube-query"}, "art-1"

    monkeypatch.setattr(execution, "sql_connection_context", resolved)
    token, _ = _token(env, "zhang")
    refused = client.post(AUTH, json={"user": instance, "password": token}, headers=HEADERS)
    assert refused.status_code == 404, refused.text
    assert seen == [None]
