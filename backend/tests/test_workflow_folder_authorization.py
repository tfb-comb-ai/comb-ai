from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import insert, select

from contracts.errors import ForbiddenError
from db.models import Workflow, WorkflowRun
from db.report_models import LibraryEntry
from db.space_models import Space
from modules.governance.execution import authorize_run
from tests import test_builder_resource_authorization as base

builders = base.builders
pytestmark = pytest.mark.integration


def test_row_created_after_route_guard_still_requires_its_current_delete_acl(
    workflow_tree, monkeypatch
):

    env = workflow_tree
    client, auth, session, sid, tag, _, _, _, child = env
    folder_acl(env, [deny(env, ["delete"])])
    identifier = f"late_workflow_{tag}"
    original_get = session.get
    inserted = False

    def interleave(entity, identity, *args, **kwargs):
        nonlocal inserted
        if entity is Workflow and identity == identifier and not inserted:
            inserted = True

            session.execute(
                insert(Workflow).values(
                    id=identifier, name="受保护新资源", space_id=sid, folder_id=child
                )
            )
            return None
        return original_get(entity, identity, *args, **kwargs)

    monkeypatch.setattr(session, "get", interleave)
    response = client.delete(f"/api/v1/flows/{identifier}", headers=auth())
    assert response.status_code == 403, response.text
    saved = session.get(Workflow, identifier)
    assert (saved.deleted_at, saved.folder_id) == (None, child)


def test_recycled_workflow_cannot_restore_to_root_and_drop_parent_deny(workflow_tree):
    from db.recycle_models import RecycleEntry

    env = workflow_tree
    client, auth, session, sid, _, owner, _, root, child = env
    wid = create_flow(env)

    session.get(Workflow, wid).code_managed = False
    session.flush()
    folder_acl(env, [deny(env, ["view", "edit", "run"])])
    removed = client.delete(f"/api/v1/flows/{wid}", headers=auth())
    assert removed.status_code == 204, removed.text
    entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == wid))

    trashed = client.request(
        "DELETE",
        f"/api/v1/spaces/{sid}/files/{root}",
        headers=auth(owner),
        json={"expected_revision": session.get(LibraryEntry, root).revision},
    )
    assert trashed.status_code == 409, trashed.text

    for identifier in (root, child):
        folder = session.get(LibraryEntry, identifier)
        folder.deleted_at = datetime.now(timezone.utc)
        folder.trash_root_id = root
    session.flush()
    restored = client.post(f"/api/v1/recycle/{entry.id}/restore", headers=auth())
    assert restored.status_code == 409, restored.text

    kept = session.get(
        Workflow, wid, populate_existing=True, execution_options={"include_recycled": True}
    )
    assert kept.folder_id == child
    assert kept.deleted_at is not None


def test_recycled_table_preserves_legacy_physical_classification(workflow_tree):
    from db.asset_models import AssetDirectory
    from db.models import TableAsset
    from db.recycle_models import RecycleEntry

    client, auth, session, sid, tag, owner, _, _, _ = workflow_tree
    classification, tid = f"legacy_folder_{tag}", f"legacy_table_{tag}"
    session.add(AssetDirectory(tenant_id="default", kind="folder", id=classification, spec={}))
    session.flush()
    session.add(
        TableAsset(
            id=tid,
            name="旧分类物理表",
            table_name=tid,
            space_id=sid,
            folder_id=classification,
            columns=[],
            primary_key=[],
            retention={},
            revision=0,
        )
    )
    session.flush()
    removed = client.delete(f"/api/v1/datasets/{tid}", headers=auth(owner, True))
    assert removed.status_code == 204, removed.text
    entry = session.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == tid))
    restored = client.post(f"/api/v1/recycle/{entry.id}/restore", headers=auth(owner, True))
    assert restored.status_code == 204, restored.text
    assert session.get(TableAsset, tid).folder_id == classification


@pytest.fixture
def workflow_tree(builders):
    client, auth, session, role, sid, tag = builders
    owner, editor = f"builder_owner_{tag}", f"builder_editor_{tag}"
    role.actions = [
        *role.actions,
        "folders.manage",
        "reports.edit",
        "workflows.create",
        "workflows.edit",
        "workflows.delete",
        "workflows.publish",
        "workflows.run",
        "workflows.schedule",
    ]
    root, child = str(uuid4()), str(uuid4())
    session.add(
        LibraryEntry(
            id=root, space_id=sid, kind="folder", name="root", created_by=owner, updated_by=owner
        )
    )
    session.flush()
    session.add(
        LibraryEntry(
            id=child,
            space_id=sid,
            parent_id=root,
            kind="folder",
            name="child",
            created_by=owner,
            updated_by=owner,
        )
    )
    session.flush()
    return client, auth, session, sid, tag, owner, editor, root, child


