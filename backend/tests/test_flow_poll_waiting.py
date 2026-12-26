from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock

import httpx
import pytest

from contracts.errors import InvalidRequestError
from contracts.flow import FlowNode, FlowSpec
from contracts.outbound_policy import OutboundPolicyRules
from modules.flow import engine as engine_module
from modules.flow import frames, nodes
from modules.flow import graph as flow_graph
from modules.flow.variables import VariablePool


@pytest.fixture(autouse=True)
def _fast(monkeypatch: pytest.MonkeyPatch) -> None:

    monkeypatch.setattr(nodes, "check_outbound_url", lambda *a, **k: None)
    monkeypatch.setattr(nodes, "QUICK_WINDOW", 0)


class Upstream:
    def __init__(self, answers: list[object]) -> None:
        self.answers = list(answers)
        self.submitted = 0

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            self.submitted += 1
            return httpx.Response(200, json={"status": True, "data": f"task-{self.submitted}"})
        assert "/run/task-1/result" in str(request.url), "问的必须是刚提交的那个任务"
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, int):
            return httpx.Response(answer, text="upstream hiccup")
        return httpx.Response(200, json=answer)


SUBMIT = {
    "id": "s",
    "kind": "http",
    "label": "提交取数任务",
    "config": {
        "method": "POST",
        "url": "https://apm.example.com/run",
        "body": '{"year": "{{开始.year}}"}',
        "pluck": "$.data",
    },
}


def _result(**config: object) -> FlowNode:

    return FlowNode(
        id="r",
        kind="http",
        label="取回结果",
        config={
            "url": "https://apm.example.com/run/{{提交取数任务}}/result",
            "items_path": "$.data",
            "ready_path": "$.data",
            "interval_seconds": 10,
            **config,
        },
    )


def _ctx(root: Path, upstream: Upstream, resume: dict | None = None) -> nodes.NodeContext:
    pool = VariablePool()
    pool.publish("start", label="开始", value={"year": "2026"})
    pool.publish("s", label="提交取数任务", value="task-1")
    return nodes.NodeContext(
        pool=pool,
        session=None,  # type: ignore[arg-type]
        session_factory=None,  # type: ignore[arg-type]
        data_root=root,
        outbound_policy=OutboundPolicyRules(),
        client=httpx.Client(transport=httpx.MockTransport(upstream)),
        inputs=[],
        spool=frames.run_dir(root, "run-wait"),
        resume=resume,
    )


ROWS = [{"Entity": "E1", "data": "1.10"}, {"Entity": "E2", "data": "2.20"}]
APM_FAILED = {
    "status": False,
    "code": 42030009,
    "message": "批量查询维度成员失败：表达式错误，无法识别字符:第1行,第10个字符,mismatched input '{'",
    "data": None,
}


def test_without_ready_path_it_is_an_ordinary_request(tmp_path: Path) -> None:
    upstream = Upstream([{"data": ROWS}])
    output = nodes.run_http(_result(ready_path=""), _ctx(tmp_path, upstream))
    assert output.rows == ROWS


def test_a_running_task_suspends_instead_of_sleeping(tmp_path: Path) -> None:

    upstream = Upstream([{"status": True, "data": None}])
    with pytest.raises(nodes.Waiting) as waiting:
        nodes.run_http(_result(), _ctx(tmp_path, upstream))
    assert waiting.value.state["checks"] == 1
    assert "等待上游" in waiting.value.note and "问了 1 次" in waiting.value.note
    assert waiting.value.resume_at > datetime.now(timezone.utc)
    assert upstream.submitted == 0, "取回结果只问结果，从不提交"


def test_resuming_picks_up_where_it_left(tmp_path: Path) -> None:
    upstream = Upstream([{"status": True, "data": None}, {"status": True, "data": ROWS}])
    with pytest.raises(nodes.Waiting) as waiting:
        nodes.run_http(_result(), _ctx(tmp_path, upstream))
    output = nodes.run_http(_result(), _ctx(tmp_path, upstream, resume=waiting.value.state))
    assert output.rows == ROWS
    assert "问了 2 次" in output.note


def test_an_upstream_that_says_status_false_fails_right_away(tmp_path: Path) -> None:

    upstream = Upstream([APM_FAILED])
    with pytest.raises(InvalidRequestError, match="上游任务失败：批量查询维度成员失败"):
        nodes.run_http(_result(), _ctx(tmp_path, upstream))


def test_the_old_poll_node_runs_the_same_logic(tmp_path: Path) -> None:

    upstream = Upstream([APM_FAILED])
    node = FlowNode(
        id="p",
        kind="poll",
        label="取回结果",
        config={"url": "https://apm.example.com/run/task-1/result", "timeout_seconds": 60},
    )
    with pytest.raises(InvalidRequestError, match="上游任务失败：批量查询维度成员失败"):
        nodes.run_poll(node, _ctx(tmp_path, upstream))


