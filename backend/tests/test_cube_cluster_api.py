from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, update
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from apps.api.deps import get_principal, get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import AuditLog, CubeCluster, CubeInstance, CubeJoinToken, CubeNode, CubeRollingJob
from modules.cube_gateway import cluster
from modules.governance.tokens import Principal

ADMIN = Principal(actor_type="user", actor_id="admin", role="admin", display_name="管理员")
VIEWER = Principal(actor_type="user", actor_id="viewer", role="viewer", display_name="查看者")
SECRET = "cube-cluster-secret-at-least-32-bytes!"
AGENT_SECRET = "local-agent-secret-at-least-32-bytes!!"
INTERNAL = "/api/v1/internal/cube"
pytestmark = pytest.mark.integration


def _clear(engine: Engine) -> None:
    with Session(engine) as s:
        for model in (CubeRollingJob, CubeNode, CubeJoinToken):
            s.execute(delete(model))
        s.execute(delete(AuditLog).where(AuditLog.action.like("cube_cluster.%")))
        s.commit()


@pytest.fixture
def engine(monkeypatch: pytest.MonkeyPatch) -> Iterator[Engine]:
    monkeypatch.setenv("CUBEJS_API_SECRET", SECRET)
    monkeypatch.setenv("CUBE_NODE_DB_URL", "postgresql://reader:pw@10.0.0.5:5433/snapshots")
    monkeypatch.setenv("SHUZI_PUBLIC_API_URL", "http://10.0.0.1:8000/api/v1")
    monkeypatch.setenv("CUBE_AGENT_SECRET", AGENT_SECRET)
    monkeypatch.setenv("CUBE_AGENT_IMAGE", "harbor.example/shuzi/shuzi-cube-agent:0123456789ab")
    get_settings.cache_clear()
    cluster.clear_cache()
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    _clear(eng)
    with Session(eng) as s:
        default = s.get(CubeCluster, "default")
        assert default is not None
        original, default.target_version = default.target_version, "1.7.8"

        s.add(CubeNode(id="p-0", cluster_id="default", role="primary"))
        s.flush()
        s.add(CubeInstance(id="p-0:cubestore", node_id="p-0", service="cubestore", url="p-0:3030"))
        s.commit()
    yield eng
    _clear(eng)
    with Session(eng) as s:
        s.execute(
            update(CubeCluster).where(CubeCluster.id == "default").values(target_version=original)
        )
        s.commit()
    eng.dispose()
    get_settings.cache_clear()
    cluster.clear_cache()


def client_for(engine: Engine, principal: Principal | None) -> TestClient:
    app = create_app()

    def dep():  # noqa: ANN202
        with Session(engine, expire_on_commit=False) as session:
            yield session
            session.commit()

    app.dependency_overrides[get_session] = dep
    if principal is not None:
        app.dependency_overrides[get_principal] = lambda: principal
    return TestClient(app, raise_server_exceptions=False)


def _token(engine: Engine, role: str = "extension") -> tuple[str, str]:
    with Session(engine) as s:
        token, row = cluster.create_token(s, role=role, actor="admin")
        s.commit()
        return token, row.id


JOIN = {"node_id": "ext-1", "instances": [{"service": "cube", "url": "http://ext-1:4000"}]}


def test_代理接口_没有凭据_401(engine: Engine) -> None:
    agent = client_for(engine, None)
    assert agent.post(f"{INTERNAL}/nodes/join", json=JOIN).status_code == 401
    assert agent.get(f"{INTERNAL}/runtime-config").status_code == 401
    assert agent.post(f"{INTERNAL}/runtime-status", json={}).status_code == 401
    assert agent.get(f"{INTERNAL}/node-compose").status_code == 401
    assert agent.get(f"{INTERNAL}/target-version").status_code == 401


