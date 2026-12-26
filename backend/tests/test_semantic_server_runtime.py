from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session

from contracts.cube_cluster import NodeHeartbeat
from contracts.errors import ConflictError, InvalidRequestError
from contracts.semantic_server import SERVICES, DefaultChange, SemanticServerSave
from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeNode, CubeRelease, SystemSemanticServer
from modules.cube_gateway import cluster, runtime_config, versions

NOW = datetime(2026, 10, 9, 12, 0, tzinfo=timezone.utc)


def test_cube_的_env_带上快照库连接参数并补连接池() -> None:
    env = runtime_config.render_env({"pg": {"work_mem": "64MB", "jit": "off"}}, "cube")

    assert env == {"SHUZI_PG_OPTIONS": "-c jit=off -c work_mem=64MB"}
    assert runtime_config.render_env({}, "cube") == {}
    env = runtime_config.render_env({"cube": {"CUBEJS_CONCURRENCY": "12"}}, "cube")
    assert env == {"CUBEJS_CONCURRENCY": "12", "CUBEJS_DB_MAX_POOL": "12"}
    env = runtime_config.render_env({"cube": {"CUBEJS_DB_MAX_POOL": "20"}}, "cube")
    assert env["CUBEJS_DB_MAX_POOL"] == "20"


def test_各服务只拿自己那组_平台组不进任何_env() -> None:
    values = {
        "cube": {"CUBEJS_LOG_LEVEL": "info"},
        "cube-refresh-worker": {"CUBEJS_LOG_LEVEL": "trace"},
        "pg": {"enable_mergejoin": "off"},
        "cubestore": {"CUBESTORE_LOG_LEVEL": "debug"},
        "platform": {"cube_timeout_seconds": "90"},
    }
    worker = runtime_config.render_env(values, "cube-refresh-worker")
    assert worker == {"CUBEJS_LOG_LEVEL": "trace", "SHUZI_PG_OPTIONS": "-c enable_mergejoin=off"}
    assert runtime_config.render_env(values, "cubestore") == {"CUBESTORE_LOG_LEVEL": "debug"}
    assert runtime_config.render_env({}, "cubestore") == {}
    for service in ("cube", "cube-refresh-worker", "cubestore"):
        assert "cube_timeout_seconds" not in runtime_config.render_env(values, service)


def test_摘要只取决于内容() -> None:
    a = runtime_config.env_hash({"A": "1", "B": "2"})
    assert a == runtime_config.env_hash({"B": "2", "A": "1"})
    assert a != runtime_config.env_hash({"A": "1", "B": "3"})
    assert len(a) == 16


@pytest.fixture
def session():
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            db.execute(delete(SystemSemanticServer))
            db.execute(delete(CubeNode).where(CubeNode.id == "local"))
            yield db
        transaction.rollback()
    engine.dispose()


@pytest.mark.integration
def test_保存要带对修订号(session: Session) -> None:
    out = runtime_config.save(
        session,
        SemanticServerSave(values={"cube": {"CUBEJS_CONCURRENCY": "6"}}, expected_revision=0),
        actor="admin",
    )
    assert out.revision == 1
    assert out.values == {"cube": {"CUBEJS_CONCURRENCY": "6"}}
    assert runtime_config.get(session).values == {"cube": {"CUBEJS_CONCURRENCY": "6"}}
    with pytest.raises(ConflictError):
        runtime_config.save(session, SemanticServerSave(values={}, expected_revision=0), actor="b")


@pytest.mark.integration
def test_重启号逐服务递增(session: Session) -> None:

    assert cluster.request_restart(session, ["cube"]) == {"cube": 0}
    services = {s: {} for s in ("cube", "cube-refresh-worker", "cubestore")}
    cluster.record_heartbeat(session, cluster.LOCAL, NodeHeartbeat(services=services), now=NOW)
    assert cluster.request_restart(session, ["cube"]) == {"cube": 1}
    assert cluster.request_restart(session, ["cube", "cubestore"]) == {
        "cube": 2,
        "cubestore": 1,
    }
    config = cluster.node_runtime(session, cluster.LOCAL)
    assert config.services["cube"].generation == 2
    assert config.services["cube-refresh-worker"].generation == 0
    assert config.services["cubestore"].generation == 1


