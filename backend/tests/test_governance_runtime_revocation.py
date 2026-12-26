from uuid import uuid4

import pytest

from contracts.errors import ForbiddenError
from db.authorization_models import ResourcePolicy
from db.models import AppUser, ExportJobRecord, Workflow, WorkflowRun
from db.space_models import Space
from modules.governance import cube_context
from modules.governance.execution import authorize_run
from modules.governance.tokens import Principal
from tests import test_flow_execution_identity as base

engine = base.engine
session = base.session

pytestmark = pytest.mark.integration


def setup_run(session):
    user = AppUser(code="runtime-" + uuid4().hex[:12], role="admin", enabled=True)
    session.add(user)
    session.flush()
    space = Space(
        id=str(uuid4()), tenant_id="default", name="runtime", kind="team", owner_id=user.id
    )
    session.add(space)
    session.flush()
    workflow = Workflow(id="runtime_" + uuid4().hex[:12], name="runtime", space_id=space.id)
    session.add(workflow)
    session.flush()
    run = WorkflowRun(
        id=str(uuid4()),
        workflow_id=workflow.id,
        tenant_id="default",
        actor_id=user.id,
        actor_type="user",
        actor_role="admin",
        trigger_type="manual",
        version=1,
    )
    return user, space, workflow, run


