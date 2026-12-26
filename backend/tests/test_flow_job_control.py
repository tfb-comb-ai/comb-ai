from __future__ import annotations

import time
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import ConflictError, RunCancelledError
from contracts.flow import FlowNode, FlowRunResult, FlowSpec
from contracts.outbound_policy import OutboundPolicyRules, OutboundPolicySave
from core.settings import get_settings
from db.models import Workflow, WorkflowRun
from modules.flow import repository

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT lane FROM workflow_run LIMIT 0"))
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


def _workflow(session: Session, wid: str, *, lane: str = "", timeout: int = 0) -> str:
    session.merge(Workflow(id=wid, name=wid, lane=lane, timeout_seconds=timeout))
    session.flush()
    return wid


def _isolate(session: Session, *keep: WorkflowRun) -> None:

    ids = [run.id for run in keep]
    session.execute(
        text(
            "UPDATE workflow_run SET status = 'success' WHERE status = 'queued' AND id <> ALL(:k)"
        ),
        {"k": ids},
    )
    session.flush()


def _enqueue(session: Session, wid: str) -> WorkflowRun:
    return repository.enqueue_run(
        session,
        workflow_id=wid,
        version=0,
        trigger_type="manual",
        actor_id="tester",
        request={"kind": "workflow", "params": {}},
    )


def test_each_workflow_gets_its_own_lane_by_default(session: Session) -> None:

    wid = _workflow(session, "wf_lane_default")
    assert _enqueue(session, wid).lane == wid


def test_workflows_can_share_a_lane_to_run_in_turn(session: Session) -> None:

    a = _workflow(session, "wf_lane_a", lane="apm")
    b = _workflow(session, "wf_lane_b", lane="apm")
    assert _enqueue(session, a).lane == _enqueue(session, b).lane == "apm"


def test_a_busy_lane_is_skipped_but_others_still_get_picked_up(session: Session) -> None:

    slow = _workflow(session, "wf_busy", lane="slow")
    other = _workflow(session, "wf_free", lane="quick")
    first = _enqueue(session, slow)
    second = _enqueue(session, other)
    session.flush()
    _isolate(session, first, second)

    got = repository.claim_next_run(session, worker_id="w1", busy_lanes={"slow"})
    assert got is not None and got.lane == "quick", "慢通道占着不该挡住别的通道"

    nothing = repository.claim_next_run(session, worker_id="w1", busy_lanes={"slow", "quick"})
    assert nothing is None, "通道都占着的时候不能再领"


def test_cancelling_a_queued_run_settles_it_without_starting(session: Session) -> None:

    run = _enqueue(session, _workflow(session, "wf_cancel_queued"))
    session.flush()
    _isolate(session, run)
    repository.request_cancel(session, run.id)
    assert run.status == "cancelled"
    assert repository.claim_next_run(session, worker_id="w1") is None, "取消掉的不该再被领走"


def test_cancel_reaches_a_running_job_through_the_heartbeat(session: Session) -> None:

    run = _enqueue(session, _workflow(session, "wf_cancel_running"))
    session.flush()
    _isolate(session, run)
    repository.claim_next_run(session, worker_id="w1")

    stop, reason = repository.beat(session, run.id)
    assert (stop, reason) == (False, ""), "没人按停止的时候不该停"

    repository.request_cancel(session, run.id)
    stop, reason = repository.beat(session, run.id)
    assert stop and "停止" in reason


def test_a_finished_run_cannot_be_cancelled(session: Session) -> None:

    run = _enqueue(session, _workflow(session, "wf_cancel_done"))
    run.status = "success"
    session.flush()
    with pytest.raises(ConflictError):
        repository.request_cancel(session, run.id)


def test_the_deadline_counts_from_when_it_starts_running(session: Session) -> None:

    wid = _workflow(session, "wf_timeout", timeout=60)
    run = _enqueue(session, wid)
    session.flush()

    run.started_at = datetime.now(timezone.utc) - timedelta(hours=1)
    session.flush()
    _isolate(session, run)

    repository.claim_next_run(session, worker_id="w1")
    assert run.deadline_at is not None
    assert run.deadline_at > datetime.now(timezone.utc), "排队那一个小时不该算进超时"


