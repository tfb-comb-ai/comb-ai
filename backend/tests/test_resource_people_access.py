from uuid import uuid4

import pytest
from sqlalchemy import event

from db.authorization_models import SpaceRole
from db.models import SemanticModel
from db.report_models import LibraryEntry, ReportShareGrant
from db.space_models import Space, SpaceMember, SpacePerson
from tests import test_folder_authorization as folders
from tests import test_workflow_folder_authorization as workflows

authorization_api = folders.authorization_api
tree = folders.tree
builders = workflows.builders
workflow_tree = workflows.workflow_tree
pytestmark = pytest.mark.integration


def endpoint(tree, kind, identifier, action="people"):
    return f"/api/v1/spaces/{tree[2]}/resources/{kind}/{identifier}/{action}"


def roster(tree, kind, identifier, actor="owner"):
    response = tree[0].get(endpoint(tree, kind, identifier), headers=tree[1](actor))
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["kind"] == kind and result["resource_id"] == identifier
    assert result["space_id"] == tree[2] and result["total"] == len(result["items"])
    return result, {item["user_id"]: item for item in result["items"]}


def test_delegated_resource_manager_gets_effective_people_without_space_directory_access(tree):
    ids = tree[3]
    folders.role(tree, "delegate", ["reports.manage"])
    folders.role(tree, "reader", ["reports.export"])
    response = folders.save(
        tree,
        "folder",
        ids["root"],
        grants=[
            folders.grant("delegate", ["manage"], scope="descendants"),
            folders.grant("reader", ["view", "export"], scope="descendants"),
        ],
    )
    assert response.status_code == 200, response.text
    result, people = roster(tree, "report", ids["report"], "delegate")
    assert set(people) == {"owner", "reader", "delegate"}
    assert people["owner"]["is_owner"] is True
    assert people["reader"]["is_owner"] is False
    assert {"view", "export"}.issubset(people["reader"]["allowed_actions"])
    assert people["delegate"]["allowed_actions"] == ["manage"]
    for item in result["items"]:
        sources = [source for d in item["explanation"] for source in d["sources"]]
        assert all(source["name"] == "" for source in sources if source["id"] == ids["root"])
    response = tree[0].get(f"/api/v1/spaces/{tree[2]}/members", headers=tree[1]("delegate"))
    assert response.status_code == 403, response.text

    assert (
        tree[0].get(f"/api/v1/spaces/{tree[2]}/groups", headers=tree[1]("delegate")).status_code
        == 200
    )
    response = tree[0].post(
        f"/api/v1/spaces/{tree[2]}/groups", headers=tree[1]("delegate"), json={"name": "不可新增"}
    )
    assert response.status_code == 403, response.text
    response = tree[0].get(endpoint(tree, "report", ids["report"]), headers=tree[1]("reader"))
    assert response.status_code == 403, response.text


def test_people_refresh_distinguishes_removing_direct_rules_from_inherited_rights(tree):
    ids = tree[3]
    folders.role(tree, "reader", ["reports.export"])
    assert (
        folders.save(
            tree, "folder", ids["root"], grants=[folders.grant("reader", ["view", "export"])]
        ).status_code
        == 200
    )
    denied = folders.save(
        tree,
        "report",
        ids["report"],
        grants=[folders.grant("reader", ["export"], effect="deny", scope="self")],
        inherit=True,
    )
    assert denied.status_code == 200, denied.text
    before, people = roster(tree, "report", ids["report"])
    assert "view" in people["reader"]["allowed_actions"]
    assert "export" not in people["reader"]["allowed_actions"]
    decision = next(d for d in people["reader"]["explanation"] if d["action"] == "export")
    assert decision["reason_key"] == "explicit_deny"
    assert folders.save(tree, "report", ids["report"], grants=[], inherit=True).status_code == 200
    after, people = roster(tree, "report", ids["report"])
    assert after["revision"] > before["revision"]
    assert "export" in people["reader"]["allowed_actions"]


