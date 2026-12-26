from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest
from sqlalchemy import select

from contracts.authorization import CAPABILITIES
from contracts.errors import ForbiddenError
from db.authorization_models import SpaceGroup, SpaceGroupRole, SpaceMemberRole, SpaceRole
from db.space_models import SpaceMember
from modules.codebase.codecs import report_id
from modules.governance import preset_roles
from modules.governance.authorization import require_resource
from modules.governance.tokens import Principal
from tests import test_space_authorization as base
from tests.test_code_deploy import (  # noqa: F401  pytest
    chart,
    codes,
    dataset,
    default_env,
    env,
    model,
    request,
    run,
    ship,
)
from tests.test_code_repository import Env

authorization_api = base.authorization_api
pytestmark = pytest.mark.integration


VIEWER = {
    "reports.view",
    "reports.use",
    "reports.create",
    "reports.edit",
    "reports.copy",
    "folders.create",
    "models.use",
    "code.edit",
}

OLD_VIEWER = {"reports.view", "reports.use", "models.use", "code.view"}
OLD_EDITOR = OLD_VIEWER | {
    "reports.create",
    "reports.edit",
    "reports.copy",
    "folders.create",
    "code.edit",
}
ADMIN = OLD_EDITOR | {
    "reports.delete",
    "reports.publish",
    "reports.share",
    "reports.manage",
    "reports.audit",
    "folders.edit",
    "folders.delete",
    "folders.manage",
    "code.review",
    "portal.edit",
}


BUILDER = {
    f"{module}.{action}"
    for module, actions in {
        "reports": "view use create edit delete publish share copy export manage",
        "folders": "view create edit delete manage",
        "models": "view use preview create edit delete publish copy export manage",
        "datasets": "view use preview create edit delete run publish schedule export manage",
        "tables": "view use preview create edit delete export manage",
    }.items()
    for action in actions.split()
} | {
    "connections.view",
    "connections.use",
    "connections.preview",
    "connections.create",
    "connections.edit",
    "connections.delete",
    "credentials.view",
    "credentials.use",
    "credentials.create",
    "credentials.edit",
    "credentials.delete",
    "code.edit",
    "rowpolicy.manage",
    "rowpolicy.bind",
    "portal.edit",
    "alerts.edit",
    "workflows.view",
}

UPKEEP = set(preset_roles.CONNECTION_UPKEEP)
SPACE_ADMIN = set(CAPABILITIES)
NAMES = {
    "report_viewer": "报表用户",
    "report_admin": "报表管理员",
    "data_analyst": "数据分析师",
    "data_engineer": "数仓开发",
    "space_admin": "空间管理员",
}
OLD_NAMES = {
    "report_viewer": "报表查看人员",
    "report_editor": "报表编辑员",
    "report_admin": "报表管理员",
}
REPORT_ROLES = ("report_viewer", "report_admin")
DATA_MODULES = {"datasets", "tables", "workflows"}


def roles_of(client, auth, sid, user="owner") -> list[dict]:
    response = client.get(f"/api/v1/spaces/{sid}/roles", headers=auth(user))
    assert response.status_code == 200, response.text
    return response.json()


def presets_of(client, auth, sid) -> dict[str, dict]:
    return {r["system"]: r for r in roles_of(client, auth, sid) if r["system"]}


def test_new_team_space_has_the_preset_roles(authorization_api):
    client, auth, sid, *_ = authorization_api
    roles = presets_of(client, auth, sid)
    assert {key: r["name"] for key, r in roles.items()} == NAMES
    assert set(roles["report_viewer"]["actions"]) == VIEWER
    assert set(roles["report_admin"]["actions"]) == ADMIN
    assert set(roles["space_admin"]["actions"]) == SPACE_ADMIN
    assert (
        set(roles["data_analyst"]["actions"]) == set(roles["data_engineer"]["actions"]) == BUILDER
    )

    for key in REPORT_ROLES:
        assert not {"reports.export", "models.export"} & set(roles[key]["actions"]), key

    for key in REPORT_ROLES:
        assert not {"rowpolicy.manage", "rowpolicy.bind"} & set(roles[key]["actions"]), key
    for key in ("data_analyst", "data_engineer"):
        assert {"rowpolicy.manage", "rowpolicy.bind"} <= set(roles[key]["actions"]), key

    for key in REPORT_ROLES:
        assert not {a for a in roles[key]["actions"] if a.split(".")[0] in DATA_MODULES}, key

    assert not {a for a in BUILDER if a.split(".")[0] in {"members", "roles", "access"}}
    assert {a for a in BUILDER if a.startswith("workflows.")} == {"workflows.view"}

    assert UPKEEP <= BUILDER
    assert (
        not {
            "connections.manage",
            "connections.share",
            "credentials.manage",
            "credentials.share",
            "credentials.reveal",
        }
        & BUILDER
    )

    made = client.post(
        f"/api/v1/spaces/{sid}/roles",
        headers=auth(),
        json={"name": "自建", "actions": ["reports.view"]},
    )
    assert made.status_code == 201 and made.json()["system"] is None