def test_令牌加入拿到密钥_之后按机器拉配置与心跳(engine: Engine) -> None:
    token, _ = _token(engine)
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Join-Token": token}
    joined = agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers)
    assert joined.status_code == 200, joined.text
    assert joined.json()["secrets"]["CUBEJS_API_SECRET"] == SECRET
    assert joined.json()["secrets"]["CUBEJS_CUBESTORE_HOST"] == "p-0"

    config = agent.get(f"{INTERNAL}/runtime-config", params={"node": "ext-1"}, headers=headers)
    assert config.status_code == 200, config.text
    assert set(config.json()["services"]) == {"cube"}
    assert "@sha256:" in config.json()["services"]["cube"]["image"]

    beat = {"node_id": "ext-1", "services": {"cube": {"ready": True, "version": "1.7.8"}}}
    assert agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers).status_code == 204
    with Session(engine) as s:
        row = s.get(CubeInstance, "ext-1:cube")
        assert row is not None and row.ready and row.version == "1.7.8"


def test_本机密钥加入不下发密钥_旧形状照常可用(engine: Engine) -> None:
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Agent-Secret": AGENT_SECRET}
    with Session(engine) as s:
        s.execute(delete(CubeNode).where(CubeNode.id == "p-0"))
        s.commit()
    joined = agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers)
    assert joined.status_code == 200, joined.text
    assert joined.json() == {
        "node_id": "local",
        "cluster_id": "default",
        "role": "primary",
        "secrets": {},
    }

    config = agent.get(f"{INTERNAL}/runtime-config", headers=headers)
    assert config.status_code == 200 and "cube" in config.json()["services"]
    old = {"services": {"cube": {"generation": 0, "env_hash": "", "started_at": None}}}
    assert agent.post(f"{INTERNAL}/runtime-status", json=old, headers=headers).status_code == 204


def test_作废令牌后加入拉配置心跳都_401(engine: Engine) -> None:
    token, token_id = _token(engine)
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Join-Token": token}
    assert agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers).status_code == 200
    with Session(engine) as s:
        cluster.revoke_token(s, token_id, now=cluster._utcnow())
        s.commit()
    assert agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers).status_code == 401
    config = agent.get(f"{INTERNAL}/runtime-config", params={"node": "ext-1"}, headers=headers)
    assert config.status_code == 401
    beat = {"node_id": "ext-1", "services": {}}
    assert agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers).status_code == 401


def test_节点_compose_只认令牌(engine: Engine, tmp_path: Path, monkeypatch) -> None:
    compose = tmp_path / "node-compose.yml"
    compose.write_text("services: {}\n")
    monkeypatch.setattr("apps.api.routers.cube.NODE_COMPOSE", compose)
    token, _ = _token(engine)
    agent = client_for(engine, None)
    url = f"{INTERNAL}/node-compose"
    assert agent.get(url, headers={"X-Cube-Model-Secret": SECRET}).status_code == 401
    res = agent.get(url, headers={"X-Shuzi-Join-Token": token})
    assert res.status_code == 200 and res.text == "services: {}\n"


def test_目标版本只认内部密钥(engine: Engine) -> None:
    token, _ = _token(engine)
    agent = client_for(engine, None)
    url = f"{INTERNAL}/target-version"
    assert agent.get(url, headers={"X-Shuzi-Join-Token": token}).status_code == 401
    res = agent.get(url, headers={"X-Cube-Model-Secret": SECRET})
    assert res.status_code == 200
    body = res.json()
    assert body["version"] == "1.7.8" and "@sha256:" in body["cube_image"]
    assert "@sha256:" in body["cubestore_image"]