def test_people_group_role_revocation_is_immediate(tree):
    client, auth, sid = tree[:3]
    created = client.post(
        f"/api/v1/spaces/{sid}/roles",
        headers=auth(),
        json={"name": "导出", "actions": ["models.export"]},
    ).json()
    group = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={"name": "导出人员", "role_ids": [created["id"]], "member_ids": ["reader"]},
    )
    assert group.status_code == 201, group.text
    _, people = roster(tree, "model", tree[3]["model"])
    assert "export" in people["reader"]["allowed_actions"]
    removed = client.put(
        f"/api/v1/spaces/{sid}/groups/{group.json()['id']}",
        headers=auth(),
        json={
            "name": "导出人员",
            "role_ids": [created["id"]],
            "member_ids": [],
            "expected_revision": group.json()["revision"],
        },
    )
    assert removed.status_code == 200, removed.text
    _, people = roster(tree, "model", tree[3]["model"])
    assert "export" not in people["reader"]["allowed_actions"]


def test_personal_people_includes_explicit_members_without_granting_governance(tree):
    client, auth, _, _, sessions, tenant = tree
    sid = next(
        s["id"]
        for s in client.get("/api/v1/spaces", headers=auth()).json()
        if s["kind"] == "personal"
    )
    folder = str(uuid4())
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(SpaceMember(space_id=sid, user_id="reader", actions=[]))
        session.add(
            LibraryEntry(
                id=folder,
                space_id=sid,
                kind="folder",
                name="个人",
                created_by="owner",
                updated_by="owner",
            )
        )
    path = f"/api/v1/spaces/{sid}/resources/folder/{folder}/people"
    response = client.get(path, headers=auth())
    assert response.status_code == 200, response.text
    assert response.json()["total"] == 2
    assert {item["user_id"] for item in response.json()["items"]} == {"owner", "reader"}
    assert client.get(path, headers=auth("reader")).status_code == 403
    assert client.get(path, headers=auth("delegate")).status_code == 404

    assert client.get(path, headers=auth("delegate", True)).status_code == 200


def test_people_and_export_check_do_not_borrow_shared_source_or_platform_scope(tree):
    client, auth, _, ids, sessions, tenant = tree
    recipient, platform = str(uuid4()), "platform_" + uuid4().hex[:12]
    alias, copied = str(uuid4()), str(uuid4())
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            Space(id=recipient, tenant_id=tenant, kind="team", name="共享接收", owner_id="reader")
        )
        session.add(
            SemanticModel(id=platform, tenant_id=tenant, draft={"name": "平台"}, revision=1)
        )
        source = session.get(LibraryEntry, ids["report"])
        source.published_version = 1
        session.flush()
        session.add(
            ReportShareGrant(
                file_id=source.id, target_space_id=recipient, created_by="owner", allow_copy=True
            )
        )
        session.add_all(
            LibraryEntry(
                id=identifier,
                space_id=recipient,
                kind="graphic",
                name=identifier,
                source_file_id=source.id if identifier == alias else None,
                created_by="reader",
                updated_by="reader",
            )
            for identifier in (alias, copied)
        )
    for suffix in ("people", "export-check"):
        for kind, identifier in (("report", ids["report"]), ("model", platform)):
            response = client.get(
                f"/api/v1/spaces/{recipient}/resources/{kind}/{identifier}/{suffix}",
                headers=auth("reader", True),
            )
            assert response.status_code == 404, response.text
    prefix = f"/api/v1/spaces/{recipient}/resources/report"
    assert (
        client.get(f"{prefix}/{alias}/export-check", headers=auth("reader", True)).status_code
        == 403
    )
    assert (
        client.get(f"{prefix}/{copied}/export-check", headers=auth("reader", True)).status_code
        == 204
    )
    matrix = client.get(f"{prefix}/{alias}/people", headers=auth("reader", True))
    assert matrix.status_code == 200, matrix.text
    assert "export" not in matrix.json()["items"][0]["allowed_actions"]
    decision = next(d for d in matrix.json()["items"][0]["explanation"] if d["action"] == "export")
    assert decision["reason_key"] == "shared_restriction"
    catalog = client.get(
        f"/api/v1/spaces/{recipient}/resources", headers=auth("reader", True)
    ).json()
    assert (
        "export"
        not in next(item for item in catalog["items"] if item["id"] == alias)["permissions"]
    )


