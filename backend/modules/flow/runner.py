from __future__ import annotations

import json
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session, sessionmaker

from contracts.errors import ErrorCode, InvalidRequestError
from contracts.flow import FlowRunResult, FlowSpec, ShapeEntry, StepResult
from core.logging import get_logger
from db.models import Workflow, WorkflowRun
from modules.data_platform import outbound_policy
from modules.flow import alerts, frames, repository
from modules.flow import debug as debug_cache
from modules.flow import graph as graph_module
from modules.flow.engine import GraphEngine
from modules.flow.frames import Frame
from modules.flow.nodes import DEFAULT_MAX_ROWS, RunMeta
from modules.flow.variables import FRAME, LABEL, ROWS, VALUE, LazyRows, VariablePool

logger = get_logger(__name__)


def execute(
    run: WorkflowRun,
    *,
    session_factory: sessionmaker[Session],
    data_root: Path,
    max_rows: int = DEFAULT_MAX_ROWS,
    bind_execution: Callable[[Session, WorkflowRun], None] | None = None,
) -> FlowRunResult:

    request: dict[str, Any] = dict(run.request or {})
    kind = request.get("kind", "workflow")
    params: dict[str, str] = request.get("params") or {}
    run_id = run.id

    tenant = run.tenant_id or "default"

    with session_factory() as session:
        session.info["tenant_id"] = tenant
        if bind_execution is not None:
            bind_execution(session, run)
        spec = _load_spec(session, run, request)
        policy = outbound_policy.rules(session)
        engine = GraphEngine(
            session=session,
            session_factory=session_factory,
            data_root=data_root,
            outbound_policy=policy,
            max_rows=max_rows,
            space_id=_space_of(session, run.workflow_id, request),
            spool=frames.run_dir(data_root, run_id),
        )

        cached_nodes: set[str] = set()

        def cache_one(node_id: str) -> None:
            _cache_one(
                session_factory,
                run.workflow_id,
                run.actor_id,
                engine.last_pool,
                node_id,
                run_id=run_id,
                data_root=data_root,
            )
            cached_nodes.add(node_id)

        develop = kind == "debug" or run.version == 0

        restored = _restore(run.checkpoint, data_root) if run.checkpoint else None

        if kind == "debug":
            with Heartbeat(session_factory, run_id) as beat:
                result = _debug_one(
                    session, engine, spec, run, request, params, beat.should_stop, restored
                )
        else:
            with Heartbeat(session_factory, run_id) as beat:
                result = engine.run(
                    spec,
                    params=params,
                    seed=restored.pool if restored else None,
                    restored=restored.steps if restored else None,
                    resume=restored.states if restored else None,
                    run=_run_meta(session, run),
                    on_event=_progress(
                        session_factory, run_id, cache=cache_one if develop else None
                    ),
                    should_stop=beat.should_stop,
                )

            if develop:
                _cache_outputs(
                    session,
                    run.workflow_id,
                    run.actor_id,
                    engine.last_pool,
                    run_id=run_id,
                    skip=cached_nodes,
                    data_root=data_root,
                )

        if result.status == "waiting":
            repository.suspend_run(
                session,
                run_id=run_id,
                result=result,
                checkpoint=_checkpoint(engine, spec, result, data_root, run_id),
            )
            session.commit()
            logger.info("flow_run_waiting", run=run_id, resume_at=str(result.resume_at))
            return result

        repository.finish_run(session, run_id=run_id, result=result)
        session.commit()

        if result.status == "failed":
            alerts.notify_failure(session, run, result)
            session.commit()

    logger.info("flow_run_finished", run=run_id, status=result.status, kind=kind)
    return result


def _cache_outputs(
    session: Session,
    workflow_id: str,
    actor_id: str,
    pool: Any,
    *,
    run_id: str,
    skip: set[str] | None = None,
    data_root: Path | None = None,
) -> None:

    try:
        with session.begin_nested():
            debug_cache.save(session, workflow_id, actor_id, pool, skip=skip, data_root=data_root)
    except Exception:
        logger.exception("flow_debug_cache_failed", run=run_id, workflow_id=workflow_id)


def _space_of(session: Session, workflow_id: str, request: dict[str, Any]) -> str | None:

    workflow = session.get(Workflow, workflow_id) if workflow_id else None
    if workflow is not None:
        return workflow.space_id
    return request.get("space_id") if request.get("change_id") else None