@pytest.mark.integration
def test_状态_首次安装不待重启_改了才待重启(session: Session) -> None:
    config = cluster.node_runtime(session, cluster.LOCAL)
    report = NodeHeartbeat(
        services={
            service: {"generation": 0, "env_hash": item.env_hash, "started_at": NOW}
            for service, item in config.services.items()
        }
    )
    cluster.record_heartbeat(session, cluster.LOCAL, report, now=NOW)
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert set(status) == {"cube", "cube-refresh-worker", "cubestore", "cube-agent"}
    assert all(s.online for s in status.values())
    assert not any(s.pending_restart for s in status.values())

    runtime_config.save(
        session,
        SemanticServerSave(values={"cube": {"CUBEJS_LOG_LEVEL": "info"}}, expected_revision=0),
        actor="admin",
    )
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert status["cube"].pending_restart
    assert not status["cubestore"].pending_restart
    assert not status["cube-refresh-worker"].pending_restart


@pytest.mark.integration
def test_状态_回退默认算待重启_超过30秒没回报算离线(session: Session) -> None:
    config = cluster.node_runtime(session, cluster.LOCAL)
    cluster.record_heartbeat(
        session,
        cluster.LOCAL,
        NodeHeartbeat(
            services={
                "cube": {
                    "generation": 0,
                    "env_hash": config.services["cube"].env_hash,
                    "started_at": NOW,
                    "fallback": True,
                }
            }
        ),
        now=NOW,
    )
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert status["cube"].pending_restart and status["cube"].fallback
    assert not status["cubestore"].online and status["cubestore"].running_generation is None
    later = {
        s.service: s
        for s in runtime_config.status(session, now=NOW + timedelta(seconds=31)).services
    }
    assert not later["cube"].online and not later["cube-agent"].online


@pytest.mark.integration
def test_平台侧超时读库_没设回退(session: Session) -> None:
    assert runtime_config.platform_timeout(session, 60) == 60
    runtime_config.save(
        session,
        SemanticServerSave(
            values={"platform": {"cube_timeout_seconds": "90"}}, expected_revision=0
        ),
        actor="admin",
    )
    assert runtime_config.platform_timeout(session, 60) == 90


@pytest.mark.integration
def test_状态_没读到_env_文件启动且应有参数为空_不算待重启(session: Session) -> None:

    cluster.record_heartbeat(
        session,
        cluster.LOCAL,
        NodeHeartbeat(services={"cubestore": {"generation": 0, "env_hash": "", "started_at": NOW}}),
        now=NOW,
    )
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert not status["cubestore"].pending_restart
    runtime_config.save(
        session,
        SemanticServerSave(
            values={"cubestore": {"CUBESTORE_LOG_LEVEL": "info"}}, expected_revision=0
        ),
        actor="admin",
    )
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert status["cubestore"].pending_restart


@pytest.mark.integration
def test_状态_Cube_API_要就绪探测通过才算在线(session: Session) -> None:

    config = cluster.node_runtime(session, cluster.LOCAL)
    cluster.record_heartbeat(
        session,
        cluster.LOCAL,
        NodeHeartbeat(
            services={
                "cube": {"generation": 0, "env_hash": config.services["cube"].env_hash},
                "cubestore": {"generation": 0, "env_hash": config.services["cubestore"].env_hash},
            }
        ),
        now=NOW,
    )
    starting = {
        s.service: s for s in runtime_config.status(session, now=NOW, cube_ready=False).services
    }
    assert not starting["cube"].online
    assert starting["cubestore"].online
    ready = {
        s.service: s for s in runtime_config.status(session, now=NOW, cube_ready=True).services
    }
    assert ready["cube"].online


@pytest.mark.integration
def test_状态_首次部署_Cube_API_没读到_env_也不算待重启(session: Session) -> None:

    cluster.record_heartbeat(
        session,
        cluster.LOCAL,
        NodeHeartbeat(services={"cube": {"generation": 0, "env_hash": "", "started_at": NOW}}),
        now=NOW,
    )
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert not status["cube"].pending_restart