def test_a_network_hiccup_is_not_a_failure(tmp_path: Path) -> None:

    upstream = Upstream([503])
    with pytest.raises(nodes.Waiting) as waiting:
        nodes.run_http(_result(), _ctx(tmp_path, upstream))
    assert "503" in waiting.value.state["last"]


def test_it_gives_up_after_the_longest_wait(tmp_path: Path) -> None:

    upstream = Upstream([{"data": None}])
    old = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    state = {"started_at": old, "checks": 99, "last": "还没好"}
    with pytest.raises(InvalidRequestError, match="仍未就绪"):
        nodes.run_http(_result(), _ctx(tmp_path, upstream, resume=state))


def test_waiting_with_post_is_refused_before_running() -> None:

    from modules.flow import checks

    node = _result(method="POST")
    assert any("GET" in problem for problem in checks.problems_of(node))


def test_start_params_resolve_variable_references() -> None:

    pool = VariablePool({"apm_key": "SECRET"}, {"curr_scenario": "Plan"})
    ctx = nodes.NodeContext(
        pool=pool,
        session=None,  # type: ignore[arg-type]
        session_factory=None,  # type: ignore[arg-type]
        data_root=Path("."),
        outbound_policy=OutboundPolicyRules(),
        client=None,  # type: ignore[arg-type]
        inputs=[],
    )
    node = FlowNode(
        id="start",
        kind="start",
        label="开始",
        config={"params": {"scenario": "{{var.curr_scenario}}", "key": "{{secret.apm_key}}"}},
    )
    output = nodes.run_start(node, ctx)
    assert output.value["scenario"] == "Plan"
    assert output.value["key"] == "{{secret.apm_key}}", "凭证不在这里展开：参数值会写进运行记录"
    assert "SECRET" not in output.note


