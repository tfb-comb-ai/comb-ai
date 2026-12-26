from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from contracts.dataset import DatasetSpec
from core.settings import Settings, get_settings
from db.models import (
    CubeSnapshotPublication,
    DataVersion,
    TableAsset,
)
from db.space_models import Space, SpaceMember, SpacePerson
from modules.demo import seeder
from modules.governance.tokens import Principal


@pytest.fixture
def unit():
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(
        bind=connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    )
    yield factory
    transaction.rollback()
    connection.close()
    engine.dispose()


def scenario(key: str = "sales", *, datasets=(), files=()):
    return SimpleNamespace(
        key=key,
        name={"sales": "商品销售", "valuation": "资产估值", "finance": "财务报表"}.get(key, key),
        datasets=tuple(datasets),
        models=(),
        report_files=lambda _: list(files),
        dashboard_names=(),
    )


def owner(key: str) -> Principal:
    return Principal(actor_type="user", actor_id="demo-test-" + key, role="viewer")


@pytest.mark.integration
def test_three_spaces_are_stable_and_do_not_add_unrelated_people(unit):
    prefix = uuid4().hex[:12]
    with unit.begin() as session:
        session.add(SpacePerson(tenant_id="default", user_id=prefix, display_name="其他用户"))
    ids = []
    for key in ("sales", "valuation", "finance"):
        pack = scenario(prefix + key)
        principal = owner(prefix + key)
        space_id = seeder._space(unit, pack, principal)
        assert seeder._space(unit, pack, principal) == space_id
        ids.append(space_id)
        with unit.begin() as session:
            space = session.get(Space, space_id)
            assert space is not None and space.owner_id == principal.actor_id
            assert space.kind == "team"
            space.name = "用户自定义空间名"
        assert seeder._space(unit, pack, principal) == space_id
        with unit() as session:
            assert session.get(Space, space_id).name == "用户自定义空间名"
            assert session.get(SpaceMember, (space_id, prefix)) is None
    assert len(set(ids)) == 3


@pytest.mark.integration
def test_empty_legacy_manifest_is_not_ready_and_current_version_is_required(unit, tmp_path):
    key = "demo_test_" + uuid4().hex[:12]
    spec = DatasetSpec(
        id=key,
        name=key,
        table="fact",
        primary_key=["id"],
        columns=[{"column": "id", "type": "integer", "nullable": False}],
    )
    pack = scenario(datasets=[SimpleNamespace(spec=spec)])
    settings = Settings(CUBE_SNAPSHOT_DATABASE_URL=get_settings().database_url)
    with unit.begin() as session:
        session.add(TableAsset(id=key, name=key, table_name="fact", retention={}))
        session.flush()
        session.add(
            DataVersion(
                source_id=key,
                version_id="v1",
                path=str(tmp_path),
                status="ready",
                is_current=True,
            )
        )
        session.add(CubeSnapshotPublication(source_id=key, version_id="v1", tables={}))
    assert seeder._replicas(unit, settings, pack) is not None
    with unit.begin() as session:
        session.get(CubeSnapshotPublication, (key, "v1")).tables = {
            "fact": {"snapshot_id": "a" * 64, "columns": ["id"], "schema": "x", "table": "y"}
        }
    assert seeder._replicas(unit, settings, pack) is None
    with unit.begin() as session:
        session.scalar(select(DataVersion).where(DataVersion.source_id == key)).is_current = False
    assert seeder._replicas(unit, settings, pack) is not None


def test_cli_waits_without_invoking_the_writer(monkeypatch, capsys):
    from scripts import seed_demo

    monkeypatch.setattr("sys.argv", ["seed_demo.py", "--timeout", "10"])
    monkeypatch.setattr(
        seed_demo,
        "get_settings",
        lambda: SimpleNamespace(demo_mode=True, dev_skip_auth=True, demo_allow_with_auth=False),
    )
    monkeypatch.setattr(seed_demo, "get_session_factory", lambda: object())
    readiness = iter([False, True])
    monkeypatch.setattr(seed_demo.seeder, "is_done", lambda _: next(readiness))
    monkeypatch.setattr(seed_demo.time, "sleep", lambda _: None)

    def reject_writer(*args, **kwargs):
        raise AssertionError("等待入口不能写演示数据")

    monkeypatch.setattr(seed_demo.seeder, "run_once", reject_writer)
    assert seed_demo.main() == 0
    assert "就绪" in capsys.readouterr().out