def create_flow(env, *, folder=True, identifier=None, space_id=None):

    from contracts.flow import FlowSpec
    from modules.flow import repository

    _, _, session, sid, tag, owner, _, _, child = env
    identifier = identifier or f"wf_folder_{tag}"
    workflow = repository.save_workflow(
        session,
        workflow_id=identifier,
        name="目录工作流",
        space_id=space_id or sid,
        folder_id=(child if folder is True else folder) or None,
    )
    workflow.code_managed = True
    repository.save_draft(session, identifier, FlowSpec(), actor_id=owner)
    repository.publish(session, identifier, actor_id=owner, note="部署")
    return identifier


def folder_acl(env, grants, *, inherit=True):
    client, auth, _, sid, _, owner, _, root, _ = env
    path = f"/api/v1/spaces/{sid}/resources/folder/{root}/access"
    revision = client.get(path, headers=auth(owner)).json()["revision"]
    response = client.put(
        path,
        headers=auth(owner),
        json={"expected_revision": revision, "inherit": inherit, "grants": grants},
    )
    assert response.status_code == 200, response.text
    return response.json()


def deny(env, actions, *, scope="descendants"):
    return {
        "subject_type": "user",
        "subject_id": env[6],
        "actions": actions,
        "effect": "deny",
        "apply_to": scope,
    }


def test_workflow_folder_list_and_catalog_expose_directory(workflow_tree):

    env = workflow_tree
    client, auth, session, sid, tag, owner, _, _, child = env
    old = create_flow(env, folder=False, identifier=f"wf_root_{tag}")
    wid = create_flow(env)
    listed = client.get("/api/v1/flows", headers=auth(owner)).json()
    assert next(row for row in listed if row["id"] == wid)["folder_id"] == child
    assert next(row for row in listed if row["id"] == old)["folder_id"] is None
    catalog = client.get(f"/api/v1/spaces/{sid}/resources", headers=auth(owner)).json()["items"]
    assert next(row for row in catalog if row["id"] == wid)["parent_id"] == child


def test_workflow_and_table_consume_the_same_folder_edit_deny(workflow_tree):

    env = workflow_tree
    client, auth, session, sid, tag, _, _, _, child = env
    wid = create_flow(env)
    tid = f"folder_table_{tag}"
    base.seed_table(session, tid, sid, folder_id=child)

    def push():

        rows = {"rows": [{"id": "x"}]}
        return client.post(f"/api/v1/ingest/{tid}", headers=auth(admin=True), json=rows)

    def preview():

        body = {"node_id": "land", "config": {}}
        return client.post(f"/api/v1/flows/{wid}/land-preview", headers=auth(admin=True), json=body)

    assert push().status_code == 202
    assert preview().status_code == 200
    folder_acl(env, [deny(env, ["edit"])])
    assert preview().status_code == 403
    assert push().status_code == 403


def test_queued_workflow_rechecks_current_parent_and_scoped_denies(workflow_tree):
    env = workflow_tree
    client, auth, session, sid, tag, owner, editor, root, _ = env
    wid = create_flow(env, folder=False)
    run = WorkflowRun(
        id=str(uuid4()),
        workflow_id=wid,
        tenant_id="default",
        actor_id=editor,
        actor_type="user",
        actor_role="admin",
        trigger_type="manual",
        version=0,
    )
    session.add(run)
    session.flush()
    authorize_run(session, run)
    folder_acl(env, [deny(env, ["run", "publish", "schedule", "delete"])])

    session.get(Workflow, wid).folder_id = root
    session.flush()
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)
    for action in ("run", "publish", "schedule", "delete"):
        access = client.get(
            f"/api/v1/spaces/{sid}/resources/workflow/{wid}/access", headers=auth(admin=True)
        ).json()
        explanation = next(item for item in access["explanation"] if item["action"] == action)
        assert explanation["allowed"] is False
        assert explanation["reason_key"] == "explicit_deny"

    run.actor_id, run.trigger_type = "scheduler", "schedule"
    session.flush()
    authorize_run(session, run)
    folder_acl(env, [], inherit=False)
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)


def test_personal_workflow_remains_private(workflow_tree):
    client, auth, session, _, tag, owner, _, _, _ = workflow_tree
    sid, folder = str(uuid4()), str(uuid4())
    session.add(
        Space(id=sid, tenant_id="default", name="独立个人空间", kind="personal", owner_id=owner)
    )
    session.flush()
    session.add(
        LibraryEntry(
            id=folder,
            space_id=sid,
            kind="folder",
            name="个人目录",
            created_by=owner,
            updated_by=owner,
        )
    )
    session.flush()
    wid = create_flow(workflow_tree, identifier=f"wf_personal_{tag}", space_id=sid, folder=folder)

    assert client.get(f"/api/v1/flows/{wid}/draft", headers=auth()).status_code == 404
    assert all(row["id"] != wid for row in client.get("/api/v1/flows", headers=auth()).json())
    assert client.get(f"/api/v1/flows/{wid}/draft", headers=auth(admin=True)).status_code == 200


