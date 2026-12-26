from dataclasses import replace
from uuid import uuid4

import pytest
from sqlalchemy import select

from db.authorization_models import (
    ResourceGrant,
    ResourcePolicy,
    SpaceGroupMember,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import (
    AppUser,
    CollectionJob,
    DatasetCollection,
    SemanticModel,
    TableAsset,
    Workflow,
    WorkflowRun,
)
from db.report_models import LibraryEntry
from db.space_models import Space, SpaceMember, SpacePerson
from modules.governance.tokens import Principal
from tests import test_flow_execution_identity as execution_base
from tests import test_space_authorization as base

authorization_api = base.authorization_api
engine = execution_base.engine
session = execution_base.session
pytestmark = pytest.mark.integration


@pytest.fixture
def personal(authorization_api):
    client, auth, team_id, _, sessions, tenant = authorization_api
    sid = next(
        item["id"]
        for item in client.get("/api/v1/spaces", headers=auth()).json()
        if item["kind"] == "personal"
    )
    ids = {
        kind: str(uuid4())
        for kind in ["root", "child", "report", "model", "table", "collection", "workflow"]
    }
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.add(
            LibraryEntry(
                id=ids["root"],
                space_id=sid,
                kind="folder",
                name="个人协作目录",
                created_by="owner",
                updated_by="owner",
            )
        )
        session.flush()
        session.add(
            LibraryEntry(
                id=ids["child"],
                parent_id=ids["root"],
                space_id=sid,
                kind="folder",
                name="共同子目录",
                created_by="owner",
                updated_by="owner",
            )
        )
        session.flush()
        session.add_all(
            [
                LibraryEntry(
                    id=ids["report"],
                    parent_id=ids["child"],
                    space_id=sid,
                    kind="graphic",
                    name="协作报表",
                    created_by="owner",
                    updated_by="owner",
                ),
                SemanticModel(
                    id=ids["model"],
                    tenant_id=tenant,
                    space_id=sid,
                    draft={"name": "协作模型", "folder_id": ids["child"]},
                    revision=1,
                ),
                TableAsset(
                    id=ids["table"],
                    tenant_id=tenant,
                    space_id=sid,
                    folder_id=ids["child"],
                    name="协作表",
                    table_name="collaboration_table",
                    primary_key=["id"],
                    columns=[{"column": "id", "type": "integer", "nullable": False}],
                ),
                DatasetCollection(
                    id=ids["collection"],
                    tenant_id=tenant,
                    space_id=sid,
                    draft={"name": "协作数据集", "folder_id": ids["child"]},
                ),
                Workflow(
                    id=ids["workflow"],
                    tenant_id=tenant,
                    space_id=sid,
                    folder_id=ids["child"],
                    name="协作流程",
                    enabled=False,
                ),
            ]
        )
    yield client, auth, sid, ids, sessions, tenant, team_id
    with sessions() as session:
        session.info["tenant_id"] = tenant
        for model, kind in [
            (TableAsset, "table"),
            (DatasetCollection, "collection"),
            (Workflow, "workflow"),
        ]:
            row = session.get(model, ids[kind])
            if row is not None:
                session.delete(row)


def invite(env, user="reader", *, actions=None, roles=None, actor="owner"):
    body = {"actions": actions or []}
    if roles is not None:
        body["role_ids"] = roles
    return env[0].put(f"/api/v1/spaces/{env[2]}/members/{user}", headers=env[1](actor), json=body)


def role(env, name, actions):
    result = env[0].post(
        f"/api/v1/spaces/{env[2]}/roles", headers=env[1](), json={"name": name, "actions": actions}
    )
    assert result.status_code == 201, result.text
    return result.json()


def resource_access(env, kind="report", *, user="reader", actor="owner"):
    result = env[0].get(
        f"/api/v1/spaces/{env[2]}/resources/{kind}/{env[3][kind]}/access",
        headers=env[1](actor),
        params={"user_id": user},
    )
    assert result.status_code == 200, result.text
    return result.json()


def test_invited_personal_space_is_discoverable_without_changing_ownership(personal):
    client, auth, sid, ids, sessions, tenant, team_id = personal
    before = client.get("/api/v1/spaces", headers=auth("reader")).json()
    own = next(item for item in before if item["kind"] == "personal")
    assert sid != own["id"] and sid not in {item["id"] for item in before}
    response = invite(personal)
    assert response.status_code == 200, response.text
    assert response.json()["actions"] == [] and response.json()["role_ids"] == []
    after = client.get("/api/v1/spaces", headers=auth("reader"), params={"counts": "true"}).json()
    joined = next(item for item in after if item["id"] == sid)
    assert joined["kind"] == "personal" and joined["owner_id"] == "owner"
    assert joined["owner_name"] == "owner" and joined["member_count"] == 2
    assert own["id"] in {item["id"] for item in after}
    assert (
        client.get("/api/v1/spaces", headers=auth("reader"), params={"counts": "true"}).json()
        == after
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        from modules.governance.spaces import reachable_ids

        principal = Principal(actor_type="user", actor_id="reader", role="viewer", tenant_id=tenant)
        assert {sid, own["id"], team_id}.issubset(reachable_ids(session, principal))
        assert (
            session.scalar(
                select(Space.id).where(
                    Space.tenant_id == tenant, Space.kind == "personal", Space.owner_id == "reader"
                )
            )
            == own["id"]
        )
    catalog = client.get(f"/api/v1/spaces/{sid}/resources", headers=auth("reader"))
    assert catalog.status_code == 200, catalog.text
    resources = {item["id"]: item for item in catalog.json()["items"]}
    for kind in ["report", "model"]:
        assert resources[ids[kind]]["parent_id"] == ids["child"]
        assert "manage" not in resources[ids[kind]]["permissions"]

    for kind in ["table", "collection", "workflow"]:
        assert ids[kind] not in resources, kind


def test_personal_owner_name_comes_only_from_reachable_space_tenant(personal):
    client, auth, sid, _, sessions, tenant, _ = personal
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.get(SpacePerson, (tenant, "owner")).display_name = "个人空间负责人"
        session.add(
            SpacePerson(tenant_id=tenant + "_foreign", user_id="owner", display_name="其它租户同ID")
        )
    own = next(
        item for item in client.get("/api/v1/spaces", headers=auth()).json() if item["id"] == sid
    )
    assert own["owner_name"] == "owner"
    assert invite(personal).status_code == 200
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.get(SpacePerson, (tenant, "owner")).display_name = "个人空间负责人"
    joined = next(
        item
        for item in client.get("/api/v1/spaces", headers=auth("reader")).json()
        if item["id"] == sid
    )
    assert joined["owner_name"] == "个人空间负责人"
    assert sid not in {
        item["id"] for item in client.get("/api/v1/spaces", headers=auth("outsider")).json()
    }
    with sessions() as session:
        session.info["tenant_id"] = tenant
        session.delete(session.get(SpacePerson, (tenant + "_foreign", "owner")))


def test_personal_roles_and_groups_grant_operations_without_inviting_other_people(personal):
    client, auth, sid = personal[:3]

    editor = role(
        personal,
        "协作分析师",
        ["reports.edit", "reports.manage", "reports.export", "models.export"],
    )
    assert invite(personal).status_code == 200
    result = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={"name": "个人空间协作组", "member_ids": ["reader"], "role_ids": [editor["id"]]},
    )
    assert result.status_code == 201, result.text
    access = resource_access(personal)
    assert {"edit", "export"}.issubset(access["allowed_actions"])
    assert any(
        source["kind"] == "group_role"
        for decision in access["explanation"]
        if decision["action"] == "edit"
        for source in decision["sources"]
    )
    assert client.get(f"/api/v1/spaces/{sid}/members", headers=auth("reader")).status_code == 403
    assert invite(personal, "delegate", actor="reader").status_code == 403
    assert (
        client.get(f"/api/v1/spaces/{sid}/resources", headers=auth("delegate")).status_code == 404
    )


def save_acl(env, kind, grants, *, inherit=True, revision=0):
    return env[0].put(
        f"/api/v1/spaces/{env[2]}/resources/{kind}/{env[3][kind]}/access",
        headers=env[1](),
        json={"inherit": inherit, "grants": grants, "expected_revision": revision},
    )


def grant(subject, actions, *, subject_type="user", effect="allow", scope="self"):
    return {
        "subject_type": subject_type,
        "subject_id": subject,
        "actions": actions,
        "effect": effect,
        "apply_to": scope,
    }


def test_personal_acl_does_not_create_operation_capabilities(personal):
    assert invite(personal).status_code == 200
    saved = save_acl(personal, "report", [grant("reader", ["view", "edit", "export"])])
    assert saved.status_code == 200, saved.text
    access = resource_access(personal)
    assert "view" in access["allowed_actions"]
    for action in ["edit", "export"]:
        decision = next(item for item in access["explanation"] if item["action"] == action)
        assert decision["allowed"] is False and decision["reason_key"] == "operation_missing"
    editor = role(personal, "报表编辑导出", ["reports.edit", "reports.export"])
    assert invite(personal, roles=[editor["id"]]).status_code == 200
    assert {"edit", "export"}.issubset(resource_access(personal)["allowed_actions"])


def test_personal_directory_deny_is_shared_across_all_modules_and_stays_local(personal):
    client, auth, sid, ids, _, _, team_id = personal
    assert invite(personal).status_code == 200
    saved = client.put(
        f"/api/v1/spaces/{sid}/resources/folder/{ids['root']}/access",
        headers=auth(),
        json={
            "inherit": True,
            "grants": [
                grant("reader", ["view", "use", "preview"], effect="deny", scope="descendants")
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    for kind in ["report", "model", "table", "collection", "workflow"]:
        access = resource_access(personal, kind)
        assert "view" not in access["allowed_actions"]
        decision = next(item for item in access["explanation"] if item["action"] == "view")
        assert decision["reason_key"] == "explicit_deny"
    foreign = client.get(
        f"/api/v1/spaces/{team_id}/resources/report/{ids['report']}/access", headers=auth()
    )
    assert foreign.status_code == 404
    catalog = client.get(f"/api/v1/spaces/{sid}/resources", headers=auth("reader"))
    assert catalog.status_code == 200
    assert {item["id"] for item in catalog.json()["items"]} == {ids["root"]}


def test_personal_resource_manager_sees_people_without_space_governance(personal):
    client, auth, sid, ids = personal[:4]
    manager = role(personal, "单报表授权管理员", ["reports.manage"])
    assert invite(personal, "reader", roles=[manager["id"]]).status_code == 200
    assert invite(personal, "delegate").status_code == 200
    assert (
        save_acl(personal, "report", [grant("reader", ["manage"])], inherit=False).status_code
        == 200
    )
    result = client.get(
        f"/api/v1/spaces/{sid}/resources/report/{ids['report']}/people", headers=auth("reader")
    )
    assert result.status_code == 200, result.text
    assert {person["user_id"] for person in result.json()["items"]} == {
        "owner",
        "reader",
        "delegate",
    }
    assert client.get(f"/api/v1/spaces/{sid}/members", headers=auth("reader")).status_code == 403
    own = client.get(f"/api/v1/spaces/{sid}/members/reader/access", headers=auth("reader"))
    assert own.status_code == 200, own.text
    report = next(item for item in own.json()["resources"] if item["id"] == ids["report"])
    assert report["permissions"] == ["manage"] and report["can_manage"] is True
    assert "definition" not in report and "draft" not in report


def test_personal_governance_cannot_escalate_or_change_owner_lifecycle(personal):
    client, auth, sid, _, sessions, tenant, _ = personal
    limited = role(personal, "成员管理员", ["members.manage"])
    privileged = role(personal, "高级协作者", ["reports.edit", "reports.export"])
    assert invite(personal, "reader", roles=[privileged["id"]]).status_code == 200
    assert invite(personal, "delegate", roles=[limited["id"]]).status_code == 200
    assert invite(personal, "reader", roles=[], actor="delegate").status_code == 403
    assert (
        client.delete(f"/api/v1/spaces/{sid}/members/reader", headers=auth("delegate")).status_code
        == 403
    )
    with sessions() as session:
        session.info["tenant_id"] = tenant
        assert session.get(SpaceMemberRole, (sid, "reader", privileged["id"])) is not None
    assert invite(personal, "owner").status_code == 409
    assert client.delete(f"/api/v1/spaces/{sid}/members/owner", headers=auth()).status_code == 409
    invalid = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={"name": "非成员组", "member_ids": ["outsider"]},
    )
    assert invalid.status_code == 400
    assert sid not in {
        item["id"] for item in client.get("/api/v1/spaces", headers=auth("outsider")).json()
    }
    assert (
        client.post(
            f"/api/v1/spaces/{sid}/transfer",
            headers=auth(),
            json={"new_owner_id": "reader", "expected_revision": 1, "reason": "个人空间不移交"},
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"/api/v1/spaces/{sid}", headers=auth(), json={"expected_revision": 1, "archived": True}
        ).status_code
        == 400
    )


def test_personal_member_removal_revokes_and_reinvitation_does_not_restore(personal):
    client, auth, sid, ids, sessions, tenant, team_id = personal
    editor = role(personal, "独立编辑者", ["reports.edit", "reports.export"])
    assert invite(personal, "reader", roles=[editor["id"]]).status_code == 200
    assert invite(personal, "delegate").status_code == 200
    group = client.post(
        f"/api/v1/spaces/{sid}/groups",
        headers=auth(),
        json={
            "name": "共享编辑组",
            "member_ids": ["reader", "delegate"],
            "role_ids": [editor["id"]],
        },
    ).json()
    assert (
        save_acl(
            personal,
            "report",
            [
                grant("reader", ["view", "edit"]),
                grant(group["id"], ["view", "edit", "export"], subject_type="group"),
            ],
        ).status_code
        == 200
    )
    assert "edit" in resource_access(personal)["allowed_actions"]
    assert "export" in resource_access(personal, user="delegate")["allowed_actions"]
    before_revision = resource_access(personal)["revision"]
    removed = client.delete(f"/api/v1/spaces/{sid}/members/reader", headers=auth())
    assert removed.status_code == 204, removed.text
    with sessions() as session:
        session.info["tenant_id"] = tenant
        assert session.get(SpaceMember, (sid, "reader")) is None
        assert session.get(SpaceMemberRole, (sid, "reader", editor["id"])) is None
        assert session.get(SpaceGroupMember, (sid, group["id"], "reader")) is None
        assert session.get(SpaceGroupMember, (sid, group["id"], "delegate")) is not None
        assert session.get(SpaceMember, (team_id, "reader")) is not None
        assert (
            list(
                session.scalars(
                    select(ResourceGrant).where(
                        ResourceGrant.space_id == sid,
                        ResourceGrant.subject_type == "user",
                        ResourceGrant.subject_id == "reader",
                    )
                )
            )
            == []
        )
        assert (
            session.get(ResourcePolicy, (sid, "report", ids["report"])).revision
            == before_revision + 1
        )
    assert "edit" in resource_access(personal, user="delegate")["allowed_actions"]
    for suffix in [
        "resources",
        "members/reader/access",
        f"resources/report/{ids['report']}/access",
        f"resources/report/{ids['report']}/people",
    ]:
        assert (
            client.get(f"/api/v1/spaces/{sid}/{suffix}", headers=auth("reader")).status_code == 404
        )
    assert sid not in {
        item["id"] for item in client.get("/api/v1/spaces", headers=auth("reader")).json()
    }
    assert save_acl(personal, "report", [], revision=before_revision).status_code == 409
    assert invite(personal).status_code == 200
    restored = resource_access(personal)
    assert (
        "view" in restored["allowed_actions"]
        and "edit" not in restored["allowed_actions"]
        and "export" not in restored["allowed_actions"]
    )
    restored_member = next(
        person
        for person in client.get(f"/api/v1/spaces/{sid}/members", headers=auth()).json()
        if person["user_id"] == "reader"
    )
    assert restored_member["role_ids"] == [] and restored_member["group_ids"] == []


@pytest.fixture
def runtime(session):
    tag = uuid4().hex[:10]
    tenant = "default"
    session.info["tenant_id"] = tenant
    owner = AppUser(code="collab-owner-" + tag, tenant_id=tenant, role="admin", enabled=True)
    actor = AppUser(code="collab-member-" + tag, tenant_id=tenant, role="admin", enabled=True)
    session.add_all([owner, actor])
    session.flush()
    space = Space(
        id=str(uuid4()), tenant_id=tenant, kind="personal", name="异步协作", owner_id=owner.id
    )
    session.add(space)
    session.flush()
    session.add(SpaceMember(space_id=space.id, user_id=actor.id, actions=[]))
    role = SpaceRole(
        space_id=space.id,
        id=str(uuid4()),
        name="执行协作者",
        actions=["workflows.run", "models.use", "models.export"],
    )
    workflow = Workflow(
        id="collab-wf-" + tag, tenant_id=tenant, space_id=space.id, name="队列执行", enabled=False
    )
    model = SemanticModel(
        id="collab-model-" + tag,
        tenant_id=tenant,
        space_id=space.id,
        draft={"name": "Cube协作"},
        revision=1,
    )
    session.add_all([role, workflow, model])
    session.flush()
    session.add(SpaceMemberRole(space_id=space.id, user_id=actor.id, role_id=role.id))
    session.flush()
    principal = Principal(actor_type="user", actor_id=actor.id, role="admin", tenant_id=tenant)
    run = WorkflowRun(
        id=str(uuid4()),
        tenant_id=tenant,
        workflow_id=workflow.id,
        version=1,
        trigger_type="manual",
        actor_type="user",
        actor_id=actor.id,
        actor_role="admin",
    )
    return session, space, owner, actor, principal, run, model


def test_personal_collaborator_revocation_rechecks_queued_cube_and_collection_identity(runtime):
    from apps.scheduler.main import reachable_for_job
    from contracts.errors import ForbiddenError, NotFoundError
    from modules.governance import cube_context, execution, spaces

    current, space, owner, actor, principal, run, model = runtime
    execution.authorize_run(current, run)
    cube_context.bind(current, principal)
    assert space.id in cube_context.identity(current)["spaces"]
    cube_context.authorize_internal_model(
        current, tenant="default", actor=actor.id, actor_type="user", model_id=model.id
    )
    job = CollectionJob(
        collection_id="unused", kind="preview", tenant_id="default", actor_id=actor.id
    )
    assert space.id in reachable_for_job(current, job)
    owner_principal = Principal(actor_type="user", actor_id=owner.id, role="admin")
    spaces.delete_member(current, owner_principal, space.id, actor.id)
    current.flush()

    execution.authorize_run(current, run)
    cube_context.bind(current, principal)
    assert space.id in cube_context.identity(current)["spaces"]
    current.get(AppUser, actor.id).role = "viewer"
    current.flush()
    with pytest.raises(ForbiddenError):
        execution.authorize_run(current, run)
    cube_context.bind(current, replace(principal, role="viewer"))
    assert space.id not in cube_context.identity(current)["spaces"]
    assert space.id not in reachable_for_job(current, job)
    with pytest.raises((ForbiddenError, NotFoundError)):
        cube_context.authorize_internal_model(
            current, tenant="default", actor=actor.id, actor_type="user", model_id=model.id
        )
    assert (
        current.get(
            SpaceMemberRole,
            (
                space.id,
                actor.id,
                current.scalar(select(SpaceRole.id).where(SpaceRole.space_id == space.id)),
            ),
        )
        is None
    )


def test_personal_membership_does_not_replace_current_execution_role_or_actor_type(runtime):
    from contracts.errors import ForbiddenError
    from modules.governance import cube_context, execution

    current, _, _, actor, _, run, model = runtime
    execution.authorize_run(current, run)
    actor.role = "viewer"
    current.flush()
    with pytest.raises(ForbiddenError, match="当前平台管理员"):
        execution.authorize_run(current, run)

    cube_context.authorize_internal_model(
        current, tenant="default", actor=actor.id, actor_type="user", model_id=model.id
    )
    run.actor_type = "client"
    with pytest.raises(ForbiddenError, match="受信用户"):
        execution.authorize_run(current, run)
    actor.enabled = False
    current.flush()
    with pytest.raises(ForbiddenError, match="停用"):
        cube_context.authorize_internal_model(
            current, tenant="default", actor=actor.id, actor_type="user", model_id=model.id
        )


def test_personal_collaboration_preserves_private_variables_and_data_restrictions(
    runtime, monkeypatch
):
    from contracts.errors import NotFoundError
    from db.row_policy_models import RowPolicy
    from db.variable_models import VariableGroup
    from modules.governance import authorization, row_policy

    current, space, owner, actor, principal, _, _ = runtime
    private = VariableGroup(
        id=str(uuid4()), tenant_id="default", scope="personal", owner_id=owner.id, name="账户私密"
    )
    shared = VariableGroup(
        id=str(uuid4()), tenant_id="default", scope="space", owner_id=space.id, name="空间协作变量"
    )
    policy = RowPolicy(
        id=str(uuid4()),
        tenant_id="default",
        space_id=space.id,
        name="强制行限制",
        dataset_id="restricted",
        user_column="person",
        value_column="team",
        created_by=owner.id,
        updated_by=owner.id,
    )
    current.add_all([private, shared, policy])
    current.flush()
    with pytest.raises(NotFoundError):
        authorization.require_resource(current, principal, "variable_group", private.id, "view")
    assert (
        authorization.require_resource(current, principal, "variable_group", shared.id, "view").id
        == shared.id
    )
    monkeypatch.setattr(
        row_policy,
        "load_table",
        lambda *_: row_policy.PermissionTable(
            "version", ((actor.code, "team-A"),), {actor.code: frozenset({"team-A"})}
        ),
    )
    assert row_policy.values_for(
        current, policy, tenant="default", actor=actor.id, actor_type="user"
    ) == frozenset({"team-A"})