def test_no_timeout_configured_means_no_deadline(session: Session) -> None:
    run = _enqueue(session, _workflow(session, "wf_no_timeout", timeout=0))
    session.flush()
    _isolate(session, run)
    repository.claim_next_run(session, worker_id="w1")
    assert run.deadline_at is None


def test_passing_the_deadline_stops_it(session: Session) -> None:

    run = _enqueue(session, _workflow(session, "wf_deadline", timeout=1))
    session.flush()
    _isolate(session, run)
    repository.claim_next_run(session, worker_id="w1")
    run.deadline_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    session.flush()

    stop, reason = repository.beat(session, run.id)
    assert stop and "上限" in reason


def test_a_run_whose_worker_died_is_reclaimed(session: Session) -> None:

    run = _enqueue(session, _workflow(session, "wf_zombie"))
    session.flush()
    _isolate(session, run)
    repository.claim_next_run(session, worker_id="w1")
    run.heartbeat_at = datetime.now(timezone.utc) - timedelta(
        seconds=repository.STALE_AFTER_SECONDS + 5
    )
    session.flush()

    assert len(repository.reclaim_stale_runs(session)) >= 1
    assert run.status == "failed"
    assert "进程" in (run.error or "")


def test_a_run_that_is_still_beating_is_left_alone(session: Session) -> None:

    run = _enqueue(session, _workflow(session, "wf_alive"))
    session.flush()
    _isolate(session, run)
    repository.claim_next_run(session, worker_id="w1")
    run.claimed_at = datetime.now(timezone.utc) - timedelta(hours=2)
    repository.beat(session, run.id)
    session.flush()

    reclaimed = {r.id for r in session.query(WorkflowRun).filter_by(status="failed")}
    repository.reclaim_stale_runs(session)
    session.flush()
    assert run.status == "running", "还在打卡的不能收"
    assert run.id not in reclaimed


def test_long_loops_inside_a_node_check_too() -> None:

    from unittest.mock import Mock

    from modules.flow.nodes import halt_if_asked

    ctx = Mock()
    ctx.should_stop = lambda: ""
    halt_if_asked(ctx)

    ctx.should_stop = lambda: "已停止（有人按了停止）"
    with pytest.raises(RunCancelledError, match="已停止"):
        halt_if_asked(ctx)


@pytest.fixture
def engine_no_db(monkeypatch: pytest.MonkeyPatch):

    from pathlib import Path
    from unittest.mock import Mock

    from modules.flow import engine as engine_module

    monkeypatch.setattr(
        engine_module.credential_store, "resolve", lambda _session, _names, **_kw: {}
    )
    monkeypatch.setattr(
        engine_module.credential_store, "outbound_hosts", lambda _session, _names, **_kw: {}
    )
    return engine_module.GraphEngine(
        session=Mock(),
        session_factory=Mock(),
        data_root=Path("data"),
        outbound_policy=OutboundPolicyRules(),
    )


