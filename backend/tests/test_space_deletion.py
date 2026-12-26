import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from time import monotonic, sleep

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.space import SpaceDeletionPreview
from core.settings import get_settings
from db.authorization_models import (
    ResourceGrant,
    ResourcePolicy,
    SpaceGroup,
    SpaceGroupMember,
    SpaceGroupRole,
    SpaceMemberRole,
    SpaceRole,
)
from db.models import (
    AuditLog,
    CollectionJob,
    CollectionUpload,
    CredentialGrant,
    DataConnection,
    DatasetCollection,
    ExportJobRecord,
    FlowCredential,
    LandingJob,
    Metric,
    SemanticModel,
    TableAsset,
    Workflow,
    WorkflowRun,
)
from db.recycle_models import RecycleEntry
from db.report_models import LibraryEntry, ReportShareGrant
from db.row_policy_models import RowPolicy
from db.space_connection_models import SpaceConnection, SpaceConnectionGrant
from db.space_models import Space, SpaceMember, SpacePerson
from db.variable_models import VariableGroup
from modules.governance.tokens import Principal, issue_token

pytestmark = pytest.mark.integration


@pytest.fixture
def deletion_api(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()
    tag = uuid.uuid4().hex
    owner, member, outsider = (
        "delete_" + suffix + tag for suffix in ("owner_", "member_", "other_")
    )
    created = []
    spaces = []

    def dependency():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = dependency

    def auth(user=None, *, tenant="default", admin=False, actor_type="user"):
        return {
            "Authorization": "Bearer "
            + issue_token(
                actor_type=actor_type,
                actor_id=user or owner,
                tenant_id=tenant,
                role="admin" if admin else "viewer",
                scopes=("spaces.create",),
            )
        }

    def add(row):
        with factory.begin() as session:
            session.add(row)
            session.flush()
            table = row.__table__
            created.append((table, {col.key: getattr(row, col.key) for col in table.primary_key}))
        return row

    with TestClient(app) as client:

        def team(name="待清理团队"):
            response = client.post("/api/v1/spaces", json={"name": name}, headers=auth())
            assert response.status_code == 201, response.text
            row = response.json()
            spaces.append(row["id"])
            return row

        space = team()
        yield client, auth, factory, add, team, space, (owner, member, outsider), tag

    with engine.begin() as conn:
        for table, identity in reversed(created):
            conn.execute(
                delete(table).where(*(table.c[key] == value for key, value in identity.items()))
            )

        conn.execute(
            delete(VariableGroup.__table__).where(
                VariableGroup.__table__.c.scope == "space",
                VariableGroup.__table__.c.owner_id.in_(spaces),
            )
        )
        conn.execute(
            delete(Space.__table__).where(Space.__table__.c.owner_id.in_((owner, member, outsider)))
        )
        conn.execute(
            delete(SpacePerson.__table__).where(
                SpacePerson.__table__.c.user_id.in_((owner, member, outsider))
            )
        )
        conn.execute(
            delete(AuditLog.__table__).where(
                AuditLog.__table__.c.actor_id.in_((owner, member, outsider))
            )
        )
    engine.dispose()
    get_settings.cache_clear()


def archive(client, auth, space):
    response = client.patch(
        f"/api/v1/spaces/{space['id']}",
        json={"archived": True, "expected_revision": space["revision"]},
        headers=auth(),
    )
    assert response.status_code == 200, response.text
    return response.json()


def remove(client, auth, space, **changes):
    return client.request(
        "DELETE",
        f"/api/v1/spaces/{space['id']}",
        json={
            "expected_revision": space["revision"],
            "confirmation_name": space["name"],
            **changes,
        },
        headers=auth(),
    )


def preview(client, auth, space):
    response = client.get(f"/api/v1/spaces/{space['id']}/deletion-preview", headers=auth())
    assert response.status_code == 200, response.text
    assert response.headers.get("cache-control") == "private, no-store"
    return response.json()


def test_preview_contract_requires_explicit_blocker_result():
    with pytest.raises(ValidationError):
        SpaceDeletionPreview(
            space_id="fixture", name="Team", revision=1, archived=True, can_delete=True
        )


def test_preview_and_empty_archived_delete_keep_other_spaces(deletion_api):
    client, auth, factory, _, team, space, _, _ = deletion_api
    other = team("保留团队")
    before = client.get("/api/v1/spaces", headers=auth()).json()
    assert preview(client, auth, space) == {
        "space_id": space["id"],
        "name": space["name"],
        "revision": 1,
        "archived": False,
        "can_delete": False,
        "blockers": [],
    }
    assert remove(client, auth, space).status_code == 409
    space = archive(client, auth, space)
    assert preview(client, auth, space)["can_delete"] is True
    assert remove(client, auth, space).status_code == 204
    after = client.get("/api/v1/spaces", headers=auth()).json()
    assert {row["id"] for row in after} == {row["id"] for row in before} - {space["id"]}
    assert other["id"] in {row["id"] for row in after}
    assert (
        client.get(f"/api/v1/spaces/{space['id']}/deletion-preview", headers=auth()).status_code
        == 404
    )
    with factory() as session:
        event = session.scalar(
            select(AuditLog).where(
                AuditLog.action == "space.delete", AuditLog.resource == space["id"]
            )
        )
        assert event is not None and event.detail["name"] == space["name"]
        assert event.detail["tenant_id"] == "default"


@pytest.mark.parametrize(
    "change,code",
    [
        ({"expected_revision": 1}, 409),
        ({"confirmation_name": "错误名称"}, 409),
        ({"confirmation_name": " 待清理团队 "}, 409),
        ({"expected_revision": 0}, 422),
        ({"confirmation_name": ""}, 422),
        ({"force": True}, 422),
    ],
)
def test_delete_rechecks_revision_name_and_contract(deletion_api, change, code):
    client, auth, factory, _, _, space, _, _ = deletion_api
    space = archive(client, auth, space)
    assert remove(client, auth, space, **change).status_code == code
    with factory() as session:
        assert session.get(Space, space["id"]) is not None
        assert (
            session.scalar(
                select(AuditLog.id).where(
                    AuditLog.action == "space.delete", AuditLog.resource == space["id"]
                )
            )
            is None
        )


@pytest.mark.parametrize(
    "actor,code", [("member", 403), ("outsider", 404), ("tenant", 404), ("client", 403)]
)
def test_only_actual_owner_can_preview_or_delete(deletion_api, actor, code):
    client, auth, _, add, _, space, (owner, member, outsider), _ = deletion_api
    add(SpaceMember(space_id=space["id"], user_id=member, actions=["members.manage"]))
    space = archive(client, auth, space)
    headers = auth(
        member if actor == "member" else outsider if actor == "outsider" else owner,
        tenant="foreign" if actor == "tenant" else "default",
        actor_type="client" if actor == "client" else "user",
        admin=actor == "client",
    )
    base = f"/api/v1/spaces/{space['id']}"
    assert client.get(base + "/deletion-preview", headers=headers).status_code == code
    assert (
        client.request(
            "DELETE",
            base,
            json={"expected_revision": 2, "confirmation_name": space["name"]},
            headers=headers,
        ).status_code
        == code
    )


def test_tenant_admin_can_delete_a_team_space_they_are_not_a_member_of(deletion_api):

    client, auth, _, _, _, space, (_, _, outsider), _ = deletion_api
    base = f"/api/v1/spaces/{space['id']}"
    admin = auth(outsider, admin=True)

    preview = client.get(base + "/deletion-preview", headers=admin)
    assert preview.status_code == 200, preview.text
    assert preview.json()["can_delete"] is False
    space = archive(client, auth, space)
    assert client.get(base + "/deletion-preview", headers=admin).json()["can_delete"] is True
    response = client.request(
        "DELETE",
        base,
        json={"expected_revision": space["revision"], "confirmation_name": space["name"]},
        headers=admin,
    )
    assert response.status_code == 204, response.text


def test_personal_space_is_not_deletable(deletion_api):
    client, auth, _, _, _, _, _, _ = deletion_api
    personal = next(
        row
        for row in client.get("/api/v1/spaces", headers=auth()).json()
        if row["kind"] == "personal"
    )
    assert (
        client.get(f"/api/v1/spaces/{personal['id']}/deletion-preview", headers=auth()).status_code
        == 400
    )
    assert remove(client, auth, personal).status_code == 400


def asset(kind, sid, tag, owner):
    identity = tag[:16] + "_" + kind
    common = {"id": identity, "space_id": sid}
    constructors = {
        "table": lambda: TableAsset(**common, name="table", table_name="table"),
        "collection": lambda: DatasetCollection(**common, draft={}),
        "model": lambda: SemanticModel(**common, draft={}, revision=1),
        "workflow": lambda: Workflow(**common, name="workflow"),
        "connection": lambda: DataConnection(
            **common, name="connection", kind="postgresql", dsn="postgresql://example.invalid/db"
        ),
        "credential": lambda: FlowCredential(**common, code=identity, secret_enc="fixture"),
        "variable_group": lambda: VariableGroup(
            id=identity, scope="space", owner_id=sid, name="variables"
        ),
        "folder": lambda: LibraryEntry(
            **common, name="folder", kind="folder", created_by=owner, updated_by=owner
        ),
        "report": lambda: LibraryEntry(
            **common, name="report", kind="dashboard", created_by=owner, updated_by=owner
        ),
        "row_policy": lambda: RowPolicy(
            **common,
            name="rule",
            dataset_id="permissions",
            user_column="user",
            value_column="allowed",
            created_by=owner,
            updated_by=owner,
        ),
        "upload": lambda: CollectionUpload(**common, file=b"temporary upload"),
    }
    return constructors[kind]()


@pytest.mark.parametrize(
    "kind,recycled",
    [
        (kind, recycled)
        for kind in (
            "table",
            "collection",
            "model",
            "workflow",
            "connection",
            "credential",
            "variable_group",
            "folder",
            "report",
            "row_policy",
            "upload",
        )
        for recycled in (False, True)
        if not recycled or kind not in ("credential", "row_policy", "upload")
    ],
)
def test_owned_assets_including_recycled_cannot_be_promoted_or_deleted(
    deletion_api, kind, recycled
):
    client, auth, factory, add, _, space, (owner, _, _), tag = deletion_api
    row = asset(kind, space["id"], tag, owner)
    if recycled:
        row.deleted_at = datetime.now(timezone.utc)
    add(row)
    space = archive(client, auth, space)
    assert preview(client, auth, space)["blockers"] == [{"kind": kind, "count": 1}]
    assert remove(client, auth, space).status_code == 409
    with factory() as session:
        stored = session.execute(select(row.__table__).where(row.__table__.c.id == row.id)).one()
        assert (
            stored.space_id == space["id"]
            if hasattr(row, "space_id")
            else stored.owner_id == space["id"]
        )


def test_standalone_recycle_entry_and_active_proof_job_block(deletion_api):
    client, auth, _, add, _, space, (owner, _, _), tag = deletion_api
    now = datetime.now(timezone.utc)
    add(
        RecycleEntry(
            id=str(uuid.uuid4()),
            tenant_id="default",
            kind="table",
            resource_id=tag,
            name="already missing",
            space_id=space["id"],
            deleted_by=owner,
            deleted_at=now,
            expires_at=now + timedelta(days=30),
        )
    )
    add(
        LandingJob(
            dataset_id=tag,
            request={"_authorization": {"space_id": space["id"], "tenant_id": "default"}},
            actor_id=owner,
        )
    )
    space = archive(client, auth, space)
    blockers = {item["kind"]: item["count"] for item in preview(client, auth, space)["blockers"]}
    assert blockers == {"recycle": 1, "jobs": 1}
    assert remove(client, auth, space).status_code == 409


@pytest.mark.parametrize(
    "kind,status",
    [
        ("workflow", "queued"),
        ("workflow", "waiting"),
        ("collection", "running"),
        ("landing", "queued"),
        ("export", "pending"),
    ],
)
def test_active_jobs_are_counted_and_retained(deletion_api, kind, status):
    client, auth, factory, add, _, space, (owner, _, _), tag = deletion_api
    resource_kind = {"landing": "table", "export": "model"}.get(kind, kind)
    resource = add(asset(resource_kind, space["id"], tag, owner))
    if kind == "workflow":
        job = add(WorkflowRun(workflow_id=resource.id, status=status, actor_id=owner))
    elif kind == "collection":
        job = add(CollectionJob(collection_id=resource.id, kind="preview", status=status))
    elif kind == "landing":
        job = add(LandingJob(dataset_id=resource.id, status=status))
    else:
        job = add(
            ExportJobRecord(
                id=str(uuid.uuid4()), query={"model_id": resource.id}, format="csv", status=status
            )
        )
    space = archive(client, auth, space)
    blockers = {item["kind"]: item["count"] for item in preview(client, auth, space)["blockers"]}
    assert blockers == {resource_kind: 1, "jobs": 1}
    assert remove(client, auth, space).status_code == 409
    with factory() as session:
        assert (
            session.scalar(select(job.__table__.c.status).where(job.__table__.c.id == job.id))
            == status
        )


def test_completed_jobs_are_retained_without_blocking_empty_delete(deletion_api):
    client, auth, factory, add, _, space, (owner, _, _), tag = deletion_api
    job = add(
        LandingJob(
            dataset_id=tag,
            status="success",
            actor_id=owner,
            request={"_authorization": {"space_id": space["id"], "tenant_id": "default"}},
        )
    )
    space = archive(client, auth, space)
    assert preview(client, auth, space)["can_delete"] is True
    assert remove(client, auth, space).status_code == 204
    with factory() as session:
        assert session.get(LandingJob, job.id).status == "success"


def test_fk_reference_with_historic_wrong_tenant_stamp_still_blocks(deletion_api):
    client, auth, factory, add, _, space, _, tag = deletion_api
    credential = add(FlowCredential(id=str(uuid.uuid4()), code="test_" + tag, secret_enc="fixture"))
    add(CredentialGrant(credential_id=credential.id, space_id=space["id"]))
    with factory.begin() as session:
        table = CredentialGrant.__table__
        session.execute(
            table.update()
            .where(table.c.credential_id == credential.id)
            .values(tenant_id="historic_foreign")
        )
    space = archive(client, auth, space)
    assert preview(client, auth, space)["blockers"] == [{"kind": "references", "count": 1}]
    assert remove(client, auth, space).status_code == 409


@pytest.mark.parametrize("kind", ["registration", "connection", "credential", "report"])
def test_received_references_block_without_touching_source(deletion_api, kind):
    client, auth, factory, add, team, space, (owner, _, _), tag = deletion_api
    source = team("来源团队")
    if kind in ("registration", "connection"):
        connection = add(asset("connection", source["id"], tag, owner))
        registration = add(
            SpaceConnection(
                id=str(uuid.uuid4()),
                space_id=space["id"] if kind == "registration" else source["id"],
                connection_id=connection.id,
                tables=[],
                config_fingerprint="fixture",
            )
        )
        if kind == "connection":
            add(
                SpaceConnectionGrant(
                    registration_id=registration.id, target_space_id=space["id"], tables=[]
                )
            )
        source_row = connection
    elif kind == "credential":
        source_row = add(asset("credential", source["id"], tag, owner))
        add(CredentialGrant(credential_id=source_row.id, space_id=space["id"]))
    else:
        source_row = add(asset("report", source["id"], tag, owner))
        add(ReportShareGrant(file_id=source_row.id, target_space_id=space["id"], created_by=owner))
    space = archive(client, auth, space)
    assert preview(client, auth, space)["blockers"] == [{"kind": "references", "count": 1}]
    assert remove(client, auth, space).status_code == 409
    with factory() as session:
        assert (
            session.scalar(
                select(source_row.__table__.c.space_id).where(
                    source_row.__table__.c.id == source_row.id
                )
            )
            == source["id"]
        )


def test_empty_delete_cascades_members_roles_groups_acl_but_preserves_roster_and_audit(
    deletion_api,
):
    client, auth, factory, add, _, space, (owner, member, _), tag = deletion_api
    sid = space["id"]
    add(SpacePerson(tenant_id="default", user_id=member, display_name="协作者"))
    add(SpaceMember(space_id=sid, user_id=member, actions=[]))
    rid, gid = str(uuid.uuid4()), str(uuid.uuid4())
    add(SpaceRole(space_id=sid, id=rid, name="Readers", actions=["reports.view"]))
    add(SpaceGroup(space_id=sid, id=gid, name="Analysts"))
    add(SpaceMemberRole(space_id=sid, user_id=member, role_id=rid))
    add(SpaceGroupMember(space_id=sid, group_id=gid, user_id=member))
    add(SpaceGroupRole(space_id=sid, group_id=gid, role_id=rid))
    add(ResourcePolicy(space_id=sid, kind="folder", resource_id=tag))
    add(
        ResourceGrant(
            space_id=sid,
            kind="folder",
            resource_id=tag,
            subject_type="user",
            subject_id=member,
            actions=["view"],
        )
    )
    space = archive(client, auth, space)
    assert preview(client, auth, space)["can_delete"] is True
    assert remove(client, auth, space).status_code == 204
    with factory() as session:
        for model in (
            SpaceMember,
            SpaceRole,
            SpaceMemberRole,
            SpaceGroup,
            SpaceGroupMember,
            SpaceGroupRole,
            ResourcePolicy,
            ResourceGrant,
        ):
            assert session.scalar(select(model).where(model.space_id == sid)) is None
        assert session.get(SpacePerson, ("default", member)) is not None
        assert (
            session.scalar(
                select(AuditLog).where(AuditLog.action == "space.create", AuditLog.resource == sid)
            )
            is not None
        )


def test_delete_drops_space_metrics_instead_of_promoting_them(deletion_api):

    client, auth, factory, add, _, space, _, tag = deletion_api
    name = "删空间指标" + tag[:8]

    def metric(identity, sid):
        return Metric(
            id=identity,
            code=identity,
            tenant_id="default",
            model_id="gone_" + identity,
            space_id=sid,
            member_lineage="orders.amount",
            name=name,
            name_key=name,
            status="certified",
        )

    platform = add(metric(tag[:16] + "_plat", None))
    owned = add(metric(tag[:16] + "_space", space["id"]))
    space = archive(client, auth, space)
    assert preview(client, auth, space)["can_delete"] is True
    assert remove(client, auth, space).status_code == 204
    with factory() as session:
        assert session.get(Metric, owned.id) is None
        kept = session.get(Metric, platform.id)
        assert kept is not None and kept.space_id is None


def test_delete_rechecks_resource_added_since_preview(deletion_api):
    client, auth, _, add, _, space, (owner, _, _), tag = deletion_api
    space = archive(client, auth, space)
    assert preview(client, auth, space)["can_delete"] is True
    add(asset("variable_group", space["id"], tag, owner))
    assert remove(client, auth, space).status_code == 409


def test_platform_credential_grant_checks_archival_without_requiring_target_membership(
    deletion_api,
):
    client, auth, factory, add, _, space, (_, _, outsider), tag = deletion_api
    credential = add(FlowCredential(id=str(uuid.uuid4()), code="test_" + tag, secret_enc="fixture"))
    path = f"/api/v1/credentials/{credential.id}/spaces/{space['id']}"

    assert client.put(path, json={}, headers=auth(outsider, admin=True)).status_code == 204
    assert client.delete(path, headers=auth(outsider, admin=True)).status_code == 204
    space = archive(client, auth, space)
    response = client.put(path, json={}, headers=auth(outsider, admin=True))
    assert response.status_code == 409, response.text
    with factory() as session:
        assert session.get(CredentialGrant, (credential.id, space["id"])) is None


@pytest.mark.parametrize("target", ["missing", "foreign"])
def test_platform_credential_grant_cannot_target_missing_or_foreign_space(deletion_api, target):
    client, auth, _, add, _, space, (_, _, outsider), tag = deletion_api
    credential = add(FlowCredential(id=str(uuid.uuid4()), code="test_" + tag, secret_enc="fixture"))
    if target == "foreign":
        destination = add(
            Space(
                id=str(uuid.uuid4()),
                name="Foreign",
                kind="team",
                tenant_id="foreign",
                owner_id=outsider,
            )
        )
        sid = destination.id
    else:
        space = archive(client, auth, space)
        assert remove(client, auth, space).status_code == 204
        sid = space["id"]
    response = client.put(
        f"/api/v1/credentials/{credential.id}/spaces/{sid}", json={}, headers=auth(admin=True)
    )
    assert response.status_code == 404, response.text


def test_space_variables_cannot_be_created_in_archive_or_without_membership(deletion_api):
    client, auth, factory, _, _, space, (_, _, outsider), _ = deletion_api
    payload = {"name": "test", "scope": "space", "space_id": space["id"]}
    assert (
        client.post("/api/v1/variables/groups", json=payload, headers=auth(outsider)).status_code
        == 404
    )
    space = archive(client, auth, space)
    response = client.post("/api/v1/variables/groups", json=payload, headers=auth(admin=True))
    assert response.status_code == 409, response.text
    with factory() as session:
        assert (
            session.scalar(select(VariableGroup).where(VariableGroup.owner_id == space["id"]))
            is None
        )


@pytest.mark.parametrize("writer", ["variable", "credential"])
def test_space_reference_create_waits_for_delete_lock_then_cannot_leave_orphan(
    deletion_api, writer
):
    from contracts.space import SpaceDelete
    from modules.governance.space_deletion import delete_space

    client, auth, factory, add, _, space, (owner, _, _), tag = deletion_api
    if writer == "credential":
        credential = add(
            FlowCredential(id=str(uuid.uuid4()), code="test_" + tag, secret_enc="fixture")
        )
    space = archive(client, auth, space)
    with ThreadPoolExecutor(max_workers=1) as pool:
        with factory.begin() as session:
            session.scalar(select(Space).where(Space.id == space["id"]).with_for_update())
            locker_pid = session.scalar(text("SELECT pg_backend_pid()"))
            if writer == "variable":
                future = pool.submit(
                    client.post,
                    "/api/v1/variables/groups",
                    json={"name": "racing", "scope": "space", "space_id": space["id"]},
                    headers=auth(admin=True),
                )
            else:
                future = pool.submit(
                    client.put,
                    f"/api/v1/credentials/{credential.id}/spaces/{space['id']}",
                    json={},
                    headers=auth(admin=True),
                )
            deadline = monotonic() + 8
            blocked = False
            while monotonic() < deadline and not future.done():
                with factory() as monitor:
                    blocked = bool(
                        monitor.scalar(
                            text(
                                "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE :pid = ANY(pg_blocking_pids(pid)))"
                            ),
                            {"pid": locker_pid},
                        )
                    )
                if blocked:
                    break
                sleep(0.02)
            assert blocked, "创建必须等待同一空间行锁，不能绕过空空间检查"
            delete_space(
                session,
                Principal(actor_type="user", actor_id=owner, role="viewer"),
                space["id"],
                SpaceDelete(expected_revision=space["revision"], confirmation_name=space["name"]),
            )
        response = future.result(timeout=8)
        assert response.status_code == 404, response.text
    with factory() as session:
        assert (
            session.scalar(select(VariableGroup).where(VariableGroup.owner_id == space["id"]))
            is None
        )
        if writer == "credential":
            assert session.get(CredentialGrant, (credential.id, space["id"])) is None
            assert session.get(FlowCredential, credential.id) is not None
