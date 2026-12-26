from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, delete, update
from sqlalchemy.orm import Session

from contracts.cube_cluster import NodeHeartbeat, NodeJoin
from contracts.errors import ForbiddenError, InvalidRequestError, UnauthenticatedError
from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeJoinToken, CubeNode, CubeRollingJob
from modules.cube_gateway import cluster, versions

pytestmark = pytest.mark.integration

NOW = datetime(2026, 10, 10, 12, 0, tzinfo=timezone.utc)
NODE_DB = "postgresql://reader:pw@10.0.0.5:5433/snapshots"
FALLBACK = ["http://fallback:4000"]


@pytest.fixture
def session(monkeypatch):
    settings = get_settings().model_copy(
        update={
            "cube_api_secret": "s" * 40,
            "cube_node_db_url": NODE_DB,
            "public_api_url": "http://10.0.0.1:8000/api/v1",
            "cube_urls_raw": "http://fallback:4000",
            "cube_agent_secret": "a" * 40,
            "cube_agent_image": "harbor.example/shuzi/shuzi-cube-agent:0123456789ab",
        }
    )
    monkeypatch.setattr(cluster, "get_settings", lambda: settings)
    cluster.clear_cache()
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            for model in (CubeRollingJob, CubeNode, CubeJoinToken):
                db.execute(delete(model))

            db.execute(
                update(CubeCluster)
                .where(CubeCluster.id == "default")
                .values(target_version="1.7.8")
            )

            db.add(CubeNode(id="p-0", cluster_id="default", role="primary", last_seen_at=NOW))
            db.flush()
            db.add(
                CubeInstance(id="p-0:cubestore", node_id="p-0", service="cubestore", url="p-0:3030")
            )
            db.flush()
            yield db
        transaction.rollback()
    engine.dispose()
    cluster.clear_cache()


def _join(db: Session, role: str, node_id: str, *services: str, now: datetime = NOW):
    token, _ = cluster.create_token(db, role=role, actor="admin")
    caller = cluster.authenticate(db, token=token, secret_ok=False, now=now)
    urls = {"cube": f"http://{node_id}:4000", "cubestore": f"{node_id}:3030"}
    body = NodeJoin(
        node_id=node_id,
        address=node_id,
        instances=[{"service": s, "url": urls.get(s, "")} for s in services],
    )
    return caller, cluster.join(db, caller, body, now=now)


def _beat(db: Session, caller, node_id: str | None, now: datetime = NOW, **cube) -> None:
    report = {"generation": 0, "ready": True, "version": "1.7.8", **cube}
    body = NodeHeartbeat(node_id=node_id, services={"cube": report})
    cluster.record_heartbeat(db, caller, body, now=now)


def test_令牌只存哈希_明文能认证_作废后拒(session: Session) -> None:
    token, row = cluster.create_token(session, role="extension", actor="admin")
    assert token.startswith("sjt_") and token not in row.token_hash
    assert row.prefix == token[:8]
    caller = cluster.authenticate(session, token=token, secret_ok=False, now=NOW)
    assert (caller.role, caller.local, caller.token_id) == ("extension", False, row.id)
    assert session.get(CubeJoinToken, row.id).last_used_at == NOW

    with pytest.raises(UnauthenticatedError):
        cluster.authenticate(session, token="sjt_wrong", secret_ok=False, now=NOW)
    with pytest.raises(UnauthenticatedError):
        cluster.authenticate(session, token=None, secret_ok=False, now=NOW)
    cluster.revoke_token(session, row.id, now=NOW)
    with pytest.raises(UnauthenticatedError):
        cluster.authenticate(session, token=token, secret_ok=False, now=NOW)


def test_扩展节点只能注册_Cube_API(session: Session) -> None:
    with pytest.raises(InvalidRequestError, match="cubestore"):
        _join(session, "extension", "ext-1", "cube", "cubestore")