def test_each_flow_run_loads_current_database_policy(
    engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext
    from pathlib import Path
    from unittest.mock import Mock

    from modules.data_platform import outbound_policy
    from modules.flow import runner

    captured: list[list[str]] = []

    class FakeEngine:
        def __init__(self, **kwargs):  # noqa: ANN003
            captured.append(kwargs["outbound_policy"].site_rules)

    factory = sessionmaker(bind=engine, expire_on_commit=False)
    run = WorkflowRun(
        id="policy-snapshot",
        workflow_id="wf-policy",
        actor_id="tester",
        tenant_id="default",
        request={"kind": "debug"},
    )
    monkeypatch.setattr(runner, "GraphEngine", FakeEngine)
    monkeypatch.setattr(runner, "_load_spec", lambda *args: FlowSpec())
    monkeypatch.setattr(
        runner,
        "_debug_one",
        lambda *args: FlowRunResult(status="success"),
    )
    monkeypatch.setattr(runner, "Heartbeat", lambda *args: nullcontext(Mock(should_stop=Mock())))
    monkeypatch.setattr(runner.repository, "finish_run", lambda *args, **kwargs: None)
    monkeypatch.setattr(runner, "_space_of", lambda *args: None)

    try:
        with factory() as session:
            outbound_policy.save(
                session, OutboundPolicySave(site_rules=["old.example.com"]), actor="admin"
            )
            session.commit()
        runner.execute(run, session_factory=factory, data_root=Path("."))

        with factory() as session:
            outbound_policy.save(
                session, OutboundPolicySave(site_rules=["new.example.com"]), actor="admin"
            )
            session.commit()
        runner.execute(run, session_factory=factory, data_root=Path("."))
    finally:
        with factory() as session:
            outbound_policy.save(session, OutboundPolicySave(), actor="test-cleanup")
            session.commit()

    assert captured == [["old.example.com"], ["new.example.com"]]


def test_a_cancelled_run_is_not_recorded_as_failed(engine_no_db) -> None:

    spec = FlowSpec(
        nodes=[
            FlowNode(id="start", kind="start", label="开始", config={}),
            FlowNode(id="t", kind="template", label="模板", config={"template": "hi"}),
            FlowNode(id="end", kind="end", label="结束", config={}),
        ],
        edges=[{"source": "start", "target": "t"}, {"source": "t", "target": "end"}],
    )
    result = engine_no_db.run(spec, should_stop=lambda: "已停止（有人按了停止）")
    assert result.status == "cancelled"
    assert "停止" in (result.error or "")
    assert not any(s.status == "failed" for s in result.steps), "取消不该把节点记成失败"


def test_cancelling_does_not_leave_the_run_spinning(engine_no_db) -> None:

    spec = FlowSpec(
        nodes=[
            FlowNode(id="start", kind="start", label="开始", config={}),
            FlowNode(id="end", kind="end", label="结束", config={}),
        ],
        edges=[{"source": "start", "target": "end"}],
    )
    started = time.perf_counter()
    result = engine_no_db.run(spec, should_stop=lambda: "超过这条流程配的 1 秒上限，已停止")
    assert result.status == "cancelled"
    assert time.perf_counter() - started < 5, "不该在那儿转"


def test_the_progress_stream_ends_when_a_run_is_cancelled(session: Session) -> None:

    from apps.api.routers import flows as flows_router

    assert "cancelled" in flows_router.TERMINAL_RUN_STATUSES

    run = _enqueue(session, _workflow(session, "wf_stream_done"))
    session.flush()
    _isolate(session, run)
    repository.claim_next_run(session, worker_id="w1")
    run.status = "cancelled"
    run.finished_at = datetime.now(timezone.utc)
    session.commit()

    try:
        events, finished = flows_router._poll_run(run.id, {})
        assert finished, "取消的执行必须让流结束"
        assert any(e["type"] == "done" for e in events)
        assert next(e for e in events if e["type"] == "done")["result"]["status"] == "cancelled"
    finally:
        session.execute(text("DELETE FROM workflow_run WHERE workflow_id = 'wf_stream_done'"))
        session.commit()


def test_terminal_statuses_are_defined_in_one_place() -> None:

    import subprocess

    hits = subprocess.run(
        ["grep", "-rn", '"success", "failed"', "--include=*.py", "apps", "modules"],
        capture_output=True,
        text=True,
        cwd=__import__("pathlib").Path(__file__).resolve().parents[1],
    ).stdout.strip()
    offenders = [
        line
        for line in hits.splitlines()
        if "Literal[" not in line and "TERMINAL_RUN_STATUSES" not in line
    ]
    assert not offenders, "这些地方把终态列表又抄了一遍：\n" + "\n".join(offenders)


def test_连点运行_还没开始的同一次运行只排一单(session: Session) -> None:

    wid = _workflow(session, f"wf_dedupe_{datetime.now(timezone.utc).timestamp():.0f}")
    first = _enqueue(session, wid)
    assert _enqueue(session, wid).id == first.id
    first.status = "running"
    session.flush()
    assert _enqueue(session, wid).id != first.id


def test_a_non_default_tenant_workflow_still_gets_its_deadline(session: Session) -> None:

    session.info["tenant_id"] = "t_timeout"
    workflow = session.merge(Workflow(id="wf_tenant_timeout", name="wf", timeout_seconds=60))
    session.flush()
    run = repository.enqueue_run(
        session,
        workflow_id="wf_tenant_timeout",
        version=0,
        trigger_type="manual",
        tenant_id="t_timeout",
        actor_id="tester",
        request={"kind": "workflow", "params": {}},
    )
    session.flush()
    session.info.pop("tenant_id")
    session.expunge(workflow)
    _isolate(session, run)

    repository.claim_next_run(session, worker_id="w1")
    assert run.deadline_at is not None