def test_presets_are_the_single_source_of_truth_for_the_tests_above():

    assert {k: (name, set(actions)) for k, (name, actions) in preset_roles.PRESETS.items()} == {
        "report_viewer": (NAMES["report_viewer"], VIEWER),
        "report_admin": (NAMES["report_admin"], ADMIN),
        "data_analyst": (NAMES["data_analyst"], BUILDER),
        "data_engineer": (NAMES["data_engineer"], BUILDER),
        "space_admin": (NAMES["space_admin"], SPACE_ADMIN),
    }


def test_preset_role_cannot_be_deleted_or_renamed_but_actions_can_change(authorization_api):
    client, auth, sid, *_ = authorization_api
    viewer = presets_of(client, auth, sid)["report_viewer"]
    url = f"/api/v1/spaces/{sid}/roles/{viewer['id']}"
    deleted = client.delete(url, headers=auth())
    assert deleted.status_code == 400 and "预置角色不能删除" in deleted.text
    renamed = client.put(
        url,
        headers=auth(),
        json={
            "name": "改个名",
            "description": viewer["description"],
            "actions": viewer["actions"],
            "expected_revision": viewer["revision"],
        },
    )
    assert renamed.status_code == 400 and "预置角色不能改名" in renamed.text

    widened = client.put(
        url,
        headers=auth(),
        json={
            "name": viewer["name"],
            "description": "",
            "actions": [*viewer["actions"], "reports.export"],
            "expected_revision": viewer["revision"],
        },
    )
    assert widened.status_code == 200, widened.text
    assert "reports.export" in widened.json()["actions"]
    assert widened.json()["system"] == "report_viewer"
    assert presets_of(client, auth, sid)["report_viewer"]["id"] == viewer["id"]


def test_a_custom_role_cannot_take_a_preset_name(authorization_api):

    client, auth, sid, *_ = authorization_api
    clash = client.post(
        f"/api/v1/spaces/{sid}/roles",
        headers=auth(),
        json={"name": NAMES["report_admin"], "actions": []},
    )
    assert clash.status_code == 409, clash.text


def test_seed_is_idempotent_and_skips_a_name_the_space_already_uses(authorization_api):

    client, auth, sid, mid, sessions, tenant = authorization_api
    with sessions() as session:
        session.info["tenant_id"] = tenant
        for row in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid)):
            if row.system:
                session.delete(row)
        session.flush()
        session.add(
            SpaceRole(
                space_id=sid,
                id="custom-admin",
                name=NAMES["report_admin"],
                description="用户自建",
                actions=["reports.view"],
            )
        )
        session.flush()
        preset_roles.seed(session, sid)
        preset_roles.seed(session, sid)
        rows = {
            r.name: r for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
        }
    assert rows[NAMES["report_admin"]].id == "custom-admin"
    assert rows[NAMES["report_admin"]].system is None
    assert rows[NAMES["report_admin"]].actions == ["reports.view"]
    assert rows[NAMES["report_viewer"]].system == "report_viewer"
    assert rows[NAMES["space_admin"]].system == "space_admin"


def test_a_new_personal_space_gets_the_presets_too(authorization_api):
    client, auth, *_ = authorization_api
    spaces = client.get("/api/v1/spaces", headers=auth("newcomer")).json()
    personal = next(s for s in spaces if s["kind"] == "personal")
    roles = {
        r["system"]: r
        for r in client.get(
            f"/api/v1/spaces/{personal['id']}/roles", headers=auth("newcomer")
        ).json()
        if r["system"]
    }
    assert {key: r["name"] for key, r in roles.items()} == NAMES


