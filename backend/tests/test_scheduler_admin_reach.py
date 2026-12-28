from uuid import uuid4

import pytest

from apps.scheduler.main import reachable_for_job
from contracts.dataset_collection import TableAssetSource
from db.models import AppUser, CollectionJob, TableAsset
from db.space_models import Space, SpaceMember
from modules.data_platform.entry_sources import SourceError, table_asset_path
from tests import test_flow_execution_identity as execution_base

engine = execution_base.engine
session = execution_base.session
pytestmark = pytest.mark.integration

TENANT = "default"


def _user(session, role: str, *, enabled: bool = True) -> AppUser:
    user = AppUser(
        code=f"reach-{role}-{uuid4().hex[:10]}", tenant_id=TENANT, role=role, enabled=enabled
    )
    session.add(user)
    session.flush()
    return user


def _space(session, owner_id: str, kind: str = "team") -> Space:
    space = Space(id=str(uuid4()), tenant_id=TENANT, kind=kind, name="可达", owner_id=owner_id)
    session.add(space)
    session.flush()
    return space


def _job(actor_id: str) -> CollectionJob:
    return CollectionJob(
        collection_id="unused",
        kind="refresh",
        tenant_id=TENANT,
        actor_id=actor_id,
        trigger="manual",
    )


def _asset(session, space: Space) -> TableAsset:
    asset = TableAsset(
        id="reach_" + uuid4().hex[:12],
        tenant_id=TENANT,
        space_id=space.id,
        name="可达表",
        table_name="reach_table",
        primary_key=["id"],
        columns=[{"column": "id", "type": "integer", "nullable": False}],
    )
    session.add(asset)
    session.flush()
    return asset


def test_admin_not_member_reads_the_space_tables(session):

    owner = _user(session, "viewer")
    admin = _user(session, "admin")
    space = _space(session, owner.id)
    asset = _asset(session, space)
    reachable = reachable_for_job(session, _job(admin.id))
    assert space.id in reachable

    with pytest.raises(SourceError, match="没有可用的已发布版本"):
        table_asset_path(session, TableAssetSource(table_asset_id=asset.id), reachable, "unused")


def test_demoted_admin_loses_spaces_he_is_not_member_of(session):
    owner = _user(session, "viewer")
    admin = _user(session, "admin")
    space = _space(session, owner.id)
    asset = _asset(session, space)
    admin.role = "viewer"
    session.flush()
    reachable = reachable_for_job(session, _job(admin.id))
    assert space.id not in reachable
    with pytest.raises(SourceError, match="不存在或不可访问"):
        table_asset_path(session, TableAssetSource(table_asset_id=asset.id), reachable, "unused")


def test_ordinary_non_member_reaches_neither_team_nor_personal_spaces(session):
    owner = _user(session, "viewer")
    outsider = _user(session, "viewer")
    team = _space(session, owner.id)
    personal = _space(session, owner.id, kind="personal")
    reachable = reachable_for_job(session, _job(outsider.id))
    assert team.id not in reachable
    assert personal.id not in reachable

    session.add(SpaceMember(space_id=team.id, user_id=outsider.id, actions=[]))
    session.flush()
    assert team.id in reachable_for_job(session, _job(outsider.id))
    assert personal.id not in reachable_for_job(session, _job(outsider.id))


def test_disabled_account_reaches_nothing(session):
    owner = _user(session, "viewer")
    admin = _user(session, "admin", enabled=False)
    member = _user(session, "viewer", enabled=False)
    space = _space(session, owner.id)
    session.add(SpaceMember(space_id=space.id, user_id=member.id, actions=[]))
    session.flush()
    assert reachable_for_job(session, _job(admin.id)) == set()
    assert reachable_for_job(session, _job(member.id)) == set()


def test_account_of_another_tenant_reaches_nothing(session):
    owner = _user(session, "viewer")
    space = _space(session, owner.id)
    foreign = AppUser(code="reach-foreign-" + uuid4().hex[:10], tenant_id="acme", role="admin")
    session.add(foreign)
    session.flush()
    assert space.id not in reachable_for_job(session, _job(foreign.id))


