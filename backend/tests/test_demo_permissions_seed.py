from collections import Counter
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from contracts.authorization import CAPABILITIES, ResourceGrant, RoleSave
from contracts.flow import FlowSpec
from contracts.report_library import ReportDocument


def test_demo_people_are_disabled_viewers_without_credentials_or_identities():
    from scripts.seed_demo_permissions import build_plan

    plan = build_plan("demo-space", administrator="dev")
    users = [row for row in plan if row.table == "app_user"]
    assert len(users) == 4
    assert all(row.values["enabled"] is False for row in users)
    assert all(row.values["role"] == "viewer" for row in users)
    assert all(row.values["password_hash"] == "" for row in users)
    assert all(row.values["email"] is None for row in users)
    assert not {row.table for row in plan}.intersection({"user_identity", "user_token"})
    assert {row.values["id"] for row in users} == {
        row.values["user_id"] for row in plan if row.table == "workspace_member"
    }


def test_demo_administrator_binding_is_explicit_and_space_scoped():
    from scripts.seed_demo_permissions import build_plan, seed_id

    plan = build_plan("demo-space", administrator="dev")
    roles = [row for row in plan if row.table == "workspace_role"]
    assert len(roles) == 4
    for row in roles:
        RoleSave.model_validate(
            {key: row.values[key] for key in ("name", "description", "actions")}
        )
        assert row.values["space_id"] == "demo-space"
    administrator = next(row for row in roles if row.values["id"] == seed_id("role", "admin"))
    assert set(administrator.values["actions"]) == CAPABILITIES
    bindings = [
        row.values
        for row in plan
        if row.table == "workspace_member_role" and row.values["user_id"] == "dev"
    ]
    assert bindings == [
        {"space_id": "demo-space", "user_id": "dev", "role_id": seed_id("role", "admin")}
    ]
    assert not any(row.values.get("user_id") == "admin_a" for row in plan)


def test_demo_groups_have_people_and_tree_contains_inheritance_and_explicit_denials():
    from scripts.seed_demo_permissions import build_plan, seed_id

    plan = build_plan("demo-space", administrator="dev")
    members = Counter(
        row.values["group_id"] for row in plan if row.table == "workspace_group_member"
    )
    groups = [row for row in plan if row.table == "workspace_group"]
    assert len(groups) == 3
    assert all(members[row.values["id"]] > 0 for row in groups)
    files = {row.values["id"]: row.values for row in plan if row.table == "workspace_file"}
    root, child, restricted = [seed_id("folder", key) for key in ("root", "shared", "restricted")]
    assert files[root]["parent_id"] is None
    assert files[child]["parent_id"] == root
    assert files[restricted]["parent_id"] == child
    policies = [row.values for row in plan if row.table == "workspace_resource_policy"]
    assert any(row["resource_id"] == child and row["inherit"] for row in policies)
    assert any(row["resource_id"] == restricted and row["inherit"] is False for row in policies)
    grants = [row.values for row in plan if row.table == "workspace_resource_grant"]
    assert any(row["effect"] == "deny" and "export" in row["actions"] for row in grants)
    for row in grants:
        ResourceGrant.model_validate(
            {
                key: row[key]
                for key in ("subject_type", "subject_id", "actions", "effect", "apply_to")
            }
        )


def test_demo_resource_documents_are_valid_and_cannot_schedule_or_write_data():
    from scripts.seed_demo_permissions import build_plan

    plan = build_plan("demo-space", administrator="dev")
    workflow = next(row.values for row in plan if row.table == "workflow")
    assert workflow["space_id"] == "demo-space"
    assert workflow["enabled"] is False
    assert workflow["schedule"] is None
    assert workflow["published_version"] is None
    version = next(row.values for row in plan if row.table == "workflow_version")
    graph = FlowSpec.model_validate(version["graph"])
    assert {node.kind for node in graph.nodes} == {"start", "end"}
    reports = [
        row.values
        for row in plan
        if row.table == "workspace_file" and row.values["kind"] != "folder"
    ]
    assert len(reports) == 1
    for report in reports:
        ReportDocument.model_validate(report["document"])
    assert not {row.table for row in plan}.intersection(
        {"data_version", "workflow_run", "cube_snapshot_publication", "cube_snapshot_set"}
    )


def test_seed_ids_are_deterministic_and_unique_and_each_row_has_a_scoped_key():
    from scripts.seed_demo_permissions import build_plan

    first = build_plan("demo-space", administrator="dev")
    second = build_plan("demo-space", administrator="dev")
    assert first == second
    assert len({(row.table, row.key) for row in first}) == len(first)
    assert all(row.values.get("space_id", "demo-space") == "demo-space" for row in first)


def test_seed_rejects_cross_tenant_account_collision_and_login_enabled_account():
    from scripts.seed_demo_permissions import _validate_existing, build_plan

    row = next(row for row in build_plan("demo-space") if row.table == "app_user")
    account = SimpleNamespace(**row.values)
    account.tenant_id = "other"
    with pytest.raises(ValueError, match="标识冲突"):
        _validate_existing(row, account)
    account.tenant_id = "default"
    account.enabled = True
    with pytest.raises(ValueError, match="模拟人员标识"):
        _validate_existing(row, account)