def _load_spec(session: Session, run: WorkflowRun, request: dict[str, Any]) -> FlowSpec:

    if request.get("spec") is not None:
        spec = graph_module.normalize(FlowSpec.model_validate(request["spec"]))
    else:
        spec = repository.spec_of(session, run.workflow_id, run.version)
    if run.until_node:
        spec = graph_module.truncate_to(spec, run.until_node)
    return spec


def _debug_one(
    session: Session,
    engine: GraphEngine,
    spec: FlowSpec,
    run: WorkflowRun,
    request: dict[str, Any],
    params: dict[str, str],
    should_stop: Any = None,
    restored: Restored | None = None,
) -> FlowRunResult:

    node_id = str(request.get("node_id") or "")
    graph = graph_module.build(spec)
    node = graph.nodes[node_id]

    if restored is not None:
        pool = restored.pool
    else:
        pool, unavailable = debug_cache.load(
            session, run.workflow_id, run.actor_id, data_root=engine.data_root
        )
        debug_cache.require_inputs(
            pool,
            unavailable,
            node_label=node.label,
            inputs=graph_module.input_nodes(graph, node_id),
            labels={nid: n.label for nid, n in graph.nodes.items()},
        )
    step = engine.run_one(
        spec,
        node_id,
        pool=pool,
        params=params,
        run=_run_meta(session, run),
        should_stop=should_stop,
        resume=restored.states.get(node_id) if restored else None,
    )
    if step.status == "waiting":
        return FlowRunResult(
            status="waiting", steps=[step], resume_at=engine.suspended[node_id].resume_at
        )
    debug_cache.save(session, run.workflow_id, run.actor_id, pool, data_root=engine.data_root)
    return FlowRunResult(
        status="success"
        if step.status == "success"
        else "cancelled"
        if step.status == "cancelled"
        else "failed",
        steps=[step],
        error=step.error,
    )


class Heartbeat:
    def __init__(self, session_factory: sessionmaker[Session], run_id: str) -> None:
        self._session_factory = session_factory
        self._run_id = run_id
        self._stop = threading.Event()
        self._reason = ""
        self._thread = threading.Thread(target=self._loop, daemon=True, name=f"beat-{run_id[:8]}")

    def __enter__(self) -> Heartbeat:
        self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        self._thread.join(timeout=2)

    def should_stop(self) -> str:

        return self._reason

    def _loop(self) -> None:
        while not self._stop.wait(repository.HEARTBEAT_SECONDS):
            try:
                with self._session_factory() as session:
                    stop, reason = repository.beat(session, self._run_id)
                    session.commit()
            except Exception:  # noqa: BLE001
                logger.warning("flow_heartbeat_failed", run=self._run_id)
                continue
            if stop:
                self._reason = reason
                return


@dataclass
class Restored:
    pool: VariablePool

    steps: dict[str, StepResult]

    states: dict[str, dict[str, Any]]


_CHECKPOINT_ROWS_BYTES = 8 * 1024 * 1024


def _checkpoint(
    engine: GraphEngine, spec: FlowSpec, result: FlowRunResult, data_root: Path, run_id: str
) -> dict[str, Any]:

    pool = engine.last_pool
    steps = {step.node_id: step for step in result.steps}
    kinds = {node.id: node.kind for node in spec.nodes}
    nodes: dict[str, Any] = {}
    for node_id, bucket in pool.snapshot().items():
        if node_id in engine.suspended or node_id not in kinds:
            continue
        step = steps.get(node_id)
        if step is not None and step.status != "success":
            continue
        frame: Frame | None = bucket.get(FRAME)
        rows = bucket.get(ROWS)
        stored_rows = None
        if frame is None and rows:
            stored_rows = [frames.jsonable_row(row) for row in rows]
            if (
                len(json.dumps(stored_rows, ensure_ascii=False, default=str))
                > _CHECKPOINT_ROWS_BYTES
            ):
                writer = frames.FrameWriter(
                    frames.run_dir(data_root, run_id) / "_checkpoint" / node_id,
                    source=str(bucket.get(LABEL) or node_id),
                )
                writer.add_rows(stored_rows)
                frame, stored_rows = writer.finish(), None
        raw = bucket.get(VALUE)
        value_is_rows = raw is None or raw is rows or isinstance(raw, LazyRows)
        nodes[node_id] = {
            "label": bucket.get(LABEL) or node_id,
            "value": None if value_is_rows else debug_cache.jsonable(raw),
            "value_is_rows": value_is_rows,
            "rows": stored_rows,
            "frame": frame.dump(data_root) if frame else None,
            "shape": pool.shape_of(node_id) or None,
            "step": step.model_dump(mode="json") if step else None,
        }
    return {
        "nodes": nodes,
        "waiting": {node_id: wait.state for node_id, wait in engine.suspended.items()},
    }


