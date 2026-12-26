from datetime import date
from uuid import uuid4

import pytest

from contracts.row_policy import ALL_VALUES
from modules.demo import permissions, seeder
from modules.demo.scenarios import SCENARIOS


@pytest.mark.parametrize(
    "scene",
    [scene for scene in SCENARIOS if scene.key not in permissions.UNRESTRICTED],
    ids=lambda scene: scene.key,
)
def test_every_demo_model_uses_a_real_permission_dataset(scene):
    dataset_id = f"demo_{scene.key}_permissions"
    permission = next((item for item in scene.datasets if item.spec.id == dataset_id), None)
    assert permission is not None, "每个场景需要真实、可维护的权限表"
    assert {column.column for column in permission.spec.columns} >= {
        "permission_id",
        "user_code",
        "scope_value",
    }
    rows = permission.rows(date(2026, 10, 8))
    values = {
        role: {row["scope_value"] for row in rows if row["user_code"] == f"demo_{scene.key}_{role}"}
        for role in ("owner", "editor", "reader")
    }
    assert values["owner"] == {ALL_VALUES}
    assert len(values["reader"]) == 1
    assert values["reader"] < values["editor"]
    assert ALL_VALUES not in values["editor"]
    for draft in scene.models:
        assert draft.row_policy is not None and not draft.row_policy.unrestricted
        assert draft.row_policy.policy_id == f"rp_demo_{scene.key}"
        assert dataset_id not in {binding.dataset_id for binding in draft.bindings.values()}


def test_administrators_need_explicit_permission_rows():
    from modules.demo import permissions

    rows = permissions.rows("sales", administrators=["admin_a", "admin_a"])
    grants = [row for row in rows if row["user_code"] == "admin_a"]
    assert len(grants) == 1
    assert grants[0]["scope_value"] == ALL_VALUES
    assert len({row["permission_id"] for row in rows}) == len(rows)


def test_permissions_use_the_business_scope_not_a_fact_key():
    expected = {
        "sales": "sales_store.region",
        "valuation": "portfolio.region_id",
        "finance": "finance_company.company_id",
        "leasing": "leasing_park.region",
        "budget": "budget_cost_center.region",
        "fund": "fund_master.fund_id",
        "develop": "develop_project.region",
        "esg": "esg_park.region",
        "service": "service_park.region",
    }
    for scene in SCENARIOS:
        if scene.key in permissions.UNRESTRICTED:
            continue
        assert all(draft.row_policy.member == expected[scene.key] for draft in scene.models)


@pytest.mark.integration
def test_row_policy_seed_preserves_edits_deletion_and_space_isolation(monkeypatch):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from core.settings import get_settings
    from db.models import TableAsset
    from db.row_policy_models import RowPolicy
    from db.space_models import Space
    from modules.governance.tokens import Principal

    key = uuid4().hex[:12]
    monkeypatch.setitem(permissions.SCOPES, key, permissions.SCOPES["sales"])
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection:
        transaction = connection.begin()
        factory = sessionmaker(bind=connection, join_transaction_mode="create_savepoint")
        try:
            with factory.begin() as session:
                owner = Principal(actor_type="user", actor_id="demo-test", role="viewer")
                space_id = str(uuid4())
                session.add(
                    Space(
                        id=space_id,
                        tenant_id="default",
                        name="权限测试",
                        kind="team",
                        owner_id=owner.actor_id,
                    )
                )
                session.flush()
                session.add(
                    TableAsset(
                        id=f"demo_{key}_permissions",
                        name="权限表",
                        table_name="grants",
                        space_id=space_id,
                        retention={},
                    )
                )
                session.flush()
                seeder._bind(session, owner)
                assert session.info["cube_identity"]["actor"] == owner.actor_id
                assert session.info["cube_identity"]["actor_type"] == "user"
                assert seeder._row_policy(session, key, space_id, owner).startswith("ok")
                rule = session.get(RowPolicy, f"rp_demo_{key}")
                assert rule.dataset_id == f"demo_{key}_permissions"
                assert rule.user_match == "code" and rule.value_column == "scope_value"
                rule.name = "人工修改名称"
                rule.value_column = "custom_scope"
                rule.revision = 4
                session.flush()
                seeder._row_policy(session, key, space_id, owner)
                assert rule.name == "人工修改名称" and rule.value_column == "custom_scope"
                assert rule.revision == 4
                with pytest.raises(RuntimeError, match="其他空间"):
                    seeder._row_policy(session, key, str(uuid4()), owner)
                session.delete(rule)
                session.flush()
                assert seeder._row_policy(session, key, space_id, owner).startswith("等待")
                assert session.get(RowPolicy, f"rp_demo_{key}") is None
        finally:
            transaction.rollback()
    engine.dispose()


@pytest.mark.integration
@pytest.mark.parametrize("deleted", [False, True])
def test_missing_permission_data_is_not_reseeded_after_initialization(tmp_path, deleted):
    from types import SimpleNamespace

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from core.settings import get_settings
    from db.models import AuditLog, TableAsset
    from db.space_models import Space
    from modules.governance.tokens import Principal

    key = "sales"
    engine = create_engine(get_settings().database_url)
    with engine.connect() as connection:
        transaction = connection.begin()
        factory = sessionmaker(bind=connection, join_transaction_mode="create_savepoint")
        try:
            owner = Principal(actor_type="user", actor_id="demo-test", role="viewer")
            space_id = str(uuid4())
            with factory.begin() as session:
                session.add(
                    Space(
                        id=space_id,
                        tenant_id="default",
                        name="权限测试",
                        kind="team",
                        owner_id=owner.actor_id,
                    )
                )
                session.flush()
                if not deleted:
                    seeder._bind(session, owner)
                    seeder.repository.save_dataset(
                        session,
                        permissions.dataset(key).spec.model_copy(
                            update={"space_id": space_id, "owner_id": owner.actor_id}
                        ),
                    )
                session.add(
                    AuditLog(
                        actor_type="user",
                        actor_id=owner.actor_id,
                        action="demo.row_policy.create",
                        resource="rp_demo_sales",
                        detail={},
                    )
                )
            pack = SimpleNamespace(key=key, datasets=(permissions.dataset(key),))
            with pytest.raises(RuntimeError, match="不自动恢复授权"):
                seeder._datasets(factory, tmp_path, date(2026, 10, 8), space_id, pack, owner)
            with factory() as session:
                assert (session.get(TableAsset, "demo_sales_permissions") is None) == deleted
        finally:
            transaction.rollback()
    engine.dispose()