@pytest.mark.integration
def test_库里存着目录外或已不合法的键_不下发_单列为不适用(session: Session) -> None:

    session.add(
        SystemSemanticServer(
            id=1,
            settings={
                "cube": {"CUBEJS_CONCURRENCY": "6", "CUBEJS_ROLLUP_ONLY": "true"},
                "pg": {"work_mem": "999GB"},
                "gone": {"X": "1"},
            },
        )
    )
    session.flush()
    out = runtime_config.get(session)
    assert out.values == {"cube": {"CUBEJS_CONCURRENCY": "6"}}
    assert out.inactive == {
        "cube": {"CUBEJS_ROLLUP_ONLY": "true"},
        "pg": {"work_mem": "999GB"},
        "gone": {"X": "1"},
    }
    env = cluster.node_runtime(session, cluster.LOCAL).services["cube"].env
    assert env == {"CUBEJS_CONCURRENCY": "6", "CUBEJS_DB_MAX_POOL": "6"}


IMAGES = {
    "cube_image": "cubejs/cube:v1@sha256:" + "0" * 64,
    "cubestore_image": "cubejs/cubestore:v1@sha256:" + "0" * 64,
}


@pytest.fixture
def upgraded(monkeypatch: pytest.MonkeyPatch):

    new = {
        "group": "cube",
        "key": "CUBEJS_NEW",
        "kind": "int",
        "minimum": 1,
        "maximum": 9,
        "description": {"zh": "新参数", "en": "New"},
    }
    listed = (
        versions.Version.model_validate({**IMAGES, "version": "1.7.8", "status": "stable"}),
        versions.Version.model_validate(
            {
                **IMAGES,
                "version": "1.7.50",
                "status": "trial",
                "params": {
                    "add": [new],
                    "remove": ["cube.CUBESQL_STREAM_MODE"],
                    "rename": {"cube.CUBEJS_MAX_SESSIONS": "CUBEJS_SQL_SESSIONS"},
                },
            }
        ),
    )
    monkeypatch.setattr(versions, "load", lambda: listed)
    versions.catalog.cache_clear()
    yield
    versions.catalog.cache_clear()


def _target(session: Session, version: str) -> None:
    session.get(CubeCluster, "default").target_version = version
    session.flush()


def _settings(session: Session, settings: dict) -> None:
    session.add(SystemSemanticServer(id=1, settings=settings))
    session.flush()


@pytest.mark.integration
def test_滚动升级途中按各实例的版本下发_各按各的比对待重启(session: Session, upgraded) -> None:

    session.execute(delete(CubeRelease))
    _target(session, "1.7.8")
    _settings(
        session,
        {"cube": {"CUBESQL_STREAM_MODE": "true", "CUBEJS_NEW": "5", "CUBEJS_MAX_SESSIONS": "100"}},
    )
    services = {s: {} for s in SERVICES}
    cluster.record_heartbeat(session, cluster.LOCAL, NodeHeartbeat(services=services), now=NOW)

    session.get(CubeInstance, "local:cube").target_version = "1.7.50"
    session.flush()
    config = cluster.node_runtime(session, cluster.LOCAL)
    assert config.services["cube"].version == "1.7.50"
    assert config.services["cube"].env == {"CUBEJS_NEW": "5", "CUBEJS_SQL_SESSIONS": "100"}
    old = runtime_config.rendered(session, "1.7.8")[1]["cube"]
    assert old == {"CUBESQL_STREAM_MODE": "true", "CUBEJS_MAX_SESSIONS": "100"}

    report = NodeHeartbeat(
        services={
            service: {"generation": 0, "env_hash": item.env_hash, "started_at": NOW}
            for service, item in config.services.items()
        }
    )
    cluster.record_heartbeat(session, cluster.LOCAL, report, now=NOW)
    status = {s.service: s for s in runtime_config.status(session, now=NOW).services}
    assert not any(s.pending_restart for s in status.values())


