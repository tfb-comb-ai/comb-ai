from __future__ import annotations

import json
import threading
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy.orm import Session, sessionmaker

from contracts.errors import (
    AppError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    RunCancelledError,
)
from contracts.flow import FlowNode, FlowRunResult, FlowSpec, NodeRetry, RunInputs, StepResult
from contracts.outbound_policy import OutboundPolicyRules
from core.crypto import secret_fingerprint
from core.error_text import error_reason
from core.logging import get_logger
from modules.data_platform import credentials as credential_store
from modules.data_platform import repository
from modules.data_platform import variables as variable_store
from modules.flow import checks, registry
from modules.flow import graph as graph_module
from modules.flow.nodes import DEFAULT_MAX_ROWS, NodeContext, NodeOutput, RunMeta, Waiting
from modules.flow.variables import VariablePool

logger = get_logger(__name__)

DEFAULT_WORKERS = 4


REUSED = "沿用上次的结果"


_RETRYABLE = frozenset({ErrorCode.UPSTREAM_ERROR, ErrorCode.RATE_LIMITED})


def _redactor(pool: VariablePool) -> Callable[[StepResult], StepResult]:

    values = pool.secret_values
    if not values:
        return lambda step: step

    def clean(step: StepResult) -> StepResult:
        step.note = credential_store.mask(step.note, values)
        if step.error:
            step.error = credential_store.mask(step.error, values)
        if step.sample:
            text = json.dumps(step.sample, ensure_ascii=False, default=str)
            step.sample = json.loads(credential_store.mask(text, values))
        return step

    return clean