def test_unregistered_actor_is_not_taken_as_admin(session):

    owner = _user(session, "viewer")
    space = _space(session, owner.id)
    assert space.id not in reachable_for_job(session, _job("nobody-" + uuid4().hex[:8]))


def test_demo_deployer_builds_even_if_not_a_demo_space_member(session):

    from modules.demo import seeder

    _user(session, "admin")
    deployer = seeder._deployer(session)
    assert deployer is not None and deployer.role == "admin"
    owner = _user(session, "viewer")
    demo_space = _space(session, owner.id)
    demo_space.demo = True
    session.flush()
    assert session.get(SpaceMember, (demo_space.id, deployer.actor_id)) is None
    assert demo_space.id in reachable_for_job(session, _job(deployer.actor_id))


def test_admin_does_not_reach_spaces_of_another_tenant(session):
    admin = _user(session, "admin")
    foreign = Space(
        id=str(uuid4()), tenant_id="acme", kind="team", name="别的租户", owner_id="acme-owner"
    )
    session.add(foreign)
    session.flush()
    reachable = reachable_for_job(session, _job(admin.id))
    assert foreign.id not in reachable


def test_disabled_setter_scheduled_refresh_reads_only_its_own_space(session):

    from db.models import DatasetCollection

    owner = _user(session, "viewer")
    setter = _user(session, "admin", enabled=False)
    own = _space(session, owner.id)
    other = _space(session, owner.id)
    collection = DatasetCollection(
        id="reach_dc_" + uuid4().hex[:12], tenant_id=TENANT, space_id=own.id, draft={"name": "定时"}
    )
    session.add(collection)
    session.flush()
    job = CollectionJob(
        collection_id=collection.id,
        kind="refresh",
        tenant_id=TENANT,
        actor_id=setter.id,
        trigger="schedule",
    )
    assert reachable_for_job(session, job) == {own.id}
    assert other.id not in reachable_for_job(session, job)


def test_scheduled_refresh_in_another_tenant_reaches_its_space_without_leaking_tenant(session):

    from db.models import DatasetCollection

    tenant = "t_reach_" + uuid4().hex[:8]
    session.info["tenant_id"] = tenant
    outsider = AppUser(code=f"reach-out-{uuid4().hex[:10]}", tenant_id=tenant, role="viewer")
    session.add(outsider)
    session.flush()
    own = Space(id=str(uuid4()), tenant_id=tenant, kind="team", name="别的租户", owner_id="x")
    session.add(own)
    session.flush()
    collection = DatasetCollection(
        id="reach_dc_" + uuid4().hex[:12], tenant_id=tenant, space_id=own.id, draft={"name": "定时"}
    )
    session.add(collection)
    session.flush()
    session.info.pop("tenant_id")
    session.expunge_all()
    job = CollectionJob(
        collection_id=collection.id,
        kind="refresh",
        tenant_id=tenant,
        actor_id=outsider.id,
        trigger="schedule",
    )
    assert "tenant_id" not in session.info
    assert own.id in reachable_for_job(session, job)
    assert "tenant_id" not in session.info


def test_reading_the_scheduled_dataset_restores_the_tenant_even_when_it_raises(
    session, monkeypatch
):

    job = CollectionJob(
        collection_id="reach_dc_x",
        kind="refresh",
        tenant_id="t_reach_raise",
        actor_id="nobody",
        trigger="schedule",
    )

    def boom(*_a, **_k):
        assert session.info["tenant_id"] == "t_reach_raise"
        raise RuntimeError("读库失败")

    monkeypatch.setattr(session, "get", boom)
    for before in (None, "t_before"):
        if before is None:
            session.info.pop("tenant_id", None)
        else:
            session.info["tenant_id"] = before
        with pytest.raises(RuntimeError, match="读库失败"):
            reachable_for_job(session, job)
        assert session.info.get("tenant_id") == before
    session.info.pop("tenant_id", None)
