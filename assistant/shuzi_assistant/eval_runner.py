from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import FastAPI
from sqlalchemy import update

from evals.live import run_case_async
from evals.models import Case, Gold
from evals.run import Thresholds, replay
from shuzi_assistant import config_store, evals_store
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import EvalCaseResult, EvalRunOut
from shuzi_assistant.db import Database
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import EvalCaseRow, EvalRunRow
from shuzi_assistant.prompt import prompt_version

log = logging.getLogger(__name__)

MAX_CASES = 50
INTERRUPTED = "服务重启，评测中断"


def gold_members(query: dict[str, Any]) -> tuple[list[str], list[str]]:

    inner = query.get("query") or {}
    view = query.get("view") or ""
    overlay = {f"{view}.{m['name']}" for m in (query.get("overlay") or {}).get("measures") or []}
    measures = [m for m in inner.get("measures") or [] if m not in overlay]
    return measures, list(inner.get("dimensions") or [])


def to_eval_case(row: EvalCaseRow, expected: list[str]) -> Case:

    measures: list[str] = []
    dimensions: list[str] = []
    model_id = view = ""
    if row.expects == "answer" and row.query is not None:
        model_id, view = row.query["model_id"], row.query["view"]
        measures, dimensions = gold_members(row.query)
    return Case(
        id=f"t-{str(row.id)[:8]}",
        question=row.question,
        expects=row.expects,
        gold=Gold(
            model_id=model_id,
            view=view,
            measures=measures,
            dimensions=dimensions,
            answers=expected,
        ),
    )


async def fail_interrupted(db: Database) -> None:

    async with db.session() as s:
        await s.execute(
            update(EvalRunRow)
            .where(EvalRunRow.status == "running")
            .values(status="failed", error=INTERRUPTED, finished_at=datetime.now(timezone.utc))
        )


async def start(app: FastAPI, principal: Principal, memory: bool = True) -> EvalRunOut:

    state = app.state

    async with state.eval_lock, state.db.session() as s:
        if (await evals_store.running_run(s, principal.tenant_id)) is not None:
            raise AssistantError("CONFLICT", "已经有一次评测正在运行，等它结束再跑", 409)
        cases = [c for c in await evals_store.list_cases(s, principal.tenant_id) if c.enabled]
        if not cases:
            raise AssistantError("INVALID_REQUEST", "没有启用的评测题可跑", 400)
        if len(cases) > MAX_CASES:
            raise AssistantError("CONFLICT", f"一次最多跑 {MAX_CASES} 题", 409)
        denied = await state.platform.access_denied(principal.token)
        if denied:
            raise AssistantError("AI_NOT_ENABLED", denied, 403)
        tenant_layer, user_layer = await config_store.layers_for(s, principal)
        row = EvalRunRow(
            id=uuid.uuid4(),
            tenant_id=principal.tenant_id,
            status="running",
            started_by=principal.actor_id,
            prompt_version=prompt_version(
                tenant_layer.version if tenant_layer else 0,
                user_layer.version if user_layer and memory else 0,
            ),
            memory=memory,
            results=[],
        )
        s.add(row)
        await s.flush()
        await s.refresh(row)
        out = evals_store.run_out(row)
        for case in cases:
            s.expunge(case)
        snapshot = cases
    task = asyncio.create_task(_run(app, row.id, principal, snapshot, memory))
    state.eval_tasks.add(task)
    task.add_done_callback(state.eval_tasks.discard)
    return out


async def _save(
    db: Database, run_id: uuid.UUID, results: list[EvalCaseResult], **fields: Any
) -> None:
    scored = [r for r in results if r.outcome != "not_scored"]
    async with db.session() as s:
        await s.execute(
            update(EvalRunRow)
            .where(EvalRunRow.id == run_id)
            .values(
                results=[r.model_dump(mode="json") for r in results],
                total=len(scored),
                passed=sum(r.outcome == "passed" for r in scored),
                not_scored=len(results) - len(scored),
                **fields,
            )
        )


def _failures(case: Case, transcript: Any) -> list[str]:
    scores = replay([case], {case.id: transcript}, Thresholds()).per_case[case.id]
    return [f"{name}: {score.reason}" for name, score in scores.items() if not score.ok]


async def _run(
    app: FastAPI,
    run_id: uuid.UUID,
    principal: Principal,
    rows: list[EvalCaseRow],
    memory: bool = True,
) -> None:
    db: Database = app.state.db
    results: list[EvalCaseResult] = []
    headers = (
        {"X-Shuzi-Environment": principal.environment_id} if principal.environment_id else None
    )
    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://assistant", timeout=300
        ) as client:
            for index, row in enumerate(rows, start=1):
                expected = row.phrases
                if row.expects == "answer":
                    assert row.query is not None
                    try:
                        expected = evals_store.expected_values(
                            await app.state.platform.run_query(principal, row.query), row.query
                        )
                    except (AssistantError, ValueError) as exc:
                        message = exc.message if isinstance(exc, AssistantError) else str(exc)

                        gone = isinstance(exc, AssistantError) and exc.status == 404
                        model = str((row.query or {}).get("model_id") or "")
                        results.append(
                            EvalCaseResult(
                                case_id=str(row.id),
                                outcome="not_scored",
                                failures=[
                                    f"题目引用的模型 {model} 已下线、已删除或你看不到：{message}"
                                    if gone
                                    else f"无法重算期望值：{message}"
                                ],
                                expected=[],
                                stale="model_unavailable" if gone else None,
                            )
                        )
                        await _save(db, run_id, results)
                        continue
                    await _refresh_preview(db, principal, row.id, expected)
                case = to_eval_case(row, expected)
                try:
                    transcript, whole_failed = await run_case_async(
                        client, case, principal.token, headers=headers, memory=memory
                    )
                    reason = ""
                except httpx.HTTPStatusError as exc:
                    transcript, whole_failed = None, True
                    reason = f"（HTTP {exc.response.status_code}）"
                if whole_failed or transcript is None:
                    await _save(
                        db,
                        run_id,
                        results,
                        status="failed",
                        finished_at=datetime.now(timezone.utc),
                        error=(
                            f"第 {index} 题大模型调用失败{reason}"
                            "（可能是额度用尽、租户未开通或服务商出错），"
                            f"已评 {len(results)} 题"
                        ),
                    )
                    return
                failures = _failures(case, transcript)
                results.append(
                    EvalCaseResult(
                        case_id=str(row.id),
                        outcome="failed" if failures else "passed",
                        failures=failures,
                        expected=expected if row.expects == "answer" else [],
                    )
                )
                await _save(db, run_id, results)
        await _save(db, run_id, results, status="done", finished_at=datetime.now(timezone.utc))
    except Exception as exc:
        log.exception("评测运行 %s 出错", run_id)
        await _save(
            db,
            run_id,
            results,
            status="failed",
            finished_at=datetime.now(timezone.utc),
            error=f"评测运行出错：{str(exc)[:300]}",
        )


async def _refresh_preview(
    db: Database, principal: Principal, case_id: uuid.UUID, expected: list[str]
) -> None:

    async with db.session() as s:
        await s.execute(
            update(EvalCaseRow)
            .where(EvalCaseRow.id == case_id, EvalCaseRow.tenant_id == principal.tenant_id)
            .values(
                expected_preview=expected,
                expected_at=datetime.now(timezone.utc),
                expected_by=principal.actor_id,
            )
        )