def test_migration_backfill_skips_a_space_that_already_has_a_role_with_the_same_name(
    authorization_api,
):

    client, auth, sid, mid, sessions, tenant = authorization_api
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location(
        "migration_0143", path / "0143_space_preset_roles.py"
    )
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with sessions() as session:
        session.info["tenant_id"] = tenant
        for row in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid)):
            if row.system:
                session.delete(row)
        session.flush()
        session.add(
            SpaceRole(
                space_id=sid,
                id="custom-admin",
                name=NAMES["report_admin"],
                description="用户自建",
                actions=["reports.view"],
            )
        )
        session.flush()
        migration.backfill(session.execute)
        migration.backfill(session.execute)
        rows = {
            r.name: r for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
        }
    assert rows[OLD_NAMES["report_admin"]].id == "custom-admin"
    assert rows[OLD_NAMES["report_admin"]].system is None
    assert rows[OLD_NAMES["report_admin"]].actions == ["reports.view"]
    assert {r.system for r in rows.values() if r.system} == {"report_viewer", "report_editor"}
    assert set(rows[OLD_NAMES["report_viewer"]].actions) == OLD_VIEWER


def assign(env: Env, user: str, role_id: str) -> None:  # noqa: F811
    env.client.get("/api/v1/spaces", headers=env.auth(user))
    response = env.client.put(
        f"/api/v1/spaces/{env.sid}/members/{user}",
        headers=env.auth(),
        json={"actions": [], "role_ids": [role_id]},
    )
    assert response.status_code == 200, response.text


def preset_id(env: Env, key: str) -> str:  # noqa: F811
    rows = env.client.get(f"/api/v1/spaces/{env.sid}/roles", headers=env.auth()).json()
    return next(r["id"] for r in rows if r["system"] == key)


def deploy_dashboard(env: Env) -> tuple[str, str, str]:  # noqa: F811

    sales, finance = codes(env)
    board = {
        "kind": "dashboard",
        "config": {
            "tiles": [
                {
                    "type": "saved_chart",
                    "uuid": "t1",
                    "x": 0,
                    "y": 0,
                    "w": 6,
                    "h": 3,
                    "properties": {
                        "title": "",
                        "savedChartUuid": report_id(env.sid, "chart", "monthly"),
                    },
                }
            ],
            "filters": {"dimensions": [], "metrics": []},
            "tabs": [],
        },
    }
    ship(
        env,
        [
            ("dataset", sales, dataset(env), {}),
            ("model", finance, model(env), {}),
            ("chart", "monthly", chart(env), {"name": "月度成交"}),
            ("dashboard", "overview", board, {"name": "经营总览"}),
        ],
    )
    assert run(env, request(env)).status == "succeeded"
    return (
        finance,
        report_id(env.sid, "chart", "monthly"),
        report_id(env.sid, "dashboard", "overview"),
    )


def test_report_page_needs_code_view_so_the_viewer_template_has_it(env: Env) -> None:  # noqa: F811

    bare = env.client.post(
        f"/api/v1/spaces/{env.sid}/roles",
        headers=env.auth(),
        json={"name": "只有报表", "actions": ["reports.view", "reports.use", "models.use"]},
    )
    assert bare.status_code == 201, bare.text
    assign(env, "bare", bare.json()["id"])
    assign(env, "viewer", preset_id(env, "report_viewer"))
    assert env.call("GET", "/resources", "bare").status_code == 403
    assert env.call("GET", "/resources", "viewer").status_code == 200


