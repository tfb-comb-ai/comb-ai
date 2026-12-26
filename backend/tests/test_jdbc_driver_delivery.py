from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import delete
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from db.models import CubeInstance, CubeNode, JdbcDriver
from modules.data_platform import jdbc_drivers
from tests.test_cube_cluster_api import AGENT_SECRET, INTERNAL, JOIN, _token, client_for
from tests.test_cube_cluster_api import engine as engine  # noqa: F401
from tests.test_jdbc_drivers import hive_jar

pytestmark = pytest.mark.integration
LOCAL = {"X-Shuzi-Agent-Secret": AGENT_SECRET}


@pytest.fixture
def hive(engine: Engine) -> Iterator[JdbcDriver]:  # noqa: F811
    from datetime import datetime, timezone

    with Session(engine, expire_on_commit=False) as s:
        s.execute(delete(JdbcDriver))
        row = jdbc_drivers.upload(
            s, hive_jar(), "hive.jar", actor="admin", now=datetime.now(timezone.utc)
        )
        s.commit()
    yield row
    with Session(engine) as s:
        s.execute(delete(JdbcDriver))
        s.commit()


def test_runtime_config_lists_active_drivers(engine: Engine, hive: JdbcDriver) -> None:  # noqa: F811
    agent = client_for(engine, None)
    config = agent.get(f"{INTERNAL}/runtime-config", headers=LOCAL)
    assert config.status_code == 200, config.text
    assert config.json()["jdbc"] == [{"driver": "hive-jdbc", "sha256": hive.sha256}]


def test_heartbeat_records_jars_on_node_and_instances(engine: Engine, hive: JdbcDriver) -> None:  # noqa: F811
    agent = client_for(engine, None)
    name = jdbc_drivers.jar_name("hive-jdbc", hive.sha256 or "")
    beat = {
        "node_id": "local",
        "jars": [name],
        "jars_error": "",
        "services": {
            "cube": {"ready": True, "jars": f"{name},junk.jar"},
            "cube-refresh-worker": {"jars": ""},
        },
    }
    assert agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=LOCAL).status_code == 204
    with Session(engine) as s:
        node = s.get(CubeNode, "local")
        assert node is not None and node.jars == [name] and node.jars_error == ""
        cube = s.get(CubeInstance, "local:cube")
        worker = s.get(CubeInstance, "local:cube-refresh-worker")

        assert cube is not None and cube.jars == [name]
        assert worker is not None and worker.jars == []

    old = {"node_id": "local", "services": {"cube": {"ready": True}}}
    assert agent.post(f"{INTERNAL}/runtime-status", json=old, headers=LOCAL).status_code == 204
    with Session(engine) as s:
        node = s.get(CubeNode, "local")
        cube = s.get(CubeInstance, "local:cube")
        assert node is not None and node.jars == [name]
        assert cube is not None and cube.jars == [name]


def test_sync_error_is_recorded(engine: Engine) -> None:  # noqa: F811
    agent = client_for(engine, None)
    beat = {"node_id": "local", "jars": [], "jars_error": "hive-jdbc 校验和不符", "services": {}}
    assert agent.post(f"{INTERNAL}/runtime-status", json=beat, headers=LOCAL).status_code == 204
    with Session(engine) as s:
        node = s.get(CubeNode, "local")
        assert node is not None and node.jars == [] and "校验和" in node.jars_error


def test_agents_download_only_active_jars(engine: Engine, hive: JdbcDriver) -> None:  # noqa: F811
    agent = client_for(engine, None)
    url = f"{INTERNAL}/jdbc-drivers/{hive.sha256}"
    assert agent.get(url).status_code == 401
    local = agent.get(url, headers=LOCAL)
    assert local.status_code == 200 and local.content == hive_jar()
    assert local.headers["content-type"] == "application/java-archive"

    token, _ = _token(engine)
    remote = {"X-Shuzi-Join-Token": token}
    assert agent.post(f"{INTERNAL}/nodes/join", json=JOIN, headers=remote).status_code == 200
    assert agent.get(url, headers=remote).content == hive_jar()
    assert agent.get(f"{INTERNAL}/jdbc-drivers/{'f' * 64}", headers=LOCAL).status_code == 404
    assert agent.get(f"{INTERNAL}/jdbc-drivers/not-a-sha", headers=LOCAL).status_code == 422