def test_远程加入下发密钥(session: Session) -> None:
    _, out = _join(session, "extension", "ext-1", "cube")
    assert out.secrets["CUBEJS_API_SECRET"] == "s" * 40
    assert out.secrets["CUBEJS_DB_HOST"] == "10.0.0.5"
    assert out.secrets["CUBEJS_DB_PORT"] == "5433"
    assert out.secrets["CUBEJS_DB_PASS"] == "pw"
    assert out.secrets["CUBEJS_CUBESTORE_HOST"] == "p-0"
    assert out.secrets["CUBEJS_CUBESTORE_PORT"] == "3030"
    assert out.secrets["SHUZI_MODEL_API_URL"] == "http://10.0.0.1:8000/api/v1"


def test_本机代理加入不下发密钥_id_固定为_local(session: Session) -> None:
    session.execute(delete(CubeNode).where(CubeNode.id == "p-0"))
    local = cluster.authenticate(session, token=None, secret_ok=True, now=NOW)
    body = NodeJoin(node_id="whatever", instances=[{"service": "cube", "url": "http://cube:4000"}])
    out = cluster.join(session, local, body, now=NOW)

    assert (out.node_id, out.secrets) == ("local", {})


def test_没配节点快照库地址不能远程加入(session: Session, monkeypatch) -> None:
    bare = cluster.get_settings().model_copy(update={"cube_node_db_url": ""})
    monkeypatch.setattr(cluster, "get_settings", lambda: bare)
    with pytest.raises(InvalidRequestError, match="CUBE_NODE_DB_URL"):
        _join(session, "extension", "ext-1", "cube")


def test_一个集群只有一个主节点(session: Session) -> None:
    with pytest.raises(InvalidRequestError, match="已有主节点 p-0"):
        _join(session, "primary", "p-1", "cube")


def _states(db: Session, now: datetime) -> dict[str, str]:
    overview = cluster.overview(db, now=now)
    return {i.id: i.state for n in overview.nodes for i in n.instances}


def test_四种状态(session: Session) -> None:
    caller, _ = _join(session, "extension", "ext-1", "cube")
    assert _states(session, NOW)["ext-1:cube"] == "joining"
    _beat(session, caller, "ext-1", ready=False)
    assert _states(session, NOW)["ext-1:cube"] == "joining"
    _beat(session, caller, "ext-1")
    assert _states(session, NOW)["ext-1:cube"] == "online"
    _beat(session, caller, "ext-1", ready=False)
    assert _states(session, NOW)["ext-1:cube"] == "offline"
    _beat(session, caller, "ext-1")
    assert _states(session, NOW + timedelta(seconds=31))["ext-1:cube"] == "offline"
    cluster.drain(session, "ext-1:cube", True)
    assert _states(session, NOW)["ext-1:cube"] == "drained"


def test_分流只含在线未摘除_缓存5秒_为空退回_CUBE_URLS(session: Session, monkeypatch) -> None:
    clock = [1000.0]
    monkeypatch.setattr(cluster, "_clock", lambda: clock[0])
    monkeypatch.setattr(cluster, "_utcnow", lambda: NOW)
    assert cluster.query_urls(session, FALLBACK) == ["http://fallback:4000"]

    a, _ = _join(session, "extension", "ext-a", "cube")
    b, _ = _join(session, "extension", "ext-b", "cube")
    _beat(session, a, "ext-a")
    _beat(session, b, "ext-b")

    assert cluster.query_urls(session, FALLBACK) == ["http://fallback:4000"]
    clock[0] += 6
    assert cluster.query_urls(session, FALLBACK) == ["http://ext-a:4000", "http://ext-b:4000"]

    cluster.drain(session, "ext-b:cube", True)
    clock[0] += 6
    assert cluster.query_urls(session, FALLBACK) == ["http://ext-a:4000"]
    assert cluster.instance_version(session, "http://ext-a:4000") == "1.7.8"

    assert cluster.instance_version(session, "http://fallback:4000") == "1.7.8"


def test_作废令牌的机器退出分流且心跳被拒(session: Session, monkeypatch) -> None:
    monkeypatch.setattr(cluster, "_utcnow", lambda: NOW)
    caller, _ = _join(session, "extension", "ext-a", "cube")
    _beat(session, caller, "ext-a")
    assert cluster.query_urls(session, FALLBACK) == ["http://ext-a:4000"]
    cluster.revoke_token(session, caller.token_id, now=NOW)
    cluster.clear_cache()
    assert cluster.query_urls(session, FALLBACK) == ["http://fallback:4000"]