@pytest.fixture
def demo_seed_session(monkeypatch):
    from core.settings import get_settings
    from db.models import TableAsset
    from db.space_models import Space, SpaceMember
    from scripts import seed_demo_permissions as seed

    tag = uuid4().hex
    monkeypatch.setattr(seed, "VERSION", f"{seed.VERSION}/{tag}")
    monkeypatch.setattr(seed, "SOURCE_ASSET_ID", f"demo_acl_source_{tag}")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with Session(engine, expire_on_commit=False) as session:
        sid = str(uuid4())
        session.add(
            Space(id=sid, tenant_id="default", name=seed.SPACE_NAME, kind="team", owner_id="demo")
        )
        session.flush()
        session.add(SpaceMember(space_id=sid, user_id="dev", actions=["space.manage"]))
        session.add(
            SpaceMember(space_id=sid, user_id="existing-real-member", actions=["reports.view"])
        )
        session.add(
            TableAsset(
                id=seed.SOURCE_ASSET_ID,
                tenant_id="default",
                space_id=sid,
                name="已有演示资产",
                table_name="existing",
                primary_key=["id"],
                columns=[{"column": "id", "type": "string", "nullable": False}],
            )
        )
        session.flush()
        try:
            yield session, sid, seed
        finally:
            session.rollback()
    engine.dispose()


@pytest.mark.integration
def test_seed_is_idempotent_preserves_real_member_actions_and_edited_roles(demo_seed_session):
    from db.authorization_models import SpaceRole
    from db.space_models import SpaceMember

    session, sid, seed = demo_seed_session
    plan = seed.build_plan(sid)
    first = seed.apply_plan(session, sid, plan)
    assert len(first["created"]) == len(plan)
    role = session.get(SpaceRole, (sid, seed.seed_id("role", "reader")))
    role.description = "用户自己的修改"
    session.flush()
    second = seed.apply_plan(session, sid, plan)
    assert second["created"] == []
    assert role.description == "用户自己的修改"
    assert session.get(SpaceMember, (sid, "existing-real-member")).actions == ["reports.view"]
    assert session.get(SpaceMember, (sid, "dev")).actions == ["space.manage"]
    assert all(
        member.actions == []
        for member in session.scalars(
            select(SpaceMember).where(
                SpaceMember.space_id == sid,
                SpaceMember.user_id.not_in(["existing-real-member", "dev"]),
            )
        )
    )


@pytest.mark.integration
def test_seed_rollback_preview_does_not_delete_and_unchanged_rows_can_be_removed(demo_seed_session):
    from db.authorization_models import SpaceMemberRole
    from db.models import AppUser
    from db.space_models import SpaceMember

    session, sid, seed = demo_seed_session
    plan = seed.build_plan(sid)
    manifest = seed.apply_plan(session, sid, plan)
    assert seed.rollback_plan(session, manifest) == len(plan)
    assert session.get(AppUser, seed.seed_id("user", "reader")) is not None
    assert seed.rollback_plan(session, manifest, apply=True) == len(plan)
    assert session.get(AppUser, seed.seed_id("user", "reader")) is None
    assert session.get(SpaceMemberRole, (sid, "dev", seed.seed_id("role", "admin"))) is None
    assert session.get(SpaceMember, (sid, "dev")).actions == ["space.manage"]
    assert session.get(SpaceMember, (sid, "existing-real-member")).actions == ["reports.view"]


@pytest.mark.integration
@pytest.mark.parametrize("change", ["role", "dependency", "member_binding", "foreign_key"])
def test_seed_rollback_refuses_whole_operation_after_edits_or_new_dependencies(
    demo_seed_session, change
):
    from db.authorization_models import SpaceMemberRole, SpaceRole
    from db.report_models import LibraryEntry

    session, sid, seed = demo_seed_session
    manifest = seed.apply_plan(session, sid, seed.build_plan(sid))
    if change == "role":
        session.get(SpaceRole, (sid, seed.seed_id("role", "reader"))).description = "用户修改"
    elif change == "dependency":
        session.add(
            LibraryEntry(
                id=str(uuid4()),
                space_id=sid,
                parent_id=seed.seed_id("folder", "shared"),
                name="用户自己的子目录",
                kind="folder",
                created_by="dev",
                updated_by="dev",
            )
        )
    elif change == "member_binding":
        role = str(uuid4())
        session.add(SpaceRole(space_id=sid, id=role, name="用户新建角色", actions=["reports.view"]))
        session.flush()
        session.add(
            SpaceMemberRole(
                space_id=sid,
                user_id=seed.seed_id("user", "reader"),
                role_id=role,
            )
        )
    else:
        manifest["created"][0]["key"] = ["someone-else"]
    session.flush()
    with pytest.raises(ValueError, match="拒绝|不受支持"):
        seed.rollback_plan(session, manifest, apply=True)
    assert session.get(SpaceRole, (sid, seed.seed_id("role", "admin"))) is not None