def test_viewer_can_open_published_report_and_save_its_own(env: Env) -> None:  # noqa: F811

    _, chart_id, board_id = deploy_dashboard(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    files = f"/api/v1/spaces/{env.sid}/files"
    assert env.client.get(f"{files}/{board_id}", headers=env.auth("viewer")).status_code == 200
    assert env.client.get(f"{files}/{chart_id}", headers=env.auth("viewer")).status_code == 200
    assert env.call("GET", "/resources/dashboard/overview", "viewer").status_code == 200
    assert env.call("POST", "/changes", "viewer", json={"title": "想改"}).status_code in (200, 201)


def test_viewer_can_use_the_assistants_read_tools_but_not_export(env: Env) -> None:  # noqa: F811

    finance, _, board_id = deploy_dashboard(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    headers = env.auth("viewer") | {"X-Shuzi-Space": env.sid}
    call = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {"name": "report_get", "arguments": {"report_id": board_id}},
    }
    result = env.client.post("/api/v1/mcp", json=call, headers=headers).json()["result"]
    assert not result.get("isError"), result
    assert result["structuredContent"]["name"] == "经营总览"

    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        viewer = Principal(
            actor_type="user", actor_id="viewer", role="viewer", tenant_id=env.tenant
        )
        assert require_resource(session, viewer, "model", finance, "use").id == finance
        with pytest.raises(ForbiddenError):
            require_resource(session, viewer, "model", finance, "export")
    denied = env.client.get(
        "/api/v1/query/export/check", params={"model_id": finance}, headers=env.auth("viewer")
    )
    assert denied.status_code == 403


def test_report_user_can_change_but_cannot_approve(env: Env) -> None:  # noqa: F811
    assign(env, "editor", preset_id(env, "report_viewer"))
    change = env.change("editor", "改报表")
    env.write(change, "README.md", "hello", "editor")
    env.ok("POST", f"/changes/{change}/submit", "editor")
    approved = env.call("POST", f"/changes/{change}/reviews", "editor", json={"state": "approved"})
    assert approved.status_code == 403, approved.text


def test_admin_can_approve_own_change(env: Env) -> None:  # noqa: F811

    assign(env, "boss", preset_id(env, "report_admin"))

    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": False,
            "allow_self_approval": True,
        },
    )
    change = env.change("boss", "自己改")
    env.write(change, "README.md", "hello", "boss")
    env.ok("POST", f"/changes/{change}/submit", "boss")
    env.ok("POST", f"/changes/{change}/reviews", "boss", json={"state": "approved"})
    merged = env.ok("POST", f"/changes/{change}/merge", "boss")
    assert merged["status"] == "merged"


def test_the_frontend_translates_the_descriptions_the_backend_seeds():

    source = Path(__file__).parent.parent.parent / "frontend" / "lib" / "preset-roles.ts"
    text = source.read_text(encoding="utf-8")
    for description in preset_roles.DESCRIPTIONS.values():
        assert description in text, description


def test_preset_role_descriptions_use_the_publish_vocabulary() -> None:

    for key, text in preset_roles.DESCRIPTIONS.items():
        assert not any(word in text for word in ("变更", "提交审核", "合并")), (key, text)
    assert "批准" in preset_roles.DESCRIPTIONS["report_admin"]


def test_text_migration_only_updates_default_descriptions(authorization_api) -> None:

    client, auth, sid, mid, sessions, tenant = authorization_api
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location(
        "migration_0146", path / "0146_preset_role_text.py"
    )
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    old = {key: before for key, before, _after in migration.TEXTS}
    new = {key: after for key, _before, after in migration.TEXTS}
    with sessions() as session:
        session.info["tenant_id"] = tenant
        rows = {
            r.system: r
            for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
            if r.system
        }
        if "report_editor" not in rows:
            rows["report_editor"] = SpaceRole(
                space_id=sid, id="legacy-editor", name=OLD_NAMES["report_editor"],
                description="", actions=sorted(OLD_EDITOR), system="report_editor",
            )  # fmt: skip
            session.add(rows["report_editor"])
        rows["report_editor"].description = old["report_editor"]
        rows["report_admin"].description = "管理员自己写的说明"
        session.flush()
        migration.update(session.execute)
        migration.update(session.execute)
        session.expire_all()
        assert rows["report_editor"].description == new["report_editor"]
        assert rows["report_admin"].description == "管理员自己写的说明"
        migration.update(session.execute, forward=False)
        session.expire_all()
        assert rows["report_editor"].description == old["report_editor"]
        assert rows["report_admin"].description == "管理员自己写的说明"
        session.rollback()