def test_manual_run_rechecks_live_platform_role_and_resource_acl(session):
    user, space, workflow, run = setup_run(session)
    authorize_run(session, run)
    user.role = "viewer"
    session.flush()
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)
    user.role = "admin"
    session.add(
        ResourcePolicy(
            space_id=space.id, kind="workflow", resource_id=workflow.id, inherit=False, revision=1
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)


def test_schedule_identity_cannot_bypass_stopped_inheritance_or_impersonate_user(session):
    user, space, workflow, run = setup_run(session)
    run.trigger_type, run.actor_id = "schedule", "scheduler"
    authorize_run(session, run)
    session.add(
        ResourcePolicy(
            space_id=space.id, kind="workflow", resource_id=workflow.id, inherit=False, revision=1
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)
    run.actor_id = user.id
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)


def test_cube_refresh_rechecks_parent_folder_inheritance_and_space_archive(session):
    from datetime import datetime, timezone

    from db.models import SemanticModel
    from db.report_models import LibraryEntry

    user, space, _, _ = setup_run(session)
    parent = LibraryEntry(
        id=str(uuid4()),
        space_id=space.id,
        name="root",
        kind="folder",
        created_by=user.id,
        updated_by=user.id,
    )
    session.add(parent)
    session.flush()
    child = LibraryEntry(
        id=str(uuid4()),
        space_id=space.id,
        parent_id=parent.id,
        name="child",
        kind="folder",
        created_by=user.id,
        updated_by=user.id,
    )
    session.add(child)
    session.flush()
    model = SemanticModel(
        id="refresh_" + uuid4().hex[:12],
        space_id=space.id,
        draft={"name": "refresh", "folder_id": child.id},
        revision=1,
    )
    session.add(model)
    session.flush()

    def check():
        cube_context.authorize_internal_model(
            session, tenant="default", actor="cube-refresh", actor_type="user", model_id=model.id
        )

    check()
    policy = ResourcePolicy(
        space_id=space.id, kind="folder", resource_id=parent.id, inherit=False, revision=1
    )
    session.add(policy)
    session.flush()
    with pytest.raises(ForbiddenError):
        check()
    policy.inherit = True
    session.flush()
    check()
    space.archived = True
    session.flush()
    with pytest.raises(ForbiddenError):
        check()
    space.archived = False
    parent.deleted_at = datetime.now(timezone.utc)
    session.flush()
    with pytest.raises(ForbiddenError):
        check()


@pytest.mark.parametrize("kind", ["workflow", "connection", "credential"])
def test_controlled_runtime_rejects_archived_spaces(session, kind):
    from db.models import DataConnection
    from modules.data_platform import credentials
    from modules.governance.execution import bind_credential_use

    user, space, workflow, run = setup_run(session)
    run.trigger_type, run.actor_id = "schedule", "scheduler"
    bind_credential_use(session)
    if kind == "workflow":

        def check():
            authorize_run(session, run)
    elif kind == "connection":
        connection = DataConnection(
            id="archive_" + uuid4().hex[:12],
            space_id=space.id,
            name="archive",
            kind="postgresql",
            dsn="postgresql://localhost/db",
        )
        session.add(connection)
        session.flush()

        def check():
            session.info["authorize_connection_use"](session, connection)
    else:
        credential, _ = credentials.save(
            session,
            code="archive_" + uuid4().hex[:12],
            secret="private",
            space_id=space.id,
            actor_id=user.id,
        )

        def check():
            credentials.resolve(session, [credential.code], space_id=space.id)

    check()
    space.archived = True
    session.flush()
    with pytest.raises(ForbiddenError):
        check()


@pytest.mark.parametrize("scheduled", [False, True])
def test_landing_rechecks_target_acl_in_its_independent_session(
    session, monkeypatch, tmp_path, scheduled
):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from contracts.flow import LandConfig
    from modules.data_platform import repository
    from modules.flow import landing
    from modules.governance.execution import bind_runtime

    user, space, workflow, run = setup_run(session)
    if scheduled:
        run.trigger_type, run.actor_id = "schedule", "scheduler"
    table = repository.save_dataset(
        session,
        DatasetSpec(
            id="landing_" + uuid4().hex[:12],
            name="landing",
            space_id=space.id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        ),
    )
    bind_runtime(session, run)
    callback = session.info["authorize_flow_landing"]
    writes = []

    def write(**kwargs):
        writes.append(kwargs["spec"].id)
        return SimpleNamespace(status="success", rows_written=1)

    monkeypatch.setattr(landing.sync, "_land_locked", write)

    session.begin_nested()
    factory = sessionmaker(bind=session.connection(), expire_on_commit=False)
    config = LandConfig(dataset_id=table.id)

    def land():
        return landing.execute(
            config,
            workflow_id=workflow.id,
            node_id="land",
            rows=[{"id": 1}],
            session_factory=factory,
            tenant_id="default",
            data_root=tmp_path,
            authorize=callback,
        )

    assert land().status == "success"
    assert writes == [table.id]
    original_prepare = landing.prepare

    def revoke_during_mapping(*args, **kwargs):
        prepared = original_prepare(*args, **kwargs)
        session.add(
            ResourcePolicy(
                space_id=space.id,
                kind="table",
                resource_id=table.id,
                inherit=False,
                revision=1,
            )
        )
        session.flush()
        return prepared

    monkeypatch.setattr(landing, "prepare", revoke_during_mapping)
    with pytest.raises(ForbiddenError):
        land()
    assert writes == [table.id]


@pytest.mark.parametrize("scheduled", [False, True])
def test_landing_initialization_requires_create_capability_then_target_access(
    session, monkeypatch, tmp_path, scheduled
):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from contracts.flow import LandConfig
    from db.models import TableAsset
    from db.space_models import SpaceMember
    from modules.flow import landing
    from modules.governance.execution import bind_runtime

    user, space, workflow, run = setup_run(session)
    if scheduled:
        run.trigger_type, run.actor_id = "schedule", "scheduler"
    else:
        space.owner_id = "different-owner"
        session.add(SpaceMember(space_id=space.id, user_id=user.id, actions=[]))
        session.flush()
    bind_runtime(session, run)
    callback = session.info["authorize_flow_landing"]
    table_id = "landing_new_" + uuid4().hex[:12]
    config = LandConfig(
        new_table=DatasetSpec(
            id=table_id,
            name=table_id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        )
    )
    monkeypatch.setattr(
        landing.sync,
        "_land_locked",
        lambda **kwargs: SimpleNamespace(status="success", rows_written=1),
    )
    session.begin_nested()
    factory = sessionmaker(bind=session.connection(), expire_on_commit=False)

    def land():
        return landing.execute(
            config,
            workflow_id=workflow.id,
            node_id="land",
            rows=[{"id": 1}],
            session_factory=factory,
            tenant_id="default",
            data_root=tmp_path,
            authorize=callback,
        )

    assert land().status == "success"
    assert session.get(TableAsset, table_id).space_id == space.id
    session.add(
        ResourcePolicy(
            space_id=space.id,
            kind="table",
            resource_id=table_id,
            inherit=False,
            revision=1,
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        land()


@pytest.mark.parametrize("controlled", [False, True])
def test_queued_push_rechecks_actor_and_target_before_writing(
    session, monkeypatch, tmp_path, controlled
):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob
    from modules.data_platform import landing, repository
    from modules.governance.execution import bind_credential_use

    user, space, _, _ = setup_run(session)
    table = repository.save_dataset(
        session,
        DatasetSpec(
            id="queued_" + uuid4().hex[:12],
            name="queued",
            space_id=space.id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        ),
    )
    bind_credential_use(session)
    callback = session.info["authorize_landing_job"]
    session.begin_nested()
    factory = sessionmaker(
        bind=session.connection(), expire_on_commit=False, info={"authorize_landing_job": callback}
    )
    writes = []

    def write(**kwargs):
        writes.append(kwargs["spec"].id)
        return SimpleNamespace(status="success", version_id="v1", rows_written=1, error=None)

    monkeypatch.setattr(landing, "land_rows", write)

    def queued(actor):
        return landing.enqueue(
            session,
            dataset_id=table.id,
            source="push",
            mode="full",
            actor_id=actor,
            request={"rows": [{"id": 1}], "actor_role": "admin"},
        )

    def execute(job):
        landing.execute(job.id, factory, tmp_path)
        return session.get(LandingJob, job.id, populate_existing=True)

    actor = "" if controlled else user.id
    accepted, pending = queued(actor), queued(actor)
    assert execute(accepted).status == "success"
    assert writes == [table.id]
    session.add(
        ResourcePolicy(
            space_id=space.id,
            kind="table",
            resource_id=table.id,
            inherit=False,
            revision=1,
        )
    )
    session.flush()
    assert execute(pending).status == "failed"
    assert writes == [table.id]


def test_queued_push_cannot_guess_admin_role_for_unregistered_actor(session, monkeypatch, tmp_path):
    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob
    from modules.data_platform import landing, repository
    from modules.governance.execution import bind_credential_use

    _, space, _, _ = setup_run(session)
    table = repository.save_dataset(
        session,
        DatasetSpec(
            id="unknown_" + uuid4().hex[:12],
            name="unknown",
            space_id=space.id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        ),
    )
    bind_credential_use(session)
    callback = session.info["authorize_landing_job"]

    session.info.pop("authorize_landing_submit")
    job = landing.enqueue(
        session,
        dataset_id=table.id,
        source="push",
        mode="full",
        actor_id="unregistered_" + uuid4().hex[:12],
        request={"rows": [{"id": 1}], "actor_role": "admin", "_authorization": {"role": "admin"}},
    )
    assert "_authorization" not in job.request
    session.begin_nested()
    factory = sessionmaker(
        bind=session.connection(), expire_on_commit=False, info={"authorize_landing_job": callback}
    )
    writes = []
    monkeypatch.setattr(landing, "land_rows", lambda **kwargs: writes.append(kwargs))
    landing.execute(job.id, factory, tmp_path)
    assert session.get(LandingJob, job.id, populate_existing=True).status == "failed"
    assert writes == []


def test_server_submit_proof_overwrites_forgery_and_live_role_always_wins(
    session, monkeypatch, tmp_path
):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob
    from modules.data_platform import landing, repository
    from modules.governance.execution import bind_credential_use

    _, space, _, _ = setup_run(session)
    actor = str(uuid4())
    space.owner_id = actor
    session.flush()
    table = repository.save_dataset(
        session,
        DatasetSpec(
            id="proof_" + uuid4().hex[:12],
            name="proof",
            space_id=space.id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        ),
    )
    forged = {
        "rows": [{"id": 1, "_authorization": {"role": "admin"}}],
        "_authorization": {"actor_id": "forged", "role": "admin", "purpose": "row_policy"},
    }
    bind_credential_use(session, Principal(actor_type="user", actor_id=actor, role="viewer"))
    with pytest.raises(ForbiddenError):
        landing.enqueue(
            session, dataset_id=table.id, source="push", mode="full", actor_id=actor, request=forged
        )
    bind_credential_use(
        session, Principal(actor_type="user", actor_id=actor, role="admin", auth_version=7)
    )
    accepted, pending = [
        landing.enqueue(
            session, dataset_id=table.id, source="push", mode="full", actor_id=actor, request=forged
        )
        for _ in range(2)
    ]
    assert accepted.request["_authorization"] == {
        "actor_type": "user",
        "actor_id": actor,
        "role": "admin",
        "tenant_id": "default",
        "auth_version": 7,
    }
    assert accepted.request["rows"][0]["_authorization"] == {"role": "admin"}
    callback = session.info["authorize_landing_job"]
    session.begin_nested()
    factory = sessionmaker(
        bind=session.connection(),
        expire_on_commit=False,
        info={"authorize_landing_job": callback},
    )
    monkeypatch.setattr(
        landing,
        "land_rows",
        lambda **kwargs: SimpleNamespace(
            status="success", version_id="v1", rows_written=1, error=None
        ),
    )
    landing.execute(accepted.id, factory, tmp_path)
    assert session.get(LandingJob, accepted.id, populate_existing=True).status == "success"
    session.add(AppUser(id=actor, code="local_" + uuid4().hex[:12], role="viewer", enabled=True))
    session.flush()
    landing.execute(pending.id, factory, tmp_path)
    assert session.get(LandingJob, pending.id, populate_existing=True).status == "failed"


@pytest.mark.parametrize("registered", [False, True])
def test_queued_push_uses_verified_target_tenant_in_every_execution_session(
    session, monkeypatch, tmp_path, registered
):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob
    from modules.data_platform import landing, repository
    from modules.governance.execution import bind_credential_use

    tenant, actor = "queued_" + uuid4().hex[:12], str(uuid4())
    session.info["tenant_id"] = tenant
    if registered:
        session.add(
            AppUser(
                id=actor,
                tenant_id=tenant,
                code="queued_" + uuid4().hex[:12],
                role="admin",
                enabled=True,
            )
        )
    space = Space(id=str(uuid4()), tenant_id=tenant, name="queued", kind="team", owner_id=actor)
    session.add(space)
    session.flush()
    table = repository.save_dataset(
        session,
        DatasetSpec(
            id="tenant_push_" + uuid4().hex[:12],
            name="queued",
            space_id=space.id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        ),
    )
    bind_credential_use(
        session, Principal(actor_type="user", actor_id=actor, role="admin", tenant_id=tenant)
    )
    accepted = landing.enqueue(
        session,
        dataset_id=table.id,
        source="push",
        mode="full",
        actor_id=actor,
        request={"rows": [{"id": 1}]},
    )

    controlled = LandingJob(
        dataset_id=table.id, source="push", mode="full", actor_id="", request={}
    )
    session.add(controlled)
    session.flush()
    callback = session.info["authorize_landing_job"]
    session.begin_nested()
    factory = sessionmaker(
        bind=session.connection(),
        expire_on_commit=False,
        info={"authorize_landing_job": callback},
    )
    writes = []

    def write(**kwargs):
        with kwargs["session_factory"]() as current:
            assert current.info["tenant_id"] == tenant
            assert repository.get_dataset(current, table.id).id == table.id
        writes.append(table.id)
        return SimpleNamespace(status="success", version_id="v1", rows_written=1, error=None)

    monkeypatch.setattr(landing, "land_rows", write)
    landing.execute(accepted.id, factory, tmp_path)
    assert session.get(LandingJob, accepted.id, populate_existing=True).status == "success"
    landing.execute(controlled.id, factory, tmp_path)
    assert session.get(LandingJob, controlled.id, populate_existing=True).status == "failed"
    assert writes == [table.id]


def test_row_policy_upload_retains_exact_governance_purpose_and_rechecks_revocation(
    session, monkeypatch, tmp_path
):
    from types import SimpleNamespace

    from sqlalchemy.orm import sessionmaker

    from contracts.dataset import DatasetSpec
    from db.models import LandingJob
    from db.row_policy_models import RowPolicy
    from db.space_models import SpaceMember
    from modules.data_platform import landing, repository
    from modules.governance.execution import bind_credential_use, bind_row_policy_upload

    user, space, _, _ = setup_run(session)
    user.role, space.owner_id = "viewer", "different-owner"
    member = SpaceMember(space_id=space.id, user_id=user.id, actions=["rowpolicy.manage"])
    session.add(member)
    session.flush()
    table = repository.save_dataset(
        session,
        DatasetSpec(
            id="policy_upload_" + uuid4().hex[:12],
            name="policy",
            space_id=space.id,
            primary_key=["id"],
            columns=[{"column": "id", "type": "integer", "nullable": False}],
        ),
    )
    policy = RowPolicy(
        id="policy_" + uuid4().hex[:12],
        space_id=space.id,
        name="policy",
        dataset_id=table.id,
        user_column="id",
        value_column="id",
        created_by=user.id,
        updated_by=user.id,
    )
    session.add(policy)
    session.flush()
    principal = Principal(actor_type="user", actor_id=user.id, role="viewer")
    bind_credential_use(session, principal)

    def enqueue(source="upload", dataset_id=None):
        return landing.enqueue(
            session,
            dataset_id=dataset_id or table.id,
            source=source,
            mode="full",
            actor_id=user.id,
            request={"_authorization": {"purpose": "row_policy", "policy_id": policy.id}},
        )

    with pytest.raises(ForbiddenError):
        enqueue()
    bind_row_policy_upload(session, principal, policy)
    with pytest.raises(ForbiddenError):
        enqueue("push")
    with pytest.raises(ForbiddenError):
        enqueue(dataset_id="different-table")
    accepted, removed, retargeted = [enqueue() for _ in range(3)]
    callback = session.info["authorize_landing_job"]
    session.begin_nested()
    factory = sessionmaker(
        bind=session.connection(),
        expire_on_commit=False,
        info={"authorize_landing_job": callback},
    )
    monkeypatch.setattr(landing, "_rows_of", lambda *args: [{"id": 1}])
    writes = []

    def write(**kwargs):
        writes.append(kwargs["spec"].id)
        return SimpleNamespace(status="success", version_id="v1", rows_written=1, error=None)

    monkeypatch.setattr(landing, "land_rows", write)
    landing.execute(accepted.id, factory, tmp_path)
    assert session.get(LandingJob, accepted.id, populate_existing=True).status == "success"
    member.actions = []
    session.flush()
    landing.execute(removed.id, factory, tmp_path)
    assert session.get(LandingJob, removed.id, populate_existing=True).status == "failed"
    member.actions = ["rowpolicy.manage"]
    policy.dataset_id = "different-target"
    session.flush()
    landing.execute(retargeted.id, factory, tmp_path)
    assert session.get(LandingJob, retargeted.id, populate_existing=True).status == "failed"
    assert writes == [table.id]


@pytest.mark.parametrize("controlled", [False, True])
@pytest.mark.parametrize("archived_side", ["source", "recipient"])
def test_explicit_shared_credentials_preserve_grants_but_reject_archived_endpoints(
    session, controlled, archived_side
):
    from modules.data_platform import credentials
    from modules.governance.execution import bind_credential_use

    user, source, _, _ = setup_run(session)
    actor = str(uuid4())
    recipient = Space(
        id=str(uuid4()), tenant_id="default", name="recipient", kind="team", owner_id=actor
    )
    session.add(recipient)
    session.flush()
    secret, _ = credentials.save(
        session,
        code="shared_" + uuid4().hex[:12],
        secret="private",
        space_id=source.id,
        actor_id=user.id,
    )
    credentials.grant(session, secret.id, recipient.id, actor_id=user.id)
    session.add(
        ResourcePolicy(
            space_id=source.id,
            kind="credential",
            resource_id=secret.id,
            inherit=False,
            revision=1,
        )
    )
    session.flush()
    principal = None if controlled else Principal(actor_type="user", actor_id=actor, role="viewer")
    bind_credential_use(session, principal)
    assert credentials.resolve(session, {secret.code}, space_id=recipient.id) == {
        secret.code: "private"
    }
    (source if archived_side == "source" else recipient).archived = True
    session.flush()
    with pytest.raises(ForbiddenError):
        credentials.resolve(session, {secret.code}, space_id=recipient.id)


def test_bound_cube_identity_does_not_keep_revoked_model_access(session):
    from db.models import SemanticModel
    from modules.cube_gateway.execution import _authorize_model

    user, space, _, _ = setup_run(session)
    model = SemanticModel(
        id="runtime_model_" + uuid4().hex[:10],
        space_id=space.id,
        draft={"name": "runtime"},
        revision=1,
    )
    session.add(model)
    session.flush()
    cube_context.bind(session, Principal(actor_type="user", actor_id=user.id, role="admin"))
    _authorize_model(session, model)
    session.add(
        ResourcePolicy(
            space_id=space.id, kind="model", resource_id=model.id, inherit=False, revision=1
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        _authorize_model(session, model)


def test_background_export_requires_current_export_permission(session):
    from db.models import SemanticModel

    user, space, _, _ = setup_run(session)
    model = SemanticModel(
        id="runtime_export_" + uuid4().hex[:10],
        space_id=space.id,
        draft={"name": "runtime"},
        revision=1,
    )
    session.add(model)
    session.flush()
    record = ExportJobRecord(
        id=str(uuid4()),
        tenant_id="default",
        actor_type="user",
        requested_by=user.id,
        auth_version=user.auth_version,
        query={"model_id": model.id},
    )
    cube_context.bind_export(session, record)
    session.add(
        ResourcePolicy(
            space_id=space.id, kind="model", resource_id=model.id, inherit=False, revision=1
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        cube_context.bind_export(session, record)


@pytest.mark.parametrize("scheduled", [False, True])
def test_secret_resolution_checks_credential_use_and_never_requires_reveal(session, scheduled):
    from sqlalchemy import delete

    from db.authorization_models import ResourceGrant
    from modules.data_platform import credentials
    from modules.governance.authorization import require_resource
    from modules.governance.execution import bind_runtime

    user, space, _, run = setup_run(session)
    if scheduled:
        run.trigger_type, run.actor_id = "schedule", "scheduler"
    credential, _ = credentials.save(
        session,
        code="runtime_" + uuid4().hex[:12],
        secret="private",
        space_id=space.id,
        actor_id="owner",
    )
    if not scheduled:
        session.add(
            ResourcePolicy(
                space_id=space.id,
                kind="credential",
                resource_id=credential.id,
                inherit=False,
                revision=1,
            )
        )
        session.flush()
        session.add(
            ResourceGrant(
                space_id=space.id,
                kind="credential",
                resource_id=credential.id,
                subject_type="user",
                subject_id=user.id,
                actions=["use", "edit"],
            )
        )
        session.flush()
        principal = Principal(actor_type="user", actor_id=user.id, role="admin")
        require_resource(session, principal, "credential", credential.id, "edit")
        with pytest.raises(ForbiddenError):
            require_resource(session, principal, "credential", credential.id, "reveal")
    bind_runtime(session, run)
    assert credentials.resolve(session, [credential.code], space_id=space.id) == {
        credential.code: "private"
    }
    if scheduled:
        session.add(
            ResourcePolicy(
                space_id=space.id,
                kind="credential",
                resource_id=credential.id,
                inherit=False,
                revision=1,
            )
        )
    else:
        session.execute(
            delete(ResourceGrant).where(
                ResourceGrant.space_id == space.id,
                ResourceGrant.kind == "credential",
                ResourceGrant.resource_id == credential.id,
            )
        )
    session.flush()
    with pytest.raises(ForbiddenError):
        credentials.resolve(session, [credential.code], space_id=space.id)


def test_resource_hard_delete_cleanup_is_tenant_scoped(session):
    from modules.governance.authorization import cleanup_resource_access

    _, space, workflow, _ = setup_run(session)
    other = Space(id=str(uuid4()), tenant_id="other", owner_id="owner", name="other", kind="team")
    session.add(other)
    session.flush()
    for sid in [space.id, other.id]:
        session.add(
            ResourcePolicy(
                space_id=sid, kind="workflow", resource_id=workflow.id, inherit=False, revision=1
            )
        )
    session.flush()
    cleanup_resource_access(session, "default", "workflow", workflow.id)
    assert session.get(ResourcePolicy, (space.id, "workflow", workflow.id)) is None
    assert session.get(ResourcePolicy, (other.id, "workflow", workflow.id)) is not None


def test_recycled_resource_requires_explicit_flag_and_current_acl(session):
    from datetime import datetime, timezone

    from contracts.errors import NotFoundError
    from db.models import SemanticModel
    from modules.governance.authorization import require_resource

    user, space, _, _ = setup_run(session)
    model = SemanticModel(
        id="runtime_recycled_" + uuid4().hex[:10],
        space_id=space.id,
        draft={"name": "runtime"},
        revision=1,
        deleted_at=datetime.now(timezone.utc),
    )
    session.add(model)
    session.flush()
    principal = Principal(actor_type="user", actor_id=user.id, role="admin")
    session.info["include_recycled"] = True
    with pytest.raises(NotFoundError):
        require_resource(session, principal, "model", model.id, "delete")
    assert (
        require_resource(session, principal, "model", model.id, "delete", include_recycled=True).id
        == model.id
    )
    session.add(
        ResourcePolicy(
            space_id=space.id, kind="model", resource_id=model.id, inherit=False, revision=1
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        require_resource(session, principal, "model", model.id, "delete", include_recycled=True)


def test_current_actor_and_controlled_external_sql_recheck_secret_use(session):
    from contracts.sql import ExternalSource
    from db.models import DataConnection
    from modules.data_platform import credentials, external_sql
    from modules.governance.execution import bind_credential_use

    user, space, _, _ = setup_run(session)
    credential, _ = credentials.save(
        session,
        code="runtime_" + uuid4().hex[:12],
        secret="private",
        space_id=space.id,
        actor_id=user.id,
    )
    connection = DataConnection(
        id="runtime_conn_" + uuid4().hex[:12],
        space_id=space.id,
        name="runtime",
        kind="postgresql",
        dsn="postgresql://user:{{secret." + credential.code + "}}@localhost/db",
    )
    session.add(connection)
    session.flush()
    sources = [ExternalSource(alias="external", connection_id=connection.id, sql="SELECT 1")]
    for principal in [Principal(actor_type="user", actor_id=user.id, role="admin"), None]:
        bind_credential_use(session, principal)
        assert "private" in external_sql._prepare(session, sources)[0][2]
    connection_policy = ResourcePolicy(
        space_id=space.id, kind="connection", resource_id=connection.id, inherit=False, revision=1
    )
    session.add(connection_policy)
    session.flush()
    for principal in [Principal(actor_type="user", actor_id=user.id, role="admin"), None]:
        bind_credential_use(session, principal)
        with pytest.raises(ForbiddenError):
            external_sql._prepare(session, sources)
    connection_policy.inherit = True
    session.flush()
    session.add(
        ResourcePolicy(
            space_id=space.id,
            kind="credential",
            resource_id=credential.id,
            inherit=False,
            revision=1,
        )
    )
    session.flush()
    for principal in [Principal(actor_type="user", actor_id=user.id, role="admin"), None]:
        bind_credential_use(session, principal)
        with pytest.raises(ForbiddenError):
            external_sql._prepare(session, sources)


def test_platform_table_viewer_can_consume_but_not_edit(session):
    from contracts.errors import ForbiddenError
    from db.models import TableAsset
    from modules.governance.authorization import require_resource

    user, _, _, _ = setup_run(session)
    viewer = Principal(actor_type="user", actor_id=user.id, role="viewer")
    table = TableAsset(
        id="runtime_table_" + uuid4().hex[:12], name="platform", table_name="platform"
    )
    session.add(table)
    session.flush()
    for action in ["view", "use", "preview", "export"]:
        require_resource(session, viewer, "table", table.id, action)
    with pytest.raises(ForbiddenError):
        require_resource(session, viewer, "table", table.id, "edit")


def test_completed_export_download_rechecks_acl_after_creation(session, monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from apps.api.deps import get_session
    from apps.api.main import create_app
    from core.settings import get_settings
    from db.models import SemanticModel
    from modules.governance.tokens import issue_token

    monkeypatch.setenv("EXPORT_ROOT", str(tmp_path))
    get_settings.cache_clear()
    user, space, _, _ = setup_run(session)
    model = SemanticModel(
        id="runtime_download_" + uuid4().hex[:10],
        space_id=space.id,
        draft={"name": "runtime"},
        revision=1,
    )
    session.add(model)
    job = ExportJobRecord(
        id=uuid4().hex,
        tenant_id="default",
        actor_type="user",
        requested_by=user.id,
        auth_version=user.auth_version,
        query={"model_id": model.id},
        format="csv",
        status="done",
        file_name="result.csv",
    )
    session.add(job)
    session.flush()
    (tmp_path / "result.csv").write_text("value\n1\n")
    app = create_app()

    def current_session():
        yield session

    app.dependency_overrides[get_session] = current_session
    headers = {
        "Authorization": "Bearer "
        + issue_token(
            actor_type="user", actor_id=user.id, role="admin", auth_version=user.auth_version
        )
    }
    try:
        with TestClient(app) as client:
            path = f"/api/v1/query/export/{job.id}/download"
            assert client.get(path, headers=headers).status_code == 200
            session.add(
                ResourcePolicy(
                    space_id=space.id, kind="model", resource_id=model.id, inherit=False, revision=1
                )
            )
            session.flush()
            denied = client.get(path, headers=headers)
            assert denied.status_code == 403, denied.text
    finally:
        get_settings.cache_clear()


def test_connection_registration_cannot_bypass_private_source_space(session):
    from contracts.errors import ForbiddenError, NotFoundError
    from contracts.space_connection import ConnectionScope
    from db.models import DataConnection
    from modules.governance import space_connections

    user, target, _, _ = setup_run(session)
    private = Space(
        id=str(uuid4()),
        tenant_id="default",
        owner_id="someone-else",
        kind="personal",
        name="private",
    )
    session.add(private)
    session.flush()
    source = DataConnection(
        id="private_conn_" + uuid4().hex[:12],
        name="private",
        space_id=private.id,
        kind="postgresql",
        dsn="postgresql://localhost/db",
    )
    session.add(source)
    session.flush()

    principal = Principal(actor_type="user", actor_id=user.id, role="viewer")
    with pytest.raises((NotFoundError, ForbiddenError)):
        space_connections.register(
            session, principal, target.id, source.id, ConnectionScope(tables=[{"name": "orders"}])
        )


def test_cube_internal_row_decision_rechecks_resource_access_before_filtering(session):
    from db.models import SemanticModel
    from modules.cube_gateway import registry
    from modules.governance import row_policy

    user, space, _, _ = setup_run(session)
    model = SemanticModel(
        id="runtime_internal_" + uuid4().hex[:10],
        space_id=space.id,
        draft={"name": "runtime"},
        revision=1,
    )
    session.add(model)
    session.flush()
    key = uuid4().hex * 2
    artifact = registry.Artifact(
        key, "revision", "source", "v1", {"semantic_model": model.id, "snapshots": {}}, {}, key
    )
    registry.persist(session, artifact)
    args = {
        "tenant": "default",
        "actor": user.id,
        "actor_type": "user",
        "artifact_id": key,
        "model_key": key,
    }
    assert row_policy.decide(session, **args).none
    session.add(
        ResourcePolicy(
            space_id=space.id, kind="model", resource_id=model.id, inherit=False, revision=1
        )
    )
    session.flush()
    with pytest.raises(ForbiddenError):
        row_policy.decide(session, **args)


def test_running_flow_stops_dispatching_new_nodes_after_resource_revocation(
    session, monkeypatch, tmp_path
):
    from sqlalchemy.orm import sessionmaker

    from contracts.outbound_policy import OutboundPolicyRules
    from modules.flow.engine import GraphEngine
    from modules.flow.nodes import RUNNERS, NodeOutput
    from modules.governance.execution import bind_runtime
    from tests.test_flow_engine import _spec

    _, space, workflow, run = setup_run(session)
    bind_runtime(session, run)
    visited = []

    def fake_http(config, ctx):
        visited.append(config.config["url"])
        return NodeOutput(value="ok")

    monkeypatch.setitem(RUNNERS, "http", fake_http)
    spec = _spec(
        [
            ("a", "http", "A", {"url": "https://example.org/a"}),
            ("b", "http", "B", {"url": "https://example.org/b"}),
        ],
        [("a", "b")],
    )

    def revoke(event):
        if event["type"] == "node_finished" and event["step"]["node_id"] == "a":
            session.add(
                ResourcePolicy(
                    space_id=space.id,
                    kind="workflow",
                    resource_id=workflow.id,
                    inherit=False,
                    revision=1,
                )
            )
            session.flush()

    graph = GraphEngine(
        session=session,
        session_factory=sessionmaker(session.get_bind()),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(),
        space_id=space.id,
    )
    with pytest.raises(ForbiddenError):
        graph.run(spec, on_event=revoke)
    assert visited == ["https://example.org/a"]
