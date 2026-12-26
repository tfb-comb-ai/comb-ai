import importlib
import json
import stat
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.orm import Session

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.authorization_models import (
    ResourceGrant,
    SpaceGroup,
    SpaceGroupMember,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import AppUser, Base, TableAsset
from db.report_models import LibraryEntry
from db.space_models import Space, SpaceMember, SpacePerson
from modules.governance import authorization, users
from modules.governance.tokens import Principal

pytestmark = pytest.mark.integration


@pytest.fixture
def world(tmp_path, monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    monkeypatch.setenv("DEMO_MODE", "true")
    monkeypatch.setenv("DEMO_ALLOW_WITH_AUTH", "true")
    credentials = tmp_path / "private" / "credentials.json"
    monkeypatch.setenv("DEMO_CREDENTIALS_FILE", str(credentials))
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)

    with engine.connect() as connection:
        transaction = connection.begin()
        schema = "demo_access_" + uuid4().hex
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        Base.metadata.create_all(connection)
        with Session(connection, expire_on_commit=False) as session:
            app = create_app()

            def sessions():
                yield session

            app.dependency_overrides[get_session] = sessions
            client = TestClient(app)
            try:
                yield session, credentials, client
            finally:
                client.close()
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def module():
    assert importlib.util.find_spec("modules.demo.access") is not None, "缺少真实演示账号播种入口"
    return importlib.import_module("modules.demo.access")


def account(session, key, role):
    return session.scalar(select(AppUser).where(AppUser.code == f"demo_{key}_{role}"))


def principal(user):
    return Principal(
        actor_type="user",
        actor_id=user.id,
        tenant_id=user.tenant_id,
        role=user.role,
        auth_version=user.auth_version,
    )


def provision(world, key="sales", *, content=True):
    session = world[0]
    access = module()
    owner = access.ensure_accounts(session, key)
    space = Space(
        id=str(uuid4()),
        tenant_id="default",
        name=f"演示 · {key}",
        kind="team",
        owner_id=owner.actor_id,
    )
    session.add(space)
    session.flush()
    access.ensure_permissions(session, key, space.id)
    folder = None
    if content:
        folder = LibraryEntry(
            id=str(uuid4()),
            space_id=space.id,
            kind="folder",
            name="业务报表",
            created_by=owner.actor_id,
            updated_by=owner.actor_id,
        )
        session.add(folder)
        session.flush()
        session.add(
            LibraryEntry(
                id=str(uuid4()),
                space_id=space.id,
                parent_id=folder.id,
                kind="graphic",
                name="明细表",
                created_by=owner.actor_id,
                updated_by=owner.actor_id,
            )
        )
        session.flush()
        access.ensure_permissions(session, key, space.id)
    return space, folder


def decisions(world, space, row, role):
    user = account(world[0], "sales", role)
    owner = account(world[0], "sales", "owner")
    return authorization.resource_access(
        world[0], principal(owner), space.id, "folder", row.id, uid=user.id
    )


def decision(session, user, kind, identifier, action):
    return next(
        d
        for d in authorization.explain_resource(session, user, kind, identifier)
        if d.action == action
    )


def test_nine_independent_local_accounts_can_log_in_as_their_actual_identity(world):
    session, path, client = world
    access = module()
    for key in ("sales", "valuation", "finance"):
        owner = access.ensure_accounts(session, key)
        assert owner.actor_id == account(session, key, "owner").id
        assert owner.role == "viewer"
    payload = json.loads(path.read_text())
    records = payload["accounts"]
    assert len(records) == 9
    assert {record["password"] for record in records} == {"12345678"}
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    for record in records:
        user = session.get(AppUser, record["user_id"])
        assert user.enabled and user.role == "viewer" and user.password_hash
        assert user.password_hash != record["password"]
        assert session.get(SpacePerson, ("default", user.id)) is not None
        response = client.post(
            "/api/v1/auth/password",
            data={"username": record["code"], "password": "12345678"},
        )
        assert response.status_code == 200
        me = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": "Bearer " + response.json()["access_token"]},
        )
        assert me.status_code == 200 and me.json()["actor_id"] == user.id
        assert me.json()["role"] == "viewer"