def load_bind_migration():
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location(
        "migration_0181", path / "0181_rowpolicy_bind_presets.py"
    )
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_rowpolicy_migration_only_extends_roles_still_on_the_old_default(
    authorization_api,
) -> None:

    client, auth, sid, mid, sessions, tenant = authorization_api
    migration = load_bind_migration()
    old = list(migration.OLD_BUILDER)
    new = ["rowpolicy.manage", "rowpolicy.bind"]
    with sessions() as session:
        session.info["tenant_id"] = tenant
        rows = {
            r.system: r
            for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
            if r.system
        }
        analyst, engineer, viewer = (
            rows["data_analyst"],
            rows["data_engineer"],
            rows["report_viewer"],
        )
        analyst.actions = sorted(old)
        engineer.actions = [*old[:-1], "reports.view"]
        viewer_actions = list(viewer.actions)
        analyst.revision = engineer.revision = 1
        session.flush()
        migration.update(session.execute)
        migration.update(session.execute)
        session.expire_all()
        assert set(analyst.actions) == set(old) | set(new)
        assert len(analyst.actions) == len(old) + 2, "跑两遍不重复追加"
        assert analyst.revision == 2
        assert engineer.actions == [*old[:-1], "reports.view"]
        assert engineer.revision == 1
        assert viewer.actions == viewer_actions
        migration.update(session.execute, forward=False)
        session.expire_all()
        assert set(analyst.actions) == set(old)
        assert engineer.actions == [*old[:-1], "reports.view"]
        session.rollback()


def test_the_migrations_frozen_old_default_matches_the_previous_template() -> None:

    migration = load_bind_migration()
    assert set(migration.OLD_BUILDER) == BUILDER - UPKEEP - {
        "rowpolicy.manage",
        "rowpolicy.bind",
        "portal.edit",
        "alerts.edit",
        "workflows.view",
    }
    assert len(migration.OLD_BUILDER) == len(set(migration.OLD_BUILDER))


def load_portal_migration():
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location("migration_0183", path / "0183_report_portal.py")
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_portal_migration_only_extends_roles_still_on_the_old_default(authorization_api) -> None:

    client, auth, sid, mid, sessions, tenant = authorization_api
    migration = load_portal_migration()
    with sessions() as session:
        session.info["tenant_id"] = tenant
        rows = {
            r.system: r
            for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
            if r.system
        }
        admin, analyst, engineer, viewer = (
            rows["report_admin"],
            rows["data_analyst"],
            rows["data_engineer"],
            rows["report_viewer"],
        )
        admin.actions = sorted(migration.OLD["report_admin"])
        analyst.actions = list(reversed(migration.OLD["data_analyst"]))
        engineer.actions = [*migration.OLD["data_engineer"][:-1]]
        viewer_actions = list(viewer.actions)
        admin.revision = analyst.revision = engineer.revision = 1
        session.flush()
        migration.update(session.execute)
        migration.update(session.execute)
        session.expire_all()
        assert set(admin.actions) == set(migration.OLD["report_admin"]) | {"portal.edit"}
        assert analyst.actions.count("portal.edit") == 1 and analyst.revision == 2
        assert "portal.edit" not in engineer.actions and engineer.revision == 1
        assert viewer.actions == viewer_actions
        migration.update(session.execute, forward=False)
        session.expire_all()
        assert set(admin.actions) == set(migration.OLD["report_admin"])
        session.rollback()


def test_the_portal_migrations_frozen_defaults_match_the_previous_templates() -> None:
    migration = load_portal_migration()
    assert set(migration.OLD["report_admin"]) == ADMIN - {"portal.edit"}
    assert set(migration.OLD["data_analyst"]) == BUILDER - UPKEEP - {
        "portal.edit",
        "alerts.edit",
        "workflows.view",
    }


def load_alerts_migration():
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location("migration_0188", path / "0188_task_alerts.py")
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_alerts_migration_only_extends_builders_still_on_the_old_default(authorization_api) -> None:

    client, auth, sid, mid, sessions, tenant = authorization_api
    migration = load_alerts_migration()
    with sessions() as session:
        session.info["tenant_id"] = tenant
        rows = {
            r.system: r
            for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
            if r.system
        }
        analyst, engineer, admin = rows["data_analyst"], rows["data_engineer"], rows["report_admin"]
        analyst.actions = sorted(migration.OLD_BUILDER)
        engineer.actions = list(migration.OLD_BUILDER[:-1])
        admin_actions = list(admin.actions)
        analyst.revision = engineer.revision = 1
        session.flush()
        migration.update(session.execute)
        migration.update(session.execute)
        session.expire_all()
        assert analyst.actions.count("alerts.edit") == 1 and analyst.revision == 2
        assert "alerts.edit" not in engineer.actions and engineer.revision == 1
        assert admin.actions == admin_actions
        migration.update(session.execute, forward=False)
        session.expire_all()
        assert set(analyst.actions) == set(migration.OLD_BUILDER)
        session.rollback()