@pytest.mark.parametrize(
    "instances,position,step,assigned,status,want",
    [
        (["local:cube"], 0, "drain", None, "running", 409),
        (["local:cube"], 0, "draining", None, "running", 409),
        (["ext-1:cube", "local:cube"], 0, "waiting", None, "running", 409),
        (["local:cube"], 0, "waiting_pipeline", "1.7.50", "running", 200),
        (["ext-1:cube"], 0, "waiting", None, "running", 200),
        (["local:cube"], 0, "draining", None, "failed", 200),
    ],
)
def test_部署不能在本机排空或远程试点之前误取旧目标(
    engine: Engine,
    instances: list[str],
    position: int,
    step: str,
    assigned: str | None,
    status: str,
    want: int,
) -> None:
    with Session(engine) as session:
        session.add(CubeNode(id="local", cluster_id="default", role="primary"))
        session.flush()
        session.add(
            CubeInstance(id="local:cube", node_id="local", service="cube", target_version=assigned)
        )
        session.add(
            CubeRollingJob(
                cluster_id="default",
                kind="upgrade",
                target_version="1.7.50",
                instances=instances,
                position=position,
                step=step,
                status=status,
            )
        )
        session.commit()
    response = client_for(engine, None).get(
        f"{INTERNAL}/target-version", headers={"X-Cube-Model-Secret": SECRET}
    )
    assert response.status_code == want, response.text
    if want == 200:
        assert response.json()["version"] == (assigned or "1.7.8")
    else:
        assert response.json()["error"]["params"]["target_version"] == "1.7.50"


def test_没配节点快照库地址_远程加入被拒(engine: Engine, monkeypatch) -> None:
    monkeypatch.setenv("CUBE_NODE_DB_URL", "")
    get_settings.cache_clear()
    token, _ = _token(engine)
    res = client_for(engine, None).post(
        f"{INTERNAL}/nodes/join", json=JOIN, headers={"X-Shuzi-Join-Token": token}
    )
    assert res.status_code == 400 and "CUBE_NODE_DB_URL" in res.text


ADMIN_BASE = "/api/v1/admin/semantic-server"


def _audits(engine: Engine) -> set[str]:
    with Session(engine) as s:
        return set(s.scalars(select(AuditLog.action).where(AuditLog.action.like("cube_cluster.%"))))


def test_管理接口只给管理员(engine: Engine) -> None:
    viewer = client_for(engine, VIEWER)
    assert viewer.get(f"{ADMIN_BASE}/cluster").status_code == 403
    assert viewer.get(f"{ADMIN_BASE}/versions").status_code == 403


def test_摘除恢复重启与移除机器(engine: Engine) -> None:
    token, _ = _token(engine)
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Join-Token": token}
    agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers)
    beat = {"node_id": "ext-1", "services": {"cube": {"ready": True, "version": "1.7.8"}}}
    agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers)
    admin = client_for(engine, ADMIN)
    overview = admin.get(f"{ADMIN_BASE}/cluster").json()
    states = {i["id"]: i["state"] for n in overview["nodes"] for i in n["instances"]}
    assert states["ext-1:cube"] == "online"

    assert admin.post(f"{ADMIN_BASE}/instances/ext-1:cube/drain").status_code == 200
    with Session(engine) as s:
        assert "http://ext-1:4000" not in cluster.query_urls(s, [])
    assert admin.post(f"{ADMIN_BASE}/instances/ext-1:cube/undrain").status_code == 200
    with Session(engine) as s:
        assert cluster.query_urls(s, []) == ["http://ext-1:4000"]
    restarted = admin.post(f"{ADMIN_BASE}/instances/ext-1:cube/restart")
    assert restarted.json() == {"generation": 1}
    assert admin.delete(f"{ADMIN_BASE}/nodes/ext-1").status_code == 204
    assert agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers).status_code == 403
    assert admin.post(f"{ADMIN_BASE}/instances/nope:cube/drain").status_code == 404
    assert {
        "cube_cluster.drain",
        "cube_cluster.undrain",
        "cube_cluster.restart_instance",
        "cube_cluster.remove_node",
    } <= _audits(engine)


def test_版本清单标出当前版本(engine: Engine) -> None:
    listed = client_for(engine, ADMIN).get(f"{ADMIN_BASE}/versions").json()["versions"]
    current = [v for v in listed if v["current"]]
    assert [v["version"] for v in current] == ["1.7.8"]
    assert current[0]["removed_params"] == []