def test_移除机器后心跳与拉配置被拒(session: Session) -> None:
    caller, _ = _join(session, "extension", "ext-a", "cube")
    cluster.remove_node(session, "ext-a")
    with pytest.raises(ForbiddenError):
        _beat(session, caller, "ext-a")
    with pytest.raises(ForbiddenError):
        cluster.node_runtime(session, caller, "ext-a")
    with pytest.raises(ForbiddenError):
        _join(session, "extension", "ext-a", "cube")


def test_令牌只能管自己加入的机器(session: Session) -> None:
    _join(session, "extension", "ext-a", "cube")
    other, _ = _join(session, "extension", "ext-b", "cube")
    with pytest.raises(ForbiddenError):
        cluster.node_runtime(session, other, "ext-a")


def test_拉配置带期望镜像_重启单个实例(session: Session) -> None:
    caller, _ = _join(session, "extension", "ext-a", "cube")
    runtime = cluster.node_runtime(session, caller, "ext-a")
    assert set(runtime.services) == {"cube"}
    cube = runtime.services["cube"]
    assert cube.version == "1.7.8" and "@sha256:" in cube.image
    assert cube.generation == 0
    assert cluster.restart_instance(session, "ext-a:cube") == 1
    assert cluster.node_runtime(session, caller, "ext-a").services["cube"].generation == 1


def test_概览标出版本不一致(session: Session) -> None:
    a, _ = _join(session, "extension", "ext-a", "cube")
    b, _ = _join(session, "extension", "ext-b", "cube")
    _beat(session, a, "ext-a")
    _beat(session, b, "ext-b")
    assert not cluster.overview(session, now=NOW).version_mismatch
    _beat(session, b, "ext-b", version="1.8.0")
    overview = cluster.overview(session, now=NOW)
    assert overview.version_mismatch
    flags = {i.id: i.version_mismatch for n in overview.nodes for i in n.instances}
    assert flags == {"p-0:cubestore": False, "ext-a:cube": False, "ext-b:cube": True}


def test_本机旧代理回报记到_local(session: Session) -> None:
    local = cluster.authenticate(session, token=None, secret_ok=True, now=NOW)
    body = NodeHeartbeat(services={"cubestore": {"generation": 2, "env_hash": "ab"}})
    cluster.record_heartbeat(session, local, body, now=NOW)
    row = session.get(CubeInstance, "local:cubestore")
    assert row is not None and row.running_generation == 2
    assert session.get(CubeNode, "local").last_seen_at == NOW


def test_服务挂了代理还在_实例回报过期就退出分流(session: Session, monkeypatch) -> None:

    caller, _ = _join(session, "extension", "ext-a", "cube")
    _beat(session, caller, "ext-a")
    later = NOW + timedelta(seconds=40)

    cluster.record_heartbeat(session, caller, NodeHeartbeat(node_id="ext-a"), now=later)
    monkeypatch.setattr(cluster, "_utcnow", lambda: later)
    assert cluster.query_urls(session, FALLBACK) == FALLBACK
    assert _states(session, later)["ext-a:cube"] == "offline"


def test_别的有效令牌接管不了已加入的机器(session: Session) -> None:

    _join(session, "extension", "ext-a", "cube")
    with pytest.raises(ForbiddenError, match="另一个"):
        _join(session, "extension", "ext-a", "cube")

    old = session.get(CubeNode, "ext-a").token_id
    cluster.revoke_token(session, old, now=NOW)
    _join(session, "extension", "ext-a", "cube")


def test_Cube_API_地址只能是_http(session: Session) -> None:
    from pydantic import ValidationError

    for url in ("file:///etc/passwd", "gopher://x:4000", "ext-a:4000"):
        with pytest.raises(ValidationError):
            NodeJoin(node_id="ext-a", instances=[{"service": "cube", "url": url}])
    NodeJoin(node_id="ext-a", instances=[{"service": "cube", "url": "https://ext-a:4000"}])
    NodeJoin(node_id="ext-a", instances=[{"service": "cubestore", "url": "ext-a:3030"}])


