from __future__ import annotations

import os
import pathlib

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeJoinToken, CubeNode, CubeRollingJob
from modules.cube_gateway import versions
from tests.downgrades import downgrade

pytestmark = pytest.mark.integration


@pytest.fixture
def session():
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection, connection.begin() as transaction:
        with Session(connection) as db:
            yield db
        transaction.rollback()
    engine.dispose()


def _alembic() -> Config:
    root = pathlib.Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "db/migrations"))
    config.set_main_option("sqlalchemy.url", os.environ["DATABASE_URL"])
    return config


def test_迁移后默认集群存在(session: Session) -> None:
    default = session.get(CubeCluster, "default")
    assert default is not None
    assert default.is_default


def test_删机器级联删实例(session: Session) -> None:
    session.add(CubeNode(id="n-test", cluster_id="default", role="extension"))
    session.flush()
    session.add(CubeInstance(id="n-test:cube", node_id="n-test", service="cube"))
    session.flush()
    session.execute(delete(CubeNode).where(CubeNode.id == "n-test"))
    session.expire_all()
    assert session.get(CubeInstance, "n-test:cube") is None


def test_令牌哈希唯一(session: Session) -> None:
    for token_id in ("t1-test", "t2-test"):
        session.add(
            CubeJoinToken(id=token_id, cluster_id="default", role="extension", token_hash="h" * 64)
        )
    with pytest.raises(IntegrityError):
        session.flush()


def test_同集群只能有一个运行中的滚动任务(session: Session) -> None:
    for job_id in ("j1-test", "j2-test"):
        session.add(CubeRollingJob(id=job_id, cluster_id="default", kind="restart"))
    with pytest.raises(IntegrityError):
        session.flush()


def test_旧状态表并入本机主节点的实例() -> None:
    config = _alembic()
    engine = create_engine(os.environ["DATABASE_URL"])
    try:
        downgrade(config, "0108_semantic_server")
        with engine.begin() as db:
            db.execute(text("DELETE FROM semantic_server_status"))
            db.execute(
                text(
                    "INSERT INTO semantic_server_status (service, generation, env_hash, fallback)"
                    " VALUES ('cube', 3, 'abc', false), ('cubestore', 1, '', true),"
                    " ('cube-agent', 0, '', false)"
                )
            )
    finally:
        command.upgrade(config, "head")
    try:
        with Session(engine) as db:
            node = db.get(CubeNode, "local")
            assert node is not None and node.role == "primary" and node.cluster_id == "default"

            default = db.get(CubeCluster, "default")
            assert default is not None and default.target_version == versions.DEFAULT_VERSION
            rows = {
                row.id: row
                for row in db.scalars(select(CubeInstance).where(CubeInstance.node_id == "local"))
            }
            assert set(rows) == {"local:cube", "local:cubestore"}
            assert rows["local:cube"].running_generation == 3
            assert rows["local:cube"].env_hash == "abc"
            assert rows["local:cubestore"].fallback is True
            assert db.execute(text("SELECT to_regclass('semantic_server_status')")).scalar() is None
    finally:
        with engine.begin() as db:
            db.execute(text("DELETE FROM cube_node WHERE id = 'local'"))
        engine.dispose()