def _restore(checkpoint: dict[str, Any], data_root: Path) -> Restored:
    pool = VariablePool()
    steps: dict[str, StepResult] = {}
    for node_id, entry in (checkpoint.get("nodes") or {}).items():
        label = entry.get("label") or node_id
        shape = [ShapeEntry.model_validate(item) for item in entry.get("shape") or []]
        if entry.get("frame"):
            frame = Frame.load(entry["frame"], data_root)
            if frame is None:
                raise InvalidRequestError(
                    f"断点里「{label}」的数据文件已经不在了（临时区被清理），这次执行接不上——"
                    "重新跑一次整条。",
                    code=ErrorCode.INVALID_CONFIG,
                )
            value = None if entry.get("value_is_rows") else entry.get("value")
            pool.publish(node_id, label=label, value=value, frame=frame, shape=shape)
        else:
            rows = entry.get("rows") or []
            value = rows if entry.get("value_is_rows") else entry.get("value")
            pool.publish(node_id, label=label, value=value, rows=rows, shape=shape)
        if entry.get("step"):
            steps[node_id] = StepResult.model_validate(entry["step"])
    return Restored(pool=pool, steps=steps, states=dict(checkpoint.get("waiting") or {}))


def _run_meta(session: Session, run: WorkflowRun) -> RunMeta:

    from core.settings import get_settings
    from db.models import Workflow

    workflow = session.get(Workflow, run.workflow_id)
    base = get_settings().console_base_url.rstrip("/")
    return RunMeta(
        run_id=run.id,
        workflow_id=run.workflow_id,
        name=workflow.name if workflow else run.workflow_id,
        started_at=run.started_at.strftime("%Y-%m-%d %H:%M:%S") if run.started_at else "",
        url=f"{base}/workflows/runs?run={run.id}" if base else "",
        trial=bool((run.request or {}).get("change_id")),
        space_id=_space_of(session, run.workflow_id, dict(run.request or {})),
        environment_id=getattr(workflow, "environment_id", None),
        tenant_id=run.tenant_id or "default",
    )


def _cache_one(
    session_factory: sessionmaker[Session],
    workflow_id: str,
    actor_id: str,
    pool: Any,
    node_id: str,
    *,
    run_id: str,
    data_root: Path | None = None,
) -> None:

    try:
        with session_factory() as session:
            debug_cache.save_one(session, workflow_id, actor_id, pool, node_id, data_root=data_root)
            session.commit()
    except Exception:
        logger.exception("flow_debug_cache_failed", run=run_id, node=node_id)


def _progress(
    session_factory: sessionmaker[Session],
    run_id: str,
    *,
    cache: Any = None,
) -> Any:

    def handle(event: dict[str, Any]) -> None:
        with session_factory() as session:
            if event["type"] == "node_started":
                repository.mark_node(
                    session,
                    run_id=run_id,
                    node_id=event["node_id"],
                    label=event.get("label") or "",
                    kind="",
                    status="running",
                )
            elif event["type"] == "node_finished":
                step = StepResult.model_validate(event["step"])

                if cache is not None and step.status == "success":
                    cache(step.node_id)
                repository.mark_node(
                    session,
                    run_id=run_id,
                    node_id=step.node_id,
                    label=step.label,
                    kind=step.kind,
                    status=step.status,
                    row_count=step.row_count,
                    duration_ms=step.duration_ms,
                    note=step.note,
                    error=step.error,
                    sample=list(step.sample or []),
                )
                session.commit()
                return
            else:
                return
            session.commit()

    return handle


__all__ = ["execute"]