def test_only_explicit_system_admin_and_dev_join_demo_spaces(world):
    session = world[0]
    admin = users.create_user(
        session,
        "default",
        importlib.import_module("contracts.user").UserCreate(
            code="preserved_admin", role="admin", password="a-private-existing-password"
        ),
    )
    ordinary = users.create_user(
        session, "default", importlib.import_module("contracts.user").UserCreate(code="ordinary")
    )
    for user in (admin, ordinary):
        session.add(SpacePerson(tenant_id="default", user_id=user.id, display_name=user.code))
    before = admin.password_hash
    space, folder = provision(world)
    members = set(
        session.scalars(select(SpaceMember.user_id).where(SpaceMember.space_id == space.id))
    )
    assert members == {
        admin.id,
        "dev",
        *(account(session, "sales", r).id for r in ("owner", "editor", "reader")),
    }
    assert ordinary.id not in members
    assert admin.password_hash == before
    assert decision(session, principal(admin), "folder", folder.id, "view").allowed
    groups = list(session.scalars(select(SpaceGroup).where(SpaceGroup.space_id == space.id)))
    assert len(groups) == 3
    assert all(
        session.scalar(
            select(SpaceGroupMember.user_id).where(
                SpaceGroupMember.space_id == space.id, SpaceGroupMember.group_id == group.id
            )
        )
        for group in groups
    )


def test_demo_users_cannot_discover_other_scene_or_owner_personal_spaces(world):
    spaces = [provision(world, key)[0] for key in ("sales", "valuation", "finance")]
    session, path, client = world
    reader = next(
        r for r in json.loads(path.read_text())["accounts"] if r["code"] == "demo_sales_reader"
    )
    response = client.post(
        "/api/v1/auth/password", data={"username": reader["code"], "password": reader["password"]}
    )
    headers = {"Authorization": "Bearer " + response.json()["access_token"]}
    listed = client.get("/api/v1/spaces", headers=headers)
    assert listed.status_code == 200
    team_ids = {row["id"] for row in listed.json() if row["kind"] == "team"}
    assert team_ids == {spaces[0].id}
    for space in spaces[1:]:
        assert client.get(f"/api/v1/spaces/{space.id}/files", headers=headers).status_code == 404
    assert account(session, "sales", "reader").id != spaces[0].owner_id


def test_editor_can_edit_delete_and_export_while_reader_is_explicitly_denied(world):
    space, folder = provision(world)
    editor = decisions(world, space, folder, "editor")
    assert {"view", "edit", "delete"}.issubset(editor.allowed_actions)
    report = world[0].scalar(select(LibraryEntry).where(LibraryEntry.parent_id == folder.id))
    for action in ("edit", "delete", "export"):
        assert decision(
            world[0], principal(account(world[0], "sales", "editor")), "report", report.id, action
        ).allowed
    reader = principal(account(world[0], "sales", "reader"))
    assert decision(world[0], reader, "report", report.id, "view").allowed
    for action in ("edit", "delete", "export"):
        result = decision(world[0], reader, "report", report.id, action)
        assert not result.allowed
        if action in {"delete", "export"}:
            assert any(
                source.effect == "deny" and action in source.actions for source in result.sources
            )


def test_permission_example_stops_inheritance_and_archive_denies_editor_writes(world):
    space, _ = provision(world)
    folders = {
        row.name: row
        for row in world[0].scalars(
            select(LibraryEntry).where(
                LibraryEntry.space_id == space.id, LibraryEntry.kind == "folder"
            )
        )
    }
    restricted, archive = folders["独立授权"], folders["只读归档"]
    assert "view" not in decisions(world, space, restricted, "reader").allowed_actions
    assert "view" in decisions(world, space, restricted, "owner").allowed_actions
    allowed = decisions(world, space, archive, "editor").allowed_actions
    assert "view" in allowed and "edit" not in allowed and "delete" not in allowed


def test_role_member_group_and_grant_revocations_are_not_restored_on_repeat(world):
    session, path, _ = world
    space, folder = provision(world)
    access = module()
    editor = account(session, "sales", "editor")
    role = session.scalar(
        select(SpaceRole).where(SpaceRole.space_id == space.id, SpaceRole.name == "协作编辑")
    )
    role.description, role.actions = "我改过的角色", ["folders.view", "reports.view"]
    session.execute(
        delete(SpaceGroupMember).where(
            SpaceGroupMember.space_id == space.id, SpaceGroupMember.user_id == editor.id
        )
    )
    session.execute(
        delete(ResourceGrant).where(
            ResourceGrant.space_id == space.id, ResourceGrant.resource_id == folder.id
        )
    )
    session.execute(
        delete(SpaceMember).where(
            SpaceMember.space_id == space.id, SpaceMember.user_id == editor.id
        )
    )
    session.flush()
    original = path.read_bytes()
    access.ensure_accounts(session, "sales")
    access.ensure_permissions(session, "sales", space.id)
    assert role.actions == ["folders.view", "reports.view"] and role.description == "我改过的角色"
    assert session.get(SpaceMember, (space.id, editor.id)) is None
    assert (
        session.scalar(
            select(ResourceGrant).where(
                ResourceGrant.space_id == space.id, ResourceGrant.resource_id == folder.id
            )
        )
        is None
    )
    assert path.read_bytes() == original
    assert access.is_ready(session, "sales", space.id)