def test_folder_recycle_and_expiry_cannot_strand_live_or_recycled_workflow(workflow_tree):
    from modules.governance.report_library import purge_expired

    env = workflow_tree
    client, auth, session, sid, _, owner, _, root, child = env
    wid = create_flow(env)
    response = client.request(
        "DELETE",
        f"/api/v1/spaces/{sid}/files/{root}",
        headers=auth(owner),
        json={"expected_revision": 1},
    )
    assert response.status_code == 409, response.text
    workflow = session.get(Workflow, wid)
    workflow.deleted_at = datetime.now(timezone.utc)
    session.flush()

    expired = datetime.now(timezone.utc) - timedelta(days=31)
    for fid in (root, child):
        row = session.get(LibraryEntry, fid)
        row.deleted_at, row.trash_root_id = expired, root
    session.flush()
    assert purge_expired(session) == 0
    assert (
        session.scalar(
            select(LibraryEntry.id)
            .where(LibraryEntry.id == child)
            .execution_options(include_recycled=True)
        )
        == child
    )


def test_hidden_parent_visible_children_remain_in_report_root_and_paths_stay_private(workflow_tree):
    env = workflow_tree
    client, auth, session, sid, _, owner, editor, root, child = env
    report = str(uuid4())
    session.add(
        LibraryEntry(
            id=report,
            space_id=sid,
            parent_id=root,
            kind="dataapp",
            name="可见报表",
            created_by=owner,
            updated_by=owner,
        )
    )
    session.flush()
    folder_acl(
        env,
        [
            {
                "subject_type": "user",
                "subject_id": editor,
                "actions": ["view", "edit"],
                "effect": "allow",
                "apply_to": "descendants",
            }
        ],
        inherit=False,
    )
    page = client.get(f"/api/v1/spaces/{sid}/files", headers=auth()).json()
    assert page["total"] == 2
    assert {row["id"] for row in page["items"]} == {child, report}
    assert all("root" not in row["path"] for row in page["items"])
    first = client.get(f"/api/v1/spaces/{sid}/files", headers=auth(), params={"limit": 1}).json()
    assert first["total"] == 2 and len(first["items"]) == 1
    searched = client.get(
        f"/api/v1/spaces/{sid}/files", headers=auth(), params={"search": "可见报表"}
    ).json()
    assert searched["items"][0]["path"] == "/可见报表"
    detail = client.get(f"/api/v1/spaces/{sid}/files/{report}", headers=auth())
    assert detail.status_code == 200, detail.text
    assert detail.json()["path"] == "/可见报表"


def test_workflow_foreign_public_parent_cannot_be_treated_as_physical_classification(workflow_tree):
    from db.asset_models import AssetDirectory

    env = workflow_tree
    client, auth, session, sid, _, owner, editor, _, _ = env
    wid = create_flow(env)
    foreign_space, foreign_folder = str(uuid4()), str(uuid4())
    session.add(
        Space(id=foreign_space, tenant_id="default", name="另一团队", kind="team", owner_id=owner)
    )
    session.flush()
    session.add(
        LibraryEntry(
            id=foreign_folder,
            space_id=foreign_space,
            kind="folder",
            name="不应被借用",
            created_by=owner,
            updated_by=owner,
        )
    )
    session.add(
        AssetDirectory(
            tenant_id="default",
            kind="folder",
            id=foreign_folder,
            spec={"id": foreign_folder, "name": "旧分类"},
        )
    )
    session.flush()
    session.get(Workflow, wid).folder_id = foreign_folder
    session.flush()
    response = client.get(
        f"/api/v1/spaces/{sid}/resources/workflow/{wid}/access", headers=auth(owner)
    )
    assert response.status_code == 200, response.text
    assert response.json()["allowed_actions"] == ["manage"]
    run = WorkflowRun(
        id=str(uuid4()),
        workflow_id=wid,
        tenant_id="default",
        actor_id=editor,
        actor_type="user",
        actor_role="admin",
        trigger_type="manual",
        version=0,
    )
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)


def test_folder_expiry_cleans_acl_in_its_actual_space_tenant(workflow_tree):
    from db.authorization_models import ResourcePolicy
    from modules.governance.report_library import purge_expired

    session, owner = workflow_tree[2], workflow_tree[5]
    sid, folder = str(uuid4()), str(uuid4())
    session.add(
        Space(
            id=sid, tenant_id="gc_" + uuid4().hex[:12], kind="team", name="独立租户", owner_id=owner
        )
    )
    session.flush()
    session.add(
        LibraryEntry(
            id=folder,
            space_id=sid,
            kind="folder",
            name="过期目录",
            created_by=owner,
            updated_by=owner,
            deleted_at=datetime.now(timezone.utc) - timedelta(days=31),
            trash_root_id=folder,
        )
    )
    session.flush()
    session.add(
        ResourcePolicy(space_id=sid, kind="folder", resource_id=folder, inherit=False, revision=1)
    )
    session.flush()
    purge_expired(session)
    assert session.get(ResourcePolicy, (sid, "folder", folder)) is None