def test_the_alerts_migrations_frozen_default_matches_the_previous_template() -> None:
    assert set(load_alerts_migration().OLD_BUILDER) == BUILDER - UPKEEP - {
        "alerts.edit",
        "workflows.view",
    }


def load_redraw_migration():
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location("migration_0189", path / "0189_role_redraw.py")
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def _before_0189(session, sid: str):

    migration = load_redraw_migration()
    rows = {
        r.system: r
        for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
        if r.system
    }
    session.delete(rows.pop("space_admin"))
    session.flush()
    viewer = rows["report_viewer"]
    viewer.name, viewer.description = migration.VIEWER_NAME[0], migration.VIEWER_DESC[0]
    viewer.actions = list(migration.OLD_VIEWER)
    for key in ("data_analyst", "data_engineer"):
        rows[key].actions = list(migration.OLD_BUILDER)
    editor = SpaceRole(
        space_id=sid,
        id="old-editor",
        name=migration.EDITOR_NAME,
        description=migration.EDITOR_DESC,
        actions=list(migration.OLD_EDITOR),
        system="report_editor",
    )
    session.add(editor)
    session.flush()
    return migration, rows, editor


def _roles(session, sid: str) -> dict[str, SpaceRole]:
    return {
        r.system or r.id: r
        for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
    }


def test_0189_默认的编辑员并进报表用户_分配跟过去_建设者补工作流查看_种入空间管理员(
    authorization_api,
):
    client, auth, sid, mid, sessions, tenant = authorization_api
    with sessions() as session:
        session.info["tenant_id"] = tenant
        migration, rows, editor = _before_0189(session, sid)
        session.add(SpaceMemberRole(space_id=sid, user_id="reader", role_id=editor.id))
        session.add(SpaceGroup(space_id=sid, id="g-redraw", name="财务组"))
        session.flush()
        session.add(SpaceGroupRole(space_id=sid, group_id="g-redraw", role_id=editor.id))
        session.flush()
        migration.upgrade_roles(session.execute)
        migration.upgrade_roles(session.execute)
        session.expire_all()
        roles = _roles(session, sid)
        viewer = roles["report_viewer"]
        assert "report_editor" not in roles and "old-editor" not in roles
        assert viewer.name == NAMES["report_viewer"] and set(viewer.actions) == VIEWER
        assert viewer.description == preset_roles.DESCRIPTIONS["report_viewer"]
        assert roles["report_admin"].description == preset_roles.DESCRIPTIONS["report_admin"]
        member_roles = session.scalars(
            select(SpaceMemberRole.role_id).where(
                SpaceMemberRole.space_id == sid, SpaceMemberRole.user_id == "reader"
            )
        ).all()
        group_roles = session.scalars(
            select(SpaceGroupRole.role_id).where(
                SpaceGroupRole.space_id == sid, SpaceGroupRole.group_id == "g-redraw"
            )
        ).all()
        assert member_roles == [viewer.id] and group_roles == [viewer.id]
        for key in ("data_analyst", "data_engineer"):
            assert roles[key].actions.count("workflows.view") == 1
        assert set(roles["space_admin"].actions) == SPACE_ADMIN
        assert roles["space_admin"].name == NAMES["space_admin"]
        session.rollback()


def test_0189_改过的不动_编辑员变自建角色_自建同名不覆盖_缺查看的补上(authorization_api):

    client, auth, sid, mid, sessions, tenant = authorization_api
    with sessions() as session:
        session.info["tenant_id"] = tenant
        migration, rows, editor = _before_0189(session, sid)
        rows["report_viewer"].actions = [*migration.OLD_VIEWER, "reports.export"]
        session.add(SpaceMemberRole(space_id=sid, user_id="reader", role_id=editor.id))
        session.add(
            SpaceRole(space_id=sid, id="mine", name=NAMES["space_admin"], actions=["reports.view"])
        )
        session.add(SpaceRole(space_id=sid, id="runner", name="跑数的", actions=["datasets.run"]))
        session.get(SpaceMember, (sid, "delegate")).actions = ["datasets.run"]
        session.flush()
        migration.upgrade_roles(session.execute)
        session.expire_all()
        roles = _roles(session, sid)
        assert set(roles["report_viewer"].actions) == {*migration.OLD_VIEWER, "reports.export"}
        kept = roles["old-editor"]
        assert kept.system is None and set(kept.actions) == set(migration.OLD_EDITOR)
        assert session.get(SpaceMemberRole, (sid, "reader", kept.id)) is not None
        assert roles["mine"].system is None and roles["mine"].actions == ["reports.view"]
        assert "space_admin" not in roles, "名字被占着就不种"
        assert set(roles["runner"].actions) == {"datasets.run", "datasets.view"}
        assert set(session.get(SpaceMember, (sid, "delegate")).actions) == {
            "datasets.run",
            "datasets.view",
        }
        session.rollback()