def test_removing_editor_from_group_revokes_editing_without_reseed_restoring_it(world):
    space, folder = provision(world)
    session = world[0]
    editor = account(session, "sales", "editor")
    table = TableAsset(
        id="demo_unfiled_" + uuid4().hex,
        tenant_id="default",
        space_id=space.id,
        name="根目录表资产",
        table_name="root_table",
        primary_key=["id"],
        columns=[{"column": "id", "type": "string", "nullable": False}],
    )
    session.add(table)
    session.flush()
    assert decision(session, principal(editor), "folder", folder.id, "edit").allowed
    assert decision(session, principal(editor), "table", table.id, "edit").allowed
    session.execute(
        delete(SpaceGroupMember).where(
            SpaceGroupMember.space_id == space.id, SpaceGroupMember.user_id == editor.id
        )
    )
    session.flush()
    module().ensure_permissions(session, "sales", space.id)
    assert not decision(session, principal(editor), "folder", folder.id, "edit").allowed
    assert not decision(session, principal(editor), "table", table.id, "edit").allowed
    assert module().is_ready(session, "sales", space.id)


def test_resource_acl_initialization_waits_for_real_reports(world):
    space, _ = provision(world, content=False)
    access = module()
    assert not access.is_ready(world[0], "sales", space.id)
    owner = account(world[0], "sales", "owner")
    folder = LibraryEntry(
        id=str(uuid4()),
        space_id=space.id,
        kind="folder",
        name="稍后生成的报表",
        created_by=owner.id,
        updated_by=owner.id,
    )
    world[0].add(folder)
    world[0].flush()
    world[0].add(
        LibraryEntry(
            id=str(uuid4()),
            space_id=space.id,
            parent_id=folder.id,
            name="晚到的明细表",
            kind="graphic",
            created_by=owner.id,
            updated_by=owner.id,
        )
    )
    world[0].flush()
    access.ensure_permissions(world[0], "sales", space.id)
    assert access.is_ready(world[0], "sales", space.id)
    assert "edit" in decisions(world, space, folder, "editor").allowed_actions


def test_changed_password_and_disabled_account_are_preserved(world):
    session = world[0]
    access = module()
    access.ensure_accounts(session, "sales")
    editor = account(session, "sales", "editor")
    users.set_password(session, editor, "user-changed-private-password")
    expected = editor.password_hash
    reader = account(session, "sales", "reader")
    reader.enabled = False
    session.flush()
    access.ensure_accounts(session, "sales")
    assert editor.password_hash == expected and not reader.enabled
    assert (
        users.authenticate(
            session, username=editor.code, password="user-changed-private-password"
        ).id
        == editor.id
    )


def test_missing_credentials_never_resets_an_existing_password(world):
    access = module()
    access.ensure_accounts(world[0], "sales")
    before = account(world[0], "sales", "owner").password_hash
    world[1].unlink()

    access.ensure_accounts(world[0], "sales")
    assert account(world[0], "sales", "owner").password_hash == before


def test_space_with_preset_space_admin_role_still_gets_demo_members(world):

    from modules.governance import preset_roles

    session = world[0]
    access = module()
    owner = access.ensure_accounts(session, "sales")
    space = Space(
        id=str(uuid4()),
        tenant_id="default",
        name="演示 · sales",
        kind="team",
        owner_id=owner.actor_id,
    )
    session.add(space)
    session.flush()
    preset_roles.seed(session, space.id)
    session.flush()
    access.ensure_permissions(session, "sales", space.id)
    preset = session.scalar(
        select(SpaceRole).where(SpaceRole.space_id == space.id, SpaceRole.name == "空间管理员")
    )
    assert preset.system == "space_admin"
    assert session.get(SpaceMemberRole, (space.id, owner.actor_id, preset.id)) is not None


def test_real_account_login_code_collision_is_rejected_without_overwriting(world):
    session = world[0]
    user = users.create_user(
        session,
        "default",
        importlib.import_module("contracts.user").UserCreate(
            code="demo_sales_owner", password="existing-user-private-password"
        ),
    )
    original = user.password_hash
    with pytest.raises(ValueError, match="占用|冲突"):
        module().ensure_accounts(session, "sales")
    assert user.password_hash == original and user.enabled
    assert not world[1].exists()


def test_credentials_path_rejects_symlink_and_repository_storage(world, monkeypatch, tmp_path):
    access = module()
    target = tmp_path / "untouched.json"
    target.write_text("private existing content")
    link = tmp_path / "link.json"
    link.symlink_to(target)
    monkeypatch.setenv("DEMO_CREDENTIALS_FILE", str(link))
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="符号链接|私有"):
        access.ensure_accounts(world[0], "sales")
    assert target.read_text() == "private existing content"
    monkeypatch.setenv("DEMO_CREDENTIALS_FILE", str(access.REPOSITORY / "credentials.json"))
    get_settings.cache_clear()
    with pytest.raises(ValueError, match="仓库"):
        access.ensure_accounts(world[0], "sales")