class GraphEngine:
    def __init__(
        self,
        *,
        session: Session,
        session_factory: sessionmaker[Session],
        data_root: Path,
        outbound_policy: OutboundPolicyRules,
        max_workers: int = DEFAULT_WORKERS,
        max_rows: int = DEFAULT_MAX_ROWS,
        space_id: str | None = None,
        spool: Path | None = None,
    ) -> None:
        from core.settings import get_settings

        settings = get_settings()
        self.session = session
        self.session_factory = session_factory
        self.data_root = Path(data_root)
        self.outbound_policy = outbound_policy
        self.max_workers = max_workers
        self.max_rows = max_rows
        self.space_id = space_id
        self.spool = spool
        self.spool_min_free_mb = settings.flow_spool_min_free_mb
        self.response_max_bytes = settings.flow_response_max_bytes

        self.last_pool = VariablePool()

        self.suspended: dict[str, Waiting] = {}

    def _declared_secrets(self, spec: FlowSpec) -> set[str]:

        declared = credential_store.referenced(spec.model_dump_json())
        for connection_id in _connection_ids(spec):
            record = repository.find_connection(self.session, connection_id)

            if record is None:
                continue
            authorize = self.session.info.get("authorize_connection_use")
            if callable(authorize):
                authorize(self.session, record)

            if record.space_id and record.space_id != self.space_id:
                raise ForbiddenError(
                    f"数据源「{record.name}」属于另一个空间，当前流程不能使用它。"
                    "请在本空间新建一个同样的数据源。"
                )
            declared |= credential_store.referenced(
                repository.connection_spec(record).model_dump_json()
            )
        return declared

    def run(
        self,
        spec: FlowSpec,
        *,
        params: dict[str, str] | None = None,
        on_event: Callable[[dict[str, Any]], None] | None = None,
        seed: VariablePool | None = None,
        should_stop: Callable[[], str] | None = None,
        run: RunMeta | None = None,
        restored: dict[str, StepResult] | None = None,
        resume: dict[str, dict[str, Any]] | None = None,
    ) -> FlowRunResult:

        halt = should_stop or (lambda: "")

        graph = graph_module.build(spec)
        checks.require_ready(graph)
        emit = on_event or (lambda _event: None)

        declared = self._declared_secrets(spec)
        secrets = credential_store.resolve(self.session, declared, space_id=self.space_id)
        secret_hosts = credential_store.outbound_hosts(
            self.session, declared, space_id=self.space_id
        )

        values = variable_store.resolve(self.session, spec.variables, space_id=self.space_id)

        missing = variable_store.referenced(spec.model_dump_json()) - set(values)
        if missing:
            raise InvalidRequestError(
                f"引用了没开启的变量：{'、'.join(sorted(missing))}。"
                "在编辑器左侧的「变量」里开启它们。",
                code=ErrorCode.INVALID_CONFIG,
            )
        pool = (
            seed.with_values(secrets, values, secret_hosts)
            if seed is not None
            else VariablePool(secrets, values, secret_hosts)
        )
        pool.max_rows = self.max_rows
        self.last_pool = pool
        self.suspended = {}
        done_before = dict(restored or {})
        states = dict(resume or {})

        redact = _redactor(pool)
        steps: dict[str, StepResult] = {}

        pool_lock = threading.Lock()

        remaining = dict(graph.indegree)

        votes: dict[str, list[bool]] = {nid: [] for nid in graph.nodes}
        ready: list[str] = list(graph.roots)

        announced: set[str] = set()
        failed: str | None = None
        cancelled: str | None = None
        version_id: str | None = None
        rows_written = 0

        def settle(node_id: str, *, taken_branch: str | None, succeeded: bool) -> None:

            for target, handle in graph.downstream[node_id]:
                edge_taken = succeeded and (handle is None or handle == taken_branch)
                votes[target].append(edge_taken)
                remaining[target] -= 1
                if remaining[target] > 0:
                    continue
                if any(votes[target]):
                    ready.append(target)
                else:
                    node = graph.nodes[target]
                    steps[target] = StepResult(
                        node_id=target,
                        label=node.label,
                        kind=node.kind,
                        status="skipped",
                        note="所在分支未被选中",
                    )
                    settle(target, taken_branch=None, succeeded=False)

        with (
            httpx.Client(timeout=60.0, follow_redirects=False) as client,
            ThreadPoolExecutor(max_workers=self.max_workers) as workers,
        ):
            in_flight: dict[Future[tuple[str, NodeOutput, int]], str] = {}

            def announce_skips() -> None:

                for nid, step in steps.items():
                    if step.status == "skipped" and nid not in announced:
                        announced.add(nid)
                        emit({"type": "node_finished", "step": step.model_dump(mode="json")})

            while ready or in_flight:
                if not cancelled and (cancelled := halt() or None):
                    ready.clear()

                if self.suspended:
                    ready.clear()
                while ready:
                    authorize_run = self.session.info.get("authorize_flow_run")
                    if callable(authorize_run):
                        authorize_run(self.session)
                        self._declared_secrets(spec)
                        credential_store.authorize(self.session, declared, self.space_id)
                    nid = ready.pop(0)
                    if nid in done_before:
                        before = done_before[nid]
                        note = before.note
                        if not note.startswith(REUSED):
                            note = f"{REUSED}：{note}".rstrip("：")
                        steps[nid] = before.model_copy(update={"note": note})
                        emit({"type": "node_finished", "step": steps[nid].model_dump(mode="json")})
                        taken = None
                        if graph.nodes[nid].kind == "condition":
                            taken = "true" if pool.snapshot().get(nid, {}).get("value") else "false"
                        settle(nid, taken_branch=taken, succeeded=True)
                        announce_skips()
                        continue
                    emit(
                        {
                            "type": "node_started",
                            "node_id": nid,
                            "label": graph.nodes[nid].label,
                        }
                    )
                    in_flight[
                        workers.submit(
                            self._execute,
                            nid,
                            graph,
                            pool,
                            pool_lock,
                            client,
                            params or {},
                            halt,
                            run or RunMeta(),
                            list(steps.values()),
                            states.get(nid),
                        )
                    ] = nid

                if (cancelled or self.suspended) and not in_flight:
                    break

                done = next((f for f in list(in_flight) if f.done()), None)
                if done is None:
                    time.sleep(0.02)
                    continue

                node_id = in_flight.pop(done)
                node = graph.nodes[node_id]
                try:
                    _, output, elapsed = done.result()
                except Waiting as exc:
                    self.suspended[node_id] = exc
                    steps[node_id] = redact(
                        StepResult(
                            node_id=node_id,
                            label=node.label,
                            kind=node.kind,
                            status="waiting",
                            note=exc.note,
                        )
                    )
                    ready.clear()
                    emit({"type": "node_finished", "step": steps[node_id].model_dump(mode="json")})
                    continue
                except RunCancelledError as exc:
                    cancelled = cancelled or exc.message
                    steps[node_id] = redact(
                        StepResult(
                            node_id=node_id,
                            label=node.label,
                            kind=node.kind,
                            status="cancelled",
                            note=exc.message,
                        )
                    )
                    ready.clear()
                    emit({"type": "node_finished", "step": steps[node_id].model_dump(mode="json")})
                    continue
                except AppError as exc:
                    steps[node_id] = redact(
                        StepResult(
                            node_id=node_id,
                            label=node.label,
                            kind=node.kind,
                            status="failed",
                            error=exc.message,
                        )
                    )
                    failed = f"「{node.label}」{steps[node_id].error}"
                    emit({"type": "node_finished", "step": steps[node_id].model_dump(mode="json")})
                    break
                except Exception as exc:  # noqa: BLE001
                    message = f"{type(exc).__name__}: {error_reason(exc, 600)}"
                    steps[node_id] = redact(
                        StepResult(
                            node_id=node_id,
                            label=node.label,
                            kind=node.kind,
                            status="failed",
                            error=message,
                        )
                    )
                    failed = f"「{node.label}」{steps[node_id].error}"
                    logger.warning("flow_node_crashed", node=node.label, error=message)
                    emit({"type": "node_finished", "step": steps[node_id].model_dump(mode="json")})
                    break

                steps[node_id] = redact(
                    StepResult(
                        node_id=node_id,
                        label=node.label,
                        kind=node.kind,
                        status="success",
                        row_count=output.count,
                        duration_ms=elapsed,
                        note=output.note,
                        sample=output.sample(3),
                    )
                )
                if node.kind == "land" and isinstance(output.value, dict):
                    version_id = output.value.get("version_id")
                    rows_written = output.value.get("rows_written", 0)

                branch = None
                if node.kind == "condition":
                    branch = "true" if output.value else "false"
                emit({"type": "node_finished", "step": steps[node_id].model_dump(mode="json")})
                settle(node_id, taken_branch=branch, succeeded=True)
                announce_skips()

        suspended = bool(self.suspended) and not failed and not cancelled
        ordered = [n.id for n in spec.nodes]
        for nid in ordered:
            if suspended and nid not in steps:
                continue
            if nid not in steps:
                steps[nid] = StepResult(
                    node_id=nid,
                    label=graph.nodes[nid].label,
                    kind=graph.nodes[nid].kind,
                    status="skipped",
                )

        result = FlowRunResult(
            status="failed"
            if failed
            else "cancelled"
            if cancelled
            else "waiting"
            if suspended
            else "success",
            steps=[steps[nid] for nid in ordered if nid in steps],
            resume_at=min(w.resume_at for w in self.suspended.values()) if suspended else None,
            version_id=version_id,
            rows_written=rows_written,
            error=failed or cancelled,
            inputs=RunInputs(
                variables=dict(values),
                secrets={name: secret_fingerprint(value) for name, value in secrets.items()},
            ),
        )
        logger.info("flow_run", status=result.status, nodes=len(ordered), rows_written=rows_written)
        return result

    def run_one(
        self,
        spec: FlowSpec,
        node_id: str,
        *,
        pool: VariablePool,
        params: dict[str, str] | None = None,
        run: RunMeta | None = None,
        should_stop: Callable[[], str] | None = None,
        resume: dict[str, Any] | None = None,
    ) -> StepResult:

        graph = graph_module.build(spec)
        if node_id not in graph.nodes:
            raise InvalidRequestError(f"节点 {node_id} 不在图里", code=ErrorCode.INVALID_CONFIG)

        checks.require_ready(graph, only=node_id)
        node = graph.nodes[node_id]

        declared = self._declared_secrets(spec)
        pool = pool.with_values(
            credential_store.resolve(self.session, declared, space_id=self.space_id),
            variable_store.resolve(self.session, spec.variables, space_id=self.space_id),
            credential_store.outbound_hosts(self.session, declared, space_id=self.space_id),
        )
        pool.max_rows = self.max_rows
        self.last_pool = pool
        self.suspended = {}
        redact = _redactor(pool)
        halt = should_stop or (lambda: "")
        started = time.perf_counter()
        with httpx.Client(timeout=60.0, follow_redirects=False) as client:
            ctx = NodeContext(
                pool=pool,
                session=self.session,
                session_factory=self.session_factory,
                data_root=self.data_root,
                outbound_policy=self.outbound_policy,
                client=client,
                max_rows=self.max_rows,
                inputs=graph_module.input_nodes(graph, node_id),
                params=params or {},
                run=run or RunMeta(),
                should_stop=halt,
                request_timeout=node.request_timeout_seconds,
                spool=self.spool,
                spool_min_free_mb=self.spool_min_free_mb,
                response_max_bytes=self.response_max_bytes,
                resume=resume,
            )
            try:
                output = self._attempt(node, ctx)
            except Waiting as exc:
                self.suspended[node_id] = exc
                return redact(
                    StepResult(
                        node_id=node_id,
                        label=node.label,
                        kind=node.kind,
                        status="waiting",
                        duration_ms=int((time.perf_counter() - started) * 1000),
                        note=exc.note,
                    )
                )
            except RunCancelledError as exc:
                return redact(
                    StepResult(
                        node_id=node_id,
                        label=node.label,
                        kind=node.kind,
                        status="cancelled",
                        duration_ms=int((time.perf_counter() - started) * 1000),
                        note=exc.message,
                    )
                )
            except AppError as exc:
                return redact(
                    StepResult(
                        node_id=node_id,
                        label=node.label,
                        kind=node.kind,
                        status="failed",
                        duration_ms=int((time.perf_counter() - started) * 1000),
                        error=exc.message,
                    )
                )
            except Exception as exc:  # noqa: BLE001
                message = f"{type(exc).__name__}: {error_reason(exc, 600)}"
                return redact(
                    StepResult(
                        node_id=node_id,
                        label=node.label,
                        kind=node.kind,
                        status="failed",
                        duration_ms=int((time.perf_counter() - started) * 1000),
                        error=message,
                    )
                )

        pool.publish(
            node_id,
            label=node.label,
            value=output.value,
            rows=output.rows,
            shape=output.shape,
            frame=output.frame,
        )
        self.last_pool = pool
        return redact(
            StepResult(
                node_id=node_id,
                label=node.label,
                kind=node.kind,
                status="success",
                row_count=output.count,
                duration_ms=int((time.perf_counter() - started) * 1000),
                note=output.note,
                sample=output.sample(3),
            )
        )

    @staticmethod
    def _attempt(node: FlowNode, ctx: NodeContext) -> NodeOutput:

        policy = node.retry or NodeRetry()
        if policy.attempts and not checks.safe_to_repeat(node):
            logger.warning("flow_retry_skipped_unsafe", node=node.label, kind=node.kind)
            policy = NodeRetry()
        last: Exception | None = None
        for attempt in range(policy.attempts + 1):
            try:
                return registry.spec_of(node).runner(node, ctx)
            except AppError as exc:
                if exc.code not in _RETRYABLE or attempt == policy.attempts:
                    raise
                last = exc
            except (httpx.HTTPError, OSError) as exc:
                if attempt == policy.attempts:
                    raise
                last = exc
            logger.info(
                "flow_node_retry",
                node=node.label,
                attempt=attempt + 1,
                of=policy.attempts,
                error=str(last)[:200],
            )
            time.sleep(policy.interval_seconds)
        raise AssertionError("unreachable")  # pragma: no cover

    def _execute(
        self,
        node_id: str,
        graph: graph_module.Graph,
        pool: VariablePool,
        pool_lock: threading.Lock,
        client: httpx.Client,
        params: dict[str, str],
        should_stop: Callable[[], str],
        run: RunMeta,
        finished: list[StepResult],
        resume: dict[str, Any] | None = None,
    ) -> tuple[str, NodeOutput, int]:
        node = graph.nodes[node_id]
        ctx = NodeContext(
            pool=pool,
            session=self.session,
            session_factory=self.session_factory,
            data_root=self.data_root,
            outbound_policy=self.outbound_policy,
            client=client,
            max_rows=self.max_rows,
            inputs=graph_module.input_nodes(graph, node_id),
            params=params,
            should_stop=should_stop,
            request_timeout=node.request_timeout_seconds,
            run=run,
            steps=finished,
            spool=self.spool,
            spool_min_free_mb=self.spool_min_free_mb,
            response_max_bytes=self.response_max_bytes,
            resume=resume,
        )
        started = time.perf_counter()
        output = self._attempt(node, ctx)
        elapsed = int((time.perf_counter() - started) * 1000)

        with pool_lock:
            pool.publish(
                node_id,
                label=node.label,
                value=output.value,
                rows=output.rows,
                shape=output.shape,
                frame=output.frame,
            )
        return node_id, output, elapsed


__all__ = ["GraphEngine"]


def _connection_ids(spec: FlowSpec) -> set[str]:

    found: set[str] = set()

    def walk(value: object) -> None:
        if isinstance(value, dict):
            for key, item in value.items():
                if key == "connection_id" and isinstance(item, str) and item:
                    found.add(item)
                else:
                    walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)

    walk(spec.model_dump(mode="json"))
    return found
