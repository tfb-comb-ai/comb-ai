from types import SimpleNamespace
from uuid import uuid4

import pytest

from contracts.row_policy import ALL_VALUES


@pytest.fixture
def stage(tmp_path, monkeypatch):

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from core.settings import get_settings
    from db.space_models import Space
    from modules.data_platform import sync
    from modules.demo import permissions, seeder
    from modules.governance.tokens import Principal

    monkeypatch.setenv("DATA_ROOT", str(tmp_path))
    get_settings.cache_clear()
    key = uuid4().hex[:12]
    monkeypatch.setitem(permissions.SCOPES, key, permissions.SCOPES["sales"])
    engine = create_engine(get_settings().database_url)
    connection = engine.connect()
    transaction = connection.begin()
    factory = sessionmaker(
        bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False
    )
    owner = Principal(actor_type="user", actor_id="demo-test", role="viewer")
    space_id = str(uuid4())
    try:
        with factory.begin() as session:
            session.add(
                Space(
                    id=space_id,
                    tenant_id="default",
                    name="开发授权测试",
                    kind="team",
                    owner_id=owner.actor_id,
                )
            )
            session.flush()
            seeder._bind(session, owner)
            spec = permissions.dataset(key).spec.model_copy(
                update={"space_id": space_id, "owner_id": owner.actor_id}
            )
            seeder.repository.save_dataset(session, spec)
            session.flush()
            assert seeder._row_policy(session, key, space_id, owner).startswith("ok")
        landed = sync.land_rows(
            spec=spec, rows=permissions.rows(key), session_factory=factory, data_root=tmp_path
        )
        assert landed.status == "success", landed.error
        yield SimpleNamespace(key=key, factory=factory, data_root=tmp_path)
    finally:
        transaction.rollback()
        connection.close()
        engine.dispose()
        get_settings.cache_clear()


def _dev_values(stage):
    from db.row_policy_models import RowPolicy
    from modules.governance import row_policy

    with stage.factory() as session:
        policy = session.get(RowPolicy, f"rp_demo_{stage.key}")
        rows = row_policy.load_table(session, policy).rows
        values = row_policy.values_for(
            session, policy, tenant="default", actor="dev", actor_type="user"
        )
    return values, rows


@pytest.mark.integration
def test_dev_mode_lets_dev_see_all_demo_data(stage, monkeypatch):
    from core.settings import get_settings
    from db.models import AppUser
    from modules.demo import seeder

    monkeypatch.setenv("DEV_SKIP_AUTH", "true")
    get_settings.cache_clear()
    before, original = _dev_values(stage)
    assert before == frozenset()
    scenes = [SimpleNamespace(key=stage.key), SimpleNamespace(key=uuid4().hex[:12])]

    assert seeder.ensure_dev_access(stage.factory, stage.data_root, scenes) == [
        f"demo_{stage.key}_permissions"
    ]
    with stage.factory() as session:
        user = session.get(AppUser, "dev")
        assert user is not None and user.role == "admin" and user.code == "dev"
    after, rows = _dev_values(stage)
    assert after == ALL_VALUES
    assert set(original) < set(rows) and len(rows) == len(original) + 1

    assert seeder.ensure_dev_access(stage.factory, stage.data_root, scenes) == []


@pytest.mark.integration
def test_outside_dev_mode_nothing_is_touched(stage, monkeypatch):
    from core.settings import get_settings
    from db.models import AppUser
    from modules.demo import seeder

    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    assert (
        seeder.ensure_dev_access(stage.factory, stage.data_root, [SimpleNamespace(key=stage.key)])
        == []
    )
    with stage.factory() as session:
        assert session.get(AppUser, "dev") is None
    assert _dev_values(stage)[0] == frozenset()