def test_unknown_scene_or_wrong_space_owner_is_rejected(world):
    access = module()
    with pytest.raises(ValueError, match="场景"):
        access.ensure_accounts(world[0], "other")
    access.ensure_accounts(world[0], "sales")
    space = Space(
        id=str(uuid4()), tenant_id="default", kind="team", name="其他人的空间", owner_id="ordinary"
    )
    world[0].add(space)
    world[0].flush()
    with pytest.raises(ValueError, match="所有者|不属于"):
        access.ensure_permissions(world[0], "sales", space.id)


def test_demo_roles_and_admins_can_read_the_code_repository_old_spaces_get_it_once(world):

    from db.models import AuditLog
    from modules.codebase.service import level_of

    session = world[0]
    admin = users.create_user(
        session,
        "default",
        importlib.import_module("contracts.user").UserCreate(code="code_admin", role="admin"),
    )
    session.add(SpacePerson(tenant_id="default", user_id=admin.id, display_name=admin.code))
    space, _ = provision(world)
    expected = {"owner": "admin", "editor": "edit", "reader": "view"}

    def levels():
        found = {
            r: level_of(session, principal(account(session, "sales", r)), space) for r in expected
        }
        return found, level_of(session, principal(admin), space)

    assert levels() == (expected, "admin")

    for row in [
        *session.scalars(select(SpaceRole).where(SpaceRole.space_id == space.id)),
        *session.scalars(select(SpaceMember).where(SpaceMember.space_id == space.id)),
    ]:
        row.actions = [a for a in row.actions if not a.startswith("code.")]
    session.execute(
        delete(AuditLog).where(AuditLog.action == "demo.access.code", AuditLog.resource == space.id)
    )
    session.flush()

    assert levels() == ({"owner": "admin", "editor": "none", "reader": "none"}, "admin")
    module().ensure_permissions(session, "sales", space.id)
    assert levels() == (expected, "admin")


def test_everyone_joins_demo_space_read_only_once_and_removal_sticks(world):

    from contracts.user import UserCreate
    from modules.governance import spaces as space_service

    session = world[0]
    access = module()
    ordinary = users.create_user(session, "default", UserCreate(code="ordinary_viewer"))
    space, folder = provision(world)
    space.demo = True
    session.flush()

    pending = access.everyone_pending(session, "sales", space.id)
    assert [user.id for user in pending] == [ordinary.id]
    actor = principal(account(session, "sales", "owner"))
    access.open_to(session, "sales", space, ordinary, actor)

    reader_group = access._id("sales", "group", "reader")
    assert session.get(SpaceGroupMember, (space.id, reader_group, ordinary.id)) is not None
    assert decision(session, principal(ordinary), "folder", folder.id, "view").allowed
    assert not decision(session, principal(ordinary), "folder", folder.id, "edit").allowed
    listed = space_service.list_spaces(session, principal(ordinary))
    assert [(s.id, s.demo) for s in listed if s.id == space.id] == [(space.id, True)]
    assert access.everyone_pending(session, "sales", space.id) == []

    session.execute(
        delete(SpaceGroupMember).where(
            SpaceGroupMember.space_id == space.id, SpaceGroupMember.user_id == ordinary.id
        )
    )
    session.execute(
        delete(SpaceMember).where(
            SpaceMember.space_id == space.id, SpaceMember.user_id == ordinary.id
        )
    )
    session.flush()
    assert access.everyone_pending(session, "sales", space.id) == []


def test_unrestricted_demo_space_lets_everyone_in_without_permission_table(
    world, tmp_path, monkeypatch
):

    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.user import UserCreate
    from modules.demo import seeder

    session = world[0]
    users.create_user(session, "default", UserCreate(code="ordinary_investor_viewer"))
    space, _ = provision(world, "investor")
    space.demo = True
    session.flush()
    monkeypatch.setattr(seeder, "_space_id", lambda scenario: space.id)
    factory = sessionmaker(
        bind=session.connection(), join_transaction_mode="create_savepoint", expire_on_commit=False
    )
    scene = SimpleNamespace(key="investor", datasets=())
    assert seeder.ensure_everyone(factory, tmp_path, [scene]) == [
        "investor:ordinary_investor_viewer"
    ]
    assert module().everyone_pending(session, "investor", space.id) == []
    assert seeder.ensure_everyone(factory, tmp_path, [scene]) == []