def test_0189_降级尽力还原(authorization_api):
    client, auth, sid, mid, sessions, tenant = authorization_api
    with sessions() as session:
        session.info["tenant_id"] = tenant
        migration, _rows, _editor = _before_0189(session, sid)
        migration.upgrade_roles(session.execute)
        migration.downgrade_roles(session.execute)
        session.expire_all()
        roles = _roles(session, sid)
        assert roles["report_viewer"].name == OLD_NAMES["report_viewer"]
        assert set(roles["report_viewer"].actions) == OLD_VIEWER
        assert set(roles["report_editor"].actions) == OLD_EDITOR
        assert "space_admin" not in roles
        assert "workflows.view" not in roles["data_analyst"].actions
        session.rollback()


def test_0189_冻结的默认值和模板对得上() -> None:
    migration = load_redraw_migration()
    assert set(migration.NEW_VIEWER) == VIEWER
    assert set(migration.OLD_VIEWER) == OLD_VIEWER and set(migration.OLD_EDITOR) == OLD_EDITOR
    assert set(migration.OLD_BUILDER) == BUILDER - UPKEEP - {"workflows.view"}
    assert set(migration.SPACE_ADMIN) == SPACE_ADMIN
    assert migration.VIEWER_DESC[1] == preset_roles.DESCRIPTIONS["report_viewer"]
    assert migration.ADMIN_DESC[1] == preset_roles.DESCRIPTIONS["report_admin"]
    assert preset_roles.DESCRIPTIONS["space_admin"] == migration.SPACE_ADMIN_DESC


def load_upkeep_migration():
    path = Path(__file__).parent.parent / "db" / "migrations" / "versions"
    spec = importlib.util.spec_from_file_location(
        "migration_0223", path / "0223_builder_connection_upkeep.py"
    )
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_0223_frozen_default_and_additions_match_the_templates() -> None:
    migration = load_upkeep_migration()
    assert set(migration.OLD_BUILDER) == BUILDER - UPKEEP
    assert set(migration.ADD) == UPKEEP


def test_upkeep_migration_only_extends_builders_still_on_the_old_default(
    authorization_api,
) -> None:

    client, auth, sid, mid, sessions, tenant = authorization_api
    migration = load_upkeep_migration()
    with sessions() as session:
        session.info["tenant_id"] = tenant
        rows = {
            r.system: r
            for r in session.scalars(select(SpaceRole).where(SpaceRole.space_id == sid))
            if r.system
        }
        analyst, engineer, admin = rows["data_analyst"], rows["data_engineer"], rows["report_admin"]
        analyst.actions = sorted(migration.OLD_BUILDER)
        engineer.actions = list(migration.OLD_BUILDER[:-1])
        admin_actions = list(admin.actions)
        analyst.revision = engineer.revision = 1
        session.flush()
        migration.update(session.execute)
        migration.update(session.execute)
        session.expire_all()
        assert set(analyst.actions) == set(migration.OLD_BUILDER) | UPKEEP
        assert len(analyst.actions) == len(set(analyst.actions)) and analyst.revision == 2
        assert not UPKEEP & set(engineer.actions) and engineer.revision == 1
        assert admin.actions == admin_actions
        migration.update(session.execute, forward=False)
        session.expire_all()
        assert set(analyst.actions) == set(migration.OLD_BUILDER)
        session.rollback()


def test_viewer_detail_query_needs_model_export(env: Env) -> None:  # noqa: F811

    finance, _, _ = deploy_dashboard(env)
    assign(env, "viewer", preset_id(env, "report_viewer"))
    body = {
        "model_id": finance,
        "view": "revenue",
        "query": {"dimensions": ["revenue.month"], "ungrouped": True, "limit": 10},
    }
    denied = env.client.post("/api/v1/query", json=body, headers=env.auth("viewer"))
    assert denied.status_code == 403, denied.text
    assert "导出" in denied.text