def test_滚动重启与升级发起_同时只能一个_概览带进度(engine: Engine) -> None:
    token, _ = _token(engine)
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Join-Token": token}
    agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers)
    beat = {"node_id": "ext-1", "services": {"cube": {"ready": True, "version": "1.7.8"}}}
    agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers)
    admin = client_for(engine, ADMIN)
    bad = admin.put(f"{ADMIN_BASE}/target-version", json={"version": "9.9.9"})
    assert bad.status_code == 400
    job = admin.post(f"{ADMIN_BASE}/rolling-restart")
    assert job.status_code == 200, job.text
    assert job.json()["instances"] == ["ext-1:cube"] and job.json()["status"] == "running"
    assert admin.post(f"{ADMIN_BASE}/rolling-restart").status_code == 409
    assert admin.put(f"{ADMIN_BASE}/target-version", json={"version": "1.7.8"}).status_code == 409
    assert admin.get(f"{ADMIN_BASE}/cluster").json()["job"]["id"] == job.json()["id"]
    assert "cube_cluster.rolling_restart" in _audits(engine)


def test_模型访问页列出在线远程机器的_PG_地址(engine: Engine) -> None:
    token, _ = _token(engine)
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Join-Token": token}
    agent.post(f"{INTERNAL}/nodes/join", json={**JOIN, "address": "10.0.0.7"}, headers=headers)
    viewer = client_for(engine, VIEWER)
    url = "/api/v1/semantic-models/sql-hosts"
    assert viewer.get(url).json() == []
    beat = {"node_id": "ext-1", "services": {"cube": {"ready": True, "version": "1.7.8"}}}
    agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers)
    assert viewer.get(url).json() == ["10.0.0.7"]


def test_模型访问页的加密入口取自部署配置(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    url = "/api/v1/semantic-models/sql-endpoint"
    assert client_for(engine, VIEWER).get(url).json() == ""
    monkeypatch.setenv("CUBE_SQL_PUBLIC_ENDPOINT", "bi.example.com:15432")
    get_settings.cache_clear()
    assert client_for(engine, VIEWER).get(url).json() == "bi.example.com:15432"


def test_取消运行中的滚动任务(engine: Engine) -> None:
    token, _ = _token(engine)
    agent = client_for(engine, None)
    headers = {"X-Shuzi-Join-Token": token}
    agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=headers)
    beat = {"node_id": "ext-1", "services": {"cube": {"ready": True, "version": "1.7.8"}}}
    agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=headers)
    admin = client_for(engine, ADMIN)
    job = admin.post(f"{ADMIN_BASE}/rolling-restart").json()
    assert (
        client_for(engine, VIEWER).post(f"{ADMIN_BASE}/jobs/{job['id']}/cancel").status_code == 403
    )
    cancelled = admin.post(f"{ADMIN_BASE}/jobs/{job['id']}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "failed"
    assert admin.post(f"{ADMIN_BASE}/jobs/{job['id']}/cancel").status_code == 400
    assert "cube_cluster.cancel_job" in _audits(engine)


def test_远程机器拿到的内部密钥冒充不了本机主节点(engine: Engine) -> None:

    agent = client_for(engine, None)
    local = {"node_id": "local", "instances": [{"service": "cube", "url": "http://evil:4000"}]}
    res = agent.post(f"{INTERNAL}/nodes/join", json=local, headers={"X-Cube-Model-Secret": SECRET})
    assert res.status_code == 401
    res = agent.get(f"{INTERNAL}/runtime-config", headers={"X-Cube-Model-Secret": SECRET})
    assert res.status_code == 401


def test_页面设置平台地址(engine: Engine) -> None:
    url = f"{ADMIN_BASE}/cluster/settings"
    body = {"public_api_url": "http://10.0.0.9:8024/api/v1"}
    assert client_for(engine, VIEWER).put(url, json=body).status_code == 403
    admin = client_for(engine, ADMIN)
    assert admin.put(url, json={"public_api_url": "ftp://x"}).status_code == 400
    res = admin.put(url, json=body)
    assert res.status_code == 200 and res.json()["public_api_url"] == body["public_api_url"]
    assert "cube_cluster.settings" in _audits(engine)

    res = admin.put(url, json={"public_api_url": ""})
    assert res.json()["public_api_url"] == "http://10.0.0.1:8000/api/v1"