@pytest.mark.integration
def test_目标版本不适用的值保存后仍在_可以清除_回滚后回来(session: Session, upgraded) -> None:
    session.execute(delete(CubeRelease))
    _target(session, "1.7.50")
    _settings(session, {"cube": {"CUBESQL_STREAM_MODE": "true", "CUBEJS_MAX_SESSIONS": "100"}})
    out = runtime_config.get(session)
    assert out.version == "1.7.50"
    assert out.values == {"cube": {"CUBEJS_SQL_SESSIONS": "100"}}
    assert out.inactive == {"cube": {"CUBESQL_STREAM_MODE": "true"}}
    assert any(p.key == "CUBEJS_NEW" and p.description["en"] == "New" for p in out.catalog)
    with pytest.raises(InvalidRequestError, match="CUBESQL_STREAM_MODE"):
        runtime_config.save(
            session,
            SemanticServerSave(
                values={"cube": {"CUBESQL_STREAM_MODE": "false"}}, expected_revision=0
            ),
            actor="admin",
        )

    out = runtime_config.save(
        session,
        SemanticServerSave(values={"cube": {"CUBEJS_SQL_SESSIONS": "200"}}, expected_revision=0),
        actor="admin",
    )
    assert out.values == {"cube": {"CUBEJS_SQL_SESSIONS": "200"}}
    stored = session.get(SystemSemanticServer, 1).settings

    assert stored == {"cube": {"CUBESQL_STREAM_MODE": "true", "CUBEJS_SQL_SESSIONS": "200"}}

    _target(session, "1.7.8")
    rolled = runtime_config.get(session)
    assert rolled.values == {"cube": {"CUBESQL_STREAM_MODE": "true"}}
    assert rolled.inactive == {"cube": {"CUBEJS_SQL_SESSIONS": "200"}}

    cleared = runtime_config.save(
        session,
        SemanticServerSave(
            values=rolled.values, clear=["cube.CUBEJS_SQL_SESSIONS"], expected_revision=1
        ),
        actor="admin",
    )
    assert cleared.inactive == {}
    assert session.get(SystemSemanticServer, 1).settings == {
        "cube": {"CUBESQL_STREAM_MODE": "true"}
    }


@pytest.mark.integration
def test_源码里找不到的参数不下发_默认值按新版本(session: Session) -> None:

    session.execute(delete(CubeRelease))
    env_keys = [p.key for p in versions.base_params() if p.group in SERVICES]
    session.add_all(
        [
            CubeRelease(
                version="1.7.8",
                env_names=env_keys,
                env_defaults={"CUBEJS_CONCURRENCY": "8", "CUBEJS_DB_QUERY_LIMIT": "50000"},
            ),
            CubeRelease(
                version="1.7.50",
                env_names=[k for k in env_keys if k != "CUBESQL_STREAM_MODE"] + ["CUBEJS_X"],
                env_defaults={"CUBEJS_CONCURRENCY": "16", "CUBEJS_DB_QUERY_LIMIT": "60000"},
            ),
        ]
    )
    _target(session, "1.7.50")
    _settings(session, {"cube": {"CUBESQL_STREAM_MODE": "true", "CUBEJS_LOG_LEVEL": "info"}})
    assert runtime_config.rendered(session, "1.7.50")[1]["cube"] == {"CUBEJS_LOG_LEVEL": "info"}
    assert runtime_config.rendered(session, "1.7.8")[1]["cube"]["CUBESQL_STREAM_MODE"] == "true"

    out = runtime_config.get(session)
    assert out.check.checked and out.check.missing == ["cube.CUBESQL_STREAM_MODE"]
    assert out.check.defaults == {
        "cube.CUBEJS_CONCURRENCY": DefaultChange(previous="8", current="16")
    }
    defaults = {(p.group, p.key): p.default for p in out.catalog}
    assert defaults[("cube", "CUBEJS_CONCURRENCY")] == "16"
    assert defaults[("cube", "CUBEJS_DB_QUERY_LIMIT")] == "500001"

    with pytest.raises(InvalidRequestError, match="连接池"):
        runtime_config.save(
            session,
            SemanticServerSave(values={"cube": {"CUBEJS_DB_MAX_POOL": "10"}}, expected_revision=0),
            actor="admin",
        )