@pytest.fixture
def engine(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.setattr(engine_module.credential_store, "resolve", lambda *_a, **_k: {})
    monkeypatch.setattr(engine_module.credential_store, "outbound_hosts", lambda *_a, **_k: {})
    monkeypatch.setattr(engine_module.variable_store, "resolve", lambda *_a, **_k: {})
    return engine_module.GraphEngine(
        session=Mock(),
        session_factory=Mock(),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(),
        spool=frames.run_dir(tmp_path, "run-engine"),
    )


def _graph() -> FlowSpec:
    spec = FlowSpec.model_validate(
        {
            "nodes": [
                {
                    "id": "start",
                    "kind": "start",
                    "label": "开始",
                    "config": {"params": {"year": "2026"}},
                },
                SUBMIT,
                _result().model_dump(),
                {
                    "id": "t",
                    "kind": "transform",
                    "label": "解析",
                    "config": {
                        "sql": "SELECT Entity AS entity, CAST(data AS DECIMAL(18,2)) AS amount "
                        "FROM input"
                    },
                },
                {"id": "end", "kind": "end", "label": "结束", "config": {}},
            ],
            "edges": [
                {"source": "start", "target": "s"},
                {"source": "s", "target": "r"},
                {"source": "r", "target": "t"},
                {"source": "t", "target": "end"},
            ],
        }
    )
    return flow_graph.normalize(spec)


def _patch_client(monkeypatch: pytest.MonkeyPatch, upstream: Upstream) -> None:
    real_client = httpx.Client
    monkeypatch.setattr(
        engine_module.httpx,
        "Client",
        lambda **kw: real_client(transport=httpx.MockTransport(upstream)),
    )


def test_the_run_suspends_and_resumes_where_it_stopped(engine, monkeypatch) -> None:
    upstream = Upstream([{"status": True, "data": None}, {"status": True, "data": ROWS}])
    _patch_client(monkeypatch, upstream)
    spec = _graph()

    first = engine.run(spec)
    assert first.status == "waiting" and first.resume_at is not None
    status = {step.node_id: step.status for step in first.steps}
    assert status == {"start": "success", "s": "success", "r": "waiting"}, (
        "下游没轮到的节点不该被记成跳过"
    )

    restored = {s.node_id: s for s in first.steps if s.status == "success"}
    states = {nid: w.state for nid, w in engine.suspended.items()}
    second = engine.run(spec, seed=engine.last_pool, restored=restored, resume=states)
    assert second.status == "success", second.error
    assert upstream.submitted == 1, "续接时又向上游提交了一次任务"
    steps = {step.node_id: step for step in second.steps}
    assert steps["s"].note.startswith("沿用上次的结果"), "提交任务的节点续接时不重跑"
    assert steps["t"].row_count == 2


@pytest.fixture
def db(tmp_path: Path):
    import uuid

    from sqlalchemy import create_engine, delete, text
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import NullPool

    from core.settings import get_settings
    from db.models import Workflow, WorkflowNodeRun, WorkflowRun

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT checkpoint FROM workflow_run LIMIT 0"))
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    wid = "wf_wait_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        s.add(Workflow(id=wid, name=wid))
    yield factory, wid
    with factory.begin() as s:
        runs = [r.id for r in s.query(WorkflowRun).filter(WorkflowRun.workflow_id == wid)]
        s.execute(delete(WorkflowNodeRun).where(WorkflowNodeRun.run_id.in_(runs)))
        s.execute(delete(WorkflowRun).where(WorkflowRun.workflow_id == wid))
        s.execute(delete(Workflow).where(Workflow.id == wid))
    engine.dispose()


def _enqueue(factory, wid: str) -> str:
    from modules.flow import repository

    with factory.begin() as s:
        run = repository.enqueue_run(
            s,
            workflow_id=wid,
            version=0,
            trigger_type="manual",
            actor_id="tester",
            request={"kind": "adhoc", "spec": _graph().model_dump(mode="json"), "params": {}},
        )
        return run.id


def _claim(factory, run_id: str, *, due: bool = True):

    from sqlalchemy import text

    from db.models import WorkflowRun
    from modules.flow import repository

    with factory() as s:
        s.execute(
            text(
                "UPDATE workflow_run SET status = 'success' "
                "WHERE status IN ('queued','waiting') AND id <> :k"
            ),
            {"k": run_id},
        )
        if due:
            s.execute(
                text(
                    "UPDATE workflow_run SET next_check_at = now() - interval '1 second' "
                    "WHERE id = :k"
                ),
                {"k": run_id},
            )
        claimed = repository.claim_next_run(s, worker_id="w1")
        if claimed is None:
            s.rollback()
            return None
        s.commit()
        return s.get(WorkflowRun, run_id)


@pytest.mark.integration
def test_runner_suspends_then_resumes_from_the_checkpoint(db, monkeypatch, tmp_path) -> None:
    from db.models import WorkflowRun
    from modules.flow import runner

    factory, wid = db
    upstream = Upstream([{"status": True, "data": None}, {"status": True, "data": ROWS}])
    _patch_client(monkeypatch, upstream)
    run_id = _enqueue(factory, wid)
    first = _claim(factory, run_id, due=False)
    assert first is not None
    assert runner.execute(first, session_factory=factory, data_root=tmp_path).status == "waiting"

    with factory() as s:
        record = s.get(WorkflowRun, run_id)
        assert record.status == "waiting" and record.next_check_at is not None
        assert record.checkpoint["waiting"]["r"]["checks"] == 1
        assert record.checkpoint["nodes"]["s"]["value"] == "task-1", "任务 ID 在断点里"
    assert _claim(factory, run_id, due=False) is None, "没到点不该被领走"

    second = _claim(factory, run_id)
    assert second is not None and second.status == "running"
    result = runner.execute(second, session_factory=factory, data_root=tmp_path)
    assert result.status == "success", result.error
    assert upstream.submitted == 1, "续接时又向上游提交了一次任务"
    with factory() as s:
        record = s.get(WorkflowRun, run_id)
        assert record.status == "success" and record.checkpoint is None


@pytest.mark.integration
def test_a_waiting_run_can_be_cancelled_and_holds_its_lane(db) -> None:
    from sqlalchemy import text

    from db.models import WorkflowRun
    from modules.flow import repository

    factory, wid = db
    waiting = _enqueue(factory, wid)
    queued = _enqueue(factory, wid)
    with factory.begin() as s:
        s.execute(
            text(
                "UPDATE workflow_run SET status = 'waiting', "
                "next_check_at = now() + interval '1 hour' WHERE id = :k"
            ),
            {"k": waiting},
        )
    with factory() as s:
        s.execute(
            text("UPDATE workflow_run SET status = 'success' WHERE status = 'queued' AND id <> :k"),
            {"k": queued},
        )
        assert repository.claim_next_run(s, worker_id="w1") is None, (
            "同一条通道里有一次执行挂着，排队的不能插到它前面"
        )
        s.rollback()
    with factory.begin() as s:
        repository.mark_node(
            s,
            run_id=waiting,
            node_id="r",
            label="取回结果",
            kind="http",
            status="waiting",
            note="等待上游：已等 1 分钟",
        )
    with factory.begin() as s:
        repository.request_cancel(s, waiting)
    with factory() as s:
        record = s.get(WorkflowRun, waiting)
        assert record.status == "cancelled" and "上游已提交的任务不会被撤回" in record.error
        [node] = repository.node_runs_of(s, waiting)
        assert node.status == "cancelled", "节点还记着 waiting 的话，画布上会一直转圈"