def test_远程机器的_cube_js_和本机不一致就退出分流(session: Session, monkeypatch) -> None:

    monkeypatch.setattr(cluster, "_utcnow", lambda: NOW)
    session.get(CubeNode, "p-0").removed = True
    local = cluster.authenticate(session, token=None, secret_ok=True, now=NOW)
    cluster.join(
        session,
        local,
        NodeJoin(
            node_id="x",
            instances=[
                {"service": "cube", "url": "http://local:4000"},
                {"service": "cubestore", "url": "local:3030"},
            ],
        ),
        now=NOW,
    )
    report = {"generation": 0, "ready": True, "version": "1.7.8"}
    beat = NodeHeartbeat(cube_js="a" * 64, services={"cube": report})
    cluster.record_heartbeat(session, local, beat, now=NOW)
    caller, _ = _join(session, "extension", "ext-a", "cube")
    body = NodeHeartbeat(node_id="ext-a", cube_js="b" * 64, services={"cube": report})
    cluster.record_heartbeat(session, caller, body, now=NOW)
    assert cluster.query_urls(session, FALLBACK) == ["http://local:4000"]
    flags = {n.id: n.cube_js_mismatch for n in cluster.overview(session, now=NOW).nodes}
    assert flags == {"local": False, "ext-a": True}

    body = NodeHeartbeat(node_id="ext-a", cube_js="a" * 64, services={"cube": report})
    cluster.record_heartbeat(session, caller, body, now=NOW)
    cluster.clear_cache()
    assert cluster.query_urls(session, FALLBACK) == ["http://ext-a:4000", "http://local:4000"]


def test_配了镜像站_下发的镜像与加入命令都走它(session: Session, monkeypatch) -> None:

    mirrored = cluster.get_settings().model_copy(update={"cube_image_mirror": "docker.1ms.run"})
    monkeypatch.setattr(cluster, "get_settings", lambda: mirrored)
    caller, _ = _join(session, "extension", "ext-a", "cube")
    image = cluster.node_runtime(session, caller, "ext-a").services["cube"].image
    assert image == "docker.1ms.run/" + versions.get("1.7.8").cube_image
    target = cluster.target_version(session)
    assert target.cubestore_image == "docker.1ms.run/" + versions.get("1.7.8").cubestore_image
    assert "CUBE_IMAGE_MIRROR=docker.1ms.run " in cluster.join_command(session, "extension", "t")


def test_配置代理镜像来自平台_没有就不能添加远程机器(session: Session, monkeypatch) -> None:

    base = {"public_api_url": "http://10.0.0.9:8024/api/v1"}
    without = cluster.get_settings().model_copy(update={**base, "cube_agent_image": ""})
    monkeypatch.setattr(cluster, "get_settings", lambda: without)
    with pytest.raises(InvalidRequestError, match="CUBE_AGENT_IMAGE"):
        cluster.remote_ready(session)
    image = "10.0.0.56:8045/shuzi/shuzi-cube-agent:0123456789ab"
    configured = without.model_copy(update={"cube_agent_image": image})
    monkeypatch.setattr(cluster, "get_settings", lambda: configured)
    cluster.remote_ready(session)
    assert f"SHUZI_AGENT_IMAGE={image} " in cluster.join_command(session, "extension", "t")


def test_平台地址可在页面上设置_优先于环境变量(session: Session, monkeypatch) -> None:
    bare = cluster.get_settings().model_copy(
        update={"public_api_url": "", "cube_agent_image": "harbor.example/shuzi/shuzi-cube-agent:x"}
    )
    monkeypatch.setattr(cluster, "get_settings", lambda: bare)
    with pytest.raises(InvalidRequestError, match="平台地址"):
        cluster.remote_ready(session)
    with pytest.raises(InvalidRequestError):
        cluster.set_public_api_url(session, "ftp://x")
    cluster.set_public_api_url(session, "http://10.0.0.9:8024/api/v1/")
    cluster.remote_ready(session)
    _, out = _join(session, "extension", "ext-a", "cube")
    assert out.secrets["SHUZI_MODEL_API_URL"] == "http://10.0.0.9:8024/api/v1"
    assert "http://10.0.0.9:8024/api/v1/internal/cube/node-compose" in cluster.join_command(
        session, "extension", "t"
    )
    assert cluster.overview(session, now=NOW).public_api_url == "http://10.0.0.9:8024/api/v1"
