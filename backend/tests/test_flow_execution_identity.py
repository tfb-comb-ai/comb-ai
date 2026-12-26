from __future__ import annotations

import uuid
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import ForbiddenError
from core.settings import get_settings
from db.models import AppUser, Workflow, WorkflowRun
from db.space_models import Space, SpaceMember
from modules.governance.execution import authorize_run

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT space_id FROM workflow LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        yield s
        s.rollback()


def _fixture(session: Session, *, member: bool = True) -> tuple[Space, Workflow]:
    tag = uuid.uuid4().hex[:8]
    space = Space(
        id=str(uuid.uuid4()),
        tenant_id="default",
        name=f"执行空间{tag}",
        kind="team",
        owner_id="owner",
    )
    session.add(space)

    session.flush()
    if member:
        session.add(SpaceMember(space_id=space.id, user_id="analyst", actions=[]))
    workflow = Workflow(id=f"wf_ident_{tag}", tenant_id="default", name="取数", space_id=space.id)
    session.add(workflow)
    session.flush()
    return space, workflow


def _run(workflow: Workflow, *, actor: str = "analyst", trigger: str = "manual") -> WorkflowRun:
    return WorkflowRun(
        id=str(uuid.uuid4()),
        workflow_id=workflow.id,
        version=1,
        trigger_type=trigger,
        tenant_id="default",
        actor_type="user",
        actor_id=actor,
        actor_role="admin",
    )


def test_a_queued_run_is_denied_once_the_actor_is_no_longer_an_admin(session: Session) -> None:

    space, workflow = _fixture(session)
    user = AppUser(code=f"exec-{uuid.uuid4().hex[:8]}", enabled=True, role="admin")
    session.add(user)
    session.flush()
    session.add(SpaceMember(space_id=space.id, user_id=user.id, actions=[]))
    session.flush()
    run = _run(workflow, actor=user.id)
    authorize_run(session, run)

    session.delete(session.get(SpaceMember, (space.id, user.id)))
    session.flush()
    authorize_run(session, run)

    user.role = "viewer"
    session.flush()
    with pytest.raises(ForbiddenError, match="管理员"):
        authorize_run(session, run)


def test_the_owner_does_not_need_a_member_row(session: Session) -> None:
    _space, workflow = _fixture(session, member=False)
    authorize_run(session, _run(workflow, actor="owner"))


@pytest.mark.parametrize("scope", ["space", "platform", "adhoc"])
def test_disabled_user_cannot_execute_queued_work(scope: str, session: Session) -> None:
    space, workflow = _fixture(session)
    user = AppUser(code=f"exec-{uuid.uuid4().hex[:8]}", enabled=True, role="admin")
    session.add(user)
    session.flush()
    space.owner_id = user.id
    if scope == "platform":
        workflow.space_id = None
    run = _run(workflow, actor=user.id)
    if scope == "adhoc":
        run.workflow_id = "(未保存)"
        run.request = {"kind": "adhoc", "spec": {}}
    session.flush()
    authorize_run(session, run)
    user.enabled = False
    session.flush()
    with pytest.raises(ForbiddenError, match="停用"):
        authorize_run(session, run)


def test_missing_workflow_is_not_treated_as_an_adhoc_run(session: Session) -> None:
    _, workflow = _fixture(session)
    run = _run(workflow)
    run.request = {"kind": "debug", "spec": {}}
    session.delete(workflow)
    session.flush()
    with pytest.raises(ForbiddenError, match="不存在"):
        authorize_run(session, run)


def test_a_schedule_runs_on_the_space_identity_not_a_person(session: Session) -> None:

    space, workflow = _fixture(session, member=False)
    run = _run(workflow, actor="scheduler", trigger="schedule")
    authorize_run(session, run)

    space.archived = True
    session.flush()
    with pytest.raises(ForbiddenError):
        authorize_run(session, run)


def test_platform_level_and_adhoc_runs_are_untouched(session: Session) -> None:

    tag = uuid.uuid4().hex[:8]
    platform = Workflow(id=f"wf_plain_{tag}", tenant_id="default", name="平台级")
    session.add(platform)
    session.flush()
    authorize_run(session, _run(platform, actor="nobody"))

    adhoc = WorkflowRun(
        id=str(uuid.uuid4()),
        workflow_id="(未保存)",
        version=0,
        trigger_type="manual",
        tenant_id="default",
        actor_type="user",
        actor_id="dev",
        actor_role="admin",
        request={"kind": "adhoc", "spec": {}},
    )
    authorize_run(session, adhoc)


@pytest.mark.parametrize("disabled", [False, True])
def test_the_scheduler_marks_a_denied_run_failed_instead_of_running_it(
    session: Session, monkeypatch: pytest.MonkeyPatch, disabled: bool
) -> None:

    from apps.scheduler.main import SchedulerApp
    from modules.flow import runner

    space, workflow = _fixture(session, member=False)
    run = _run(workflow)

    user = AppUser(
        code=f"exec-{uuid.uuid4().hex[:8]}",
        enabled=not disabled,
        role="admin" if disabled else "viewer",
    )
    session.add(user)
    session.flush()
    if disabled:
        space.owner_id = user.id
    run.actor_id = user.id
    session.add(run)
    session.commit()

    def refuse(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("被拒的执行不该真跑起来")

    monkeypatch.setattr(runner, "execute", refuse)
    app = SchedulerApp()
    try:
        app._run_one_flow(run.id)
    finally:
        app._flow_workers.shutdown(wait=False)

    session.expire_all()
    after = session.get(WorkflowRun, run.id)
    assert after is not None
    assert after.status == "failed"
    assert ("停用" if disabled else "管理员") in (after.error or "")
    session.delete(after)
    session.delete(workflow)
    session.delete(space)
    session.delete(user)
    session.commit()