def test_export_check_separates_view_from_export_and_rechecks_denial(tree):
    client, auth = tree[:2]
    mid = tree[3]["model"]
    path = endpoint(tree, "model", mid, "export-check")
    assert client.get(path, headers=auth("reader")).status_code == 403
    folders.role(tree, "reader", ["models.export"])
    assert client.get(path, headers=auth("reader")).status_code == 204
    denied = folders.save(
        tree,
        "model",
        mid,
        grants=[folders.grant("reader", ["export"], effect="deny")],
        inherit=True,
    )
    assert denied.status_code == 200, denied.text
    assert client.get(path, headers=auth("reader")).status_code == 403
    assert "view" in folders.access(tree, "model", mid)["allowed_actions"]
    assert (
        client.get(
            endpoint(tree, "folder", tree[3]["root"], "export-check"), headers=auth()
        ).status_code
        == 403
    )


def test_query_export_check_preserves_platform_reader_and_requires_space_use_and_export(
    workflow_tree,
):
    client, auth, session, sid, tag, owner, editor, _, _ = workflow_tree
    platform, mid = f"reader_export_{tag}", f"space_export_{tag}"
    session.add_all(
        [
            SemanticModel(id=platform, tenant_id="default", draft={"name": "平台模型"}, revision=1),
            SemanticModel(
                id=mid, tenant_id="default", space_id=sid, draft={"name": "空间模型"}, revision=1
            ),
        ]
    )
    session.flush()
    path = "/api/v1/query/export/check"
    assert client.get(path, params={"model_id": platform}, headers=auth()).status_code == 204
    assert client.get(path, params={"model_id": mid}, headers=auth()).status_code == 403
    role = session.query(SpaceRole).filter_by(space_id=sid).one()
    role.actions = [*role.actions, "models.export"]
    session.flush()
    assert client.get(path, params={"model_id": mid}, headers=auth()).status_code == 204
    denied = client.put(
        f"/api/v1/spaces/{sid}/resources/model/{mid}/access",
        headers=auth(owner),
        json={
            "expected_revision": 0,
            "inherit": True,
            "grants": [
                {"subject_type": "user", "subject_id": editor, "actions": ["use"], "effect": "deny"}
            ],
        },
    )
    assert denied.status_code == 200, denied.text
    access = client.get(f"/api/v1/spaces/{sid}/resources/model/{mid}/access", headers=auth()).json()
    assert "export" in access["allowed_actions"]
    assert client.get(path, params={"model_id": mid}, headers=auth()).status_code == 403


def test_query_export_check_retains_existing_nondefault_tenant_execution_boundary(tree):
    response = tree[0].get(
        "/api/v1/query/export/check",
        params={"model_id": tree[3]["model"]},
        headers=tree[1]("reader"),
    )
    assert response.status_code == 403


def test_people_query_count_does_not_scale_with_members(tree):
    client, auth, sid, ids, sessions, tenant = tree
    statements = []
    with sessions() as session:
        engine = session.get_bind()

    def capture(_conn, _cursor, statement, _params, _context, _many):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        roster(tree, "model", ids["model"])
        small = len(statements)
        with sessions() as session:
            session.info["tenant_id"] = tenant
            for i in range(25):
                uid = f"person_{i:03}"
                session.add(SpacePerson(tenant_id=tenant, user_id=uid, display_name=uid))
                session.add(SpaceMember(space_id=sid, user_id=uid, actions=[]))
        statements.clear()
        result, _ = roster(tree, "model", ids["model"])
        assert result["total"] == 28
        assert len(statements) <= small + 2
    finally:
        event.remove(engine, "before_cursor_execute", capture)


def test_workflow_debug_download_requires_current_export_beyond_admin_run(workflow_tree):
    client, auth, session, sid, _, owner, editor, _, _ = workflow_tree
    wid = workflows.create_flow(workflow_tree)
    workflows.folder_acl(workflow_tree, [workflows.deny(workflow_tree, ["export"])])
    path = f"/api/v1/flows/{wid}/debug/node/download"
    response = client.get(path, headers=auth(editor, True))
    assert response.status_code == 403, response.text
    workflows.folder_acl(workflow_tree, [])
    assert client.get(path, headers=auth(editor, True)).status_code == 200
    assert client.get(path, headers=auth(editor)).status_code == 403
