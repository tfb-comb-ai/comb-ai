from __future__ import annotations

import asyncio
import logging
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import (
    craft_catalog,
    office_errors,
    office_fidelity,
    office_sources,
    office_store,
    store,
)
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    OFFICE_MAX_LOST,
    OFFICE_MAX_WARNINGS,
    OFFICE_WARNING_LEN,
    OfficeBridgeClaim,
    OfficeBridgeCommand,
    OfficeBridgePoll,
    OfficeBridgePollOut,
    OfficeBridgeResult,
    OfficeDryRunOut,
    OfficeExecOut,
    OfficeExecRequest,
    OfficeFidelityItem,
    OfficeLost,
    OfficeReport,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.memory_store import UnclearProposalError
from shuzi_assistant.models import OfficeExecutionRow
from shuzi_assistant.office_bridge import OfficeBridge
from shuzi_assistant.office_craft import (
    CraftExecutor,
    CraftRun,
    ExecFailedError,
    ExecUnavailableError,
)
from shuzi_assistant.office_doc import OfficeReadError
from shuzi_assistant.office_fidelity import FidelityReport
from shuzi_assistant.routes.office import (
    _missing,
    _no_session,
    _office_proposal,
    ai_edit_id,
    store_assistant_version,
)

router = APIRouter(prefix="/api/v1/assistant/sessions/{session_id}/office", tags=["assistant"])
log = logging.getLogger(__name__)
FINAL = "applied"


def craft_of(request: Request) -> CraftExecutor:

    state = request.app.state
    if getattr(state, "craft_executor", None) is None:
        state.craft_executor = CraftExecutor(state.settings)
    return state.craft_executor  # type: ignore[no-any-return]


LEGACY = "这是旧格式的提议（标准 Office 换成 Craft 之前写的），已经不能执行了，请让助手重新提议"


def is_legacy(proposal: dict[str, Any]) -> bool:

    return proposal["format"] != "md" and not craft_catalog.is_commands(proposal["changes"])


def bridge_of(request: Request) -> OfficeBridge:
    state = request.app.state
    if getattr(state, "office_bridge", None) is None:
        state.office_bridge = OfficeBridge()
    return state.office_bridge  # type: ignore[no-any-return]


def _tasks(request: Request) -> dict[tuple[uuid.UUID, str], asyncio.Task[OfficeExecOut]]:
    state = request.app.state
    if getattr(state, "office_exec_tasks", None) is None:
        state.office_exec_tasks = {}
    return state.office_exec_tasks  # type: ignore[no-any-return]


async def _own_office(
    request: Request, principal: Principal, session_id: uuid.UUID, artifact_id: uuid.UUID
) -> None:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise _no_session()
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None or row.kind != "office":
            raise _missing()


def _out(row: OfficeExecutionRow) -> OfficeExecOut:
    return OfficeExecOut.model_validate({"status": row.status, **(row.result or {})})


async def _record(
    request: Request,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    edit_id: str,
    body: OfficeExecRequest,
    status: str,
    result: dict[str, Any] | None = None,
) -> None:
    async with request.app.state.db.session() as s:
        row = await s.scalar(
            select(OfficeExecutionRow).where(
                OfficeExecutionRow.artifact_id == artifact_id,
                OfficeExecutionRow.edit_id == edit_id,
                OfficeExecutionRow.tenant_id == principal.tenant_id,
                OfficeExecutionRow.owner_id == principal.actor_id,
                OfficeExecutionRow.session_id == session_id,
            )
        )
        if row is None:
            s.add(
                OfficeExecutionRow(
                    artifact_id=artifact_id,
                    edit_id=edit_id,
                    tenant_id=principal.tenant_id,
                    owner_id=principal.actor_id,
                    session_id=session_id,
                    message_id=body.message_id,
                    call_id=body.call_id,
                    status=status,
                    result=result or {},
                )
            )
        else:
            row.status = status
            row.result = result or {}
        await s.flush()


def _proposal_for_executor(part: dict[str, Any]) -> dict[str, Any]:

    output = part["output"]
    raw_args = part.get("input")
    args: dict[str, Any] = raw_args if isinstance(raw_args, dict) else {}
    sources = output.get("sources")
    return {
        "summary": str(args.get("summary") or ""),
        "artifactId": str(output["artifact_id"]),
        "baseVersion": int(output["base_version"]),
        "format": output["format"],
        "changes": output.get("changes") or args.get("changes") or [],
        "sources": sources if isinstance(sources, dict) else {},
        "notes": [n for n in output.get("notes") or [] if isinstance(n, str)],
    }


async def _execute(
    request: Request,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: OfficeExecRequest,
    part: dict[str, Any],
    edit_id: str,
) -> OfficeExecOut:
    proposal = _proposal_for_executor(part)
    if is_legacy(proposal):
        async with request.app.state.db.session() as s:
            row = await store.get_artifact(s, session_id, artifact_id)
        return OfficeExecOut(
            status="invalid", latest_version=row.latest_version if row else 0, message=LEGACY
        )
    return await _execute_craft(
        request, principal, session_id, artifact_id, body, proposal, edit_id
    )


async def _craft_try(
    request: Request, principal: Principal, artifact_id: uuid.UUID, proposal: dict[str, Any]
) -> tuple[int, OfficeExecOut | Any]:

    async with request.app.state.db.session() as s:
        versions = await store.artifact_versions(s, artifact_id)
        latest = max(versions, key=lambda v: v.version)
        content = office_store.content_of(latest.content)
        if content is None:
            raise ExecFailedError("这份文件的版本记录坏了")
        if content.format != proposal["format"]:
            return latest.version, OfficeExecOut(
                status="invalid",
                latest_version=latest.version,
                message="这份文件不是提议里说的格式",
            )
        if latest.version != proposal["baseVersion"]:
            return latest.version, OfficeExecOut(status="conflict", latest_version=latest.version)
        data = await office_store.read_blob(s, principal.tenant_id, artifact_id, content.sha256)
        if data is None:
            raise ExecFailedError("这份文件的内容读不到了")
    run = await craft_of(request).run(proposal["format"], data, proposal["changes"])
    if not run.ok:
        return latest.version, OfficeExecOut(
            status="invalid",
            latest_version=latest.version,
            message=run.message(proposal["changes"]),
        )
    if run.unchanged:
        return latest.version, OfficeExecOut(status="already", latest_version=latest.version)
    run.base = data
    if proposal["format"] != "md" and run.file is not None:
        run.report = await _check(proposal, data, run.file)
    if proposal["format"] == "xlsx" and run.file is not None:
        run.formula_errors = await _formula_errors(data, run.file)
    return latest.version, run


_CHECKS = ThreadPoolExecutor(max_workers=2, thread_name_prefix="office-fidelity")


async def _check(proposal: dict[str, Any], data: bytes, file: bytes) -> FidelityReport:

    fmt = proposal["format"]
    try:
        loop = asyncio.get_running_loop()
        report = await asyncio.wait_for(
            loop.run_in_executor(
                _CHECKS, office_fidelity.check, data, file, fmt, proposal["changes"]
            ),
            office_fidelity.TIME_LIMIT + 5,
        )
    except Exception:  # noqa: BLE001
        log.exception("office 改动的还原度核对出错")
        return FidelityReport(error="核对出错，没有核对")
    if report.error:
        log.warning("office 改动没比成：%s", report.error)
    return report


def _record_sources(
    changes: list[dict[str, Any]], requests: dict[str, Any], base: bytes, file: bytes
) -> tuple[list[dict[str, Any]], bytes]:

    sourced = office_sources.from_changes(changes, requests, base)
    return sourced, office_sources.write(file, sourced)


FORMULA_TIME_LIMIT = 10.0


async def _formula_errors(data: bytes, file: bytes) -> list[str]:

    try:
        loop = asyncio.get_running_loop()
        return await asyncio.wait_for(
            loop.run_in_executor(_CHECKS, office_errors.new_formula_errors, data, file),
            FORMULA_TIME_LIMIT,
        )
    except OfficeReadError as error:
        return [f"{_FORMULA_UNCHECKED}（{office_fidelity.clean(str(error), 120)}）"]
    except TimeoutError:
        return [f"{_FORMULA_UNCHECKED}（超过 {FORMULA_TIME_LIMIT:g} 秒）"]
    except Exception:  # noqa: BLE001
        log.exception("office 改动的公式错误值核对出错")
        return [_FORMULA_UNCHECKED]


_FORMULA_UNCHECKED = "没能核对新的公式有没有算出错误值"


MAX_PROBLEMS = 10


DROP_HINT = re.compile(
    r"drop|skip|lost|\bloses?\b|discard|ignor|omit|remov|unsupported|truncat|cannot|can't|unable"
    r"|not (?:be )?(?:kept|preserved|supported)",
    re.I,
)


@dataclass
class _Outcome:
    fields: dict[str, Any]
    problems: list[str]
    report: OfficeReport


_UNCHECKED = "没能核对存出的新一版有没有丢内容"


def _quote(text: str) -> str:

    return "「" + office_fidelity.clean(text.replace("「", "“").replace("」", "”"), 160) + "」"


def _outcome(run: CraftRun) -> _Outcome:
    try:
        return _build_outcome(run)
    except Exception:  # noqa: BLE001
        log.exception("office 改动的还原度结果整理出错")
        return _Outcome(
            fields={"warnings": [], "lost": [], "fidelity": "unchecked"},
            problems=[*run.formula_errors, _UNCHECKED],
            report=OfficeReport(),
        )


def _build_outcome(run: CraftRun) -> _Outcome:
    report = run.report
    warnings = [
        office_fidelity.clean(w, OFFICE_WARNING_LEN) for w in run.warnings[:OFFICE_MAX_WARNINGS]
    ]
    lost_items = report.lost if report else []
    lost = [OfficeLost.model_validate(i.as_dict()) for i in lost_items[:OFFICE_MAX_LOST]]

    problems = [*run.formula_errors, *(f"存出的新一版里丢了：{i.text}" for i in lost)]
    if len(lost_items) > len(lost):
        problems.append(f"存出的新一版里另外还丢了 {len(lost_items) - len(lost)} 处")
    if report is not None and report.error:
        problems.append(f"{_UNCHECKED}（{report.error}）")
    for w in warnings:
        hint = "命令行提示（原文，可能丢了内容）" if DROP_HINT.search(w) else "命令行提示（原文）"
        problems.append(f"{hint}：{_quote(w)}")
    if len(problems) > MAX_PROBLEMS:
        more = len(problems) - MAX_PROBLEMS + 1
        problems = [*problems[: MAX_PROBLEMS - 1], f"另外还有 {more} 条没列出"]
    return _Outcome(
        fields={
            "warnings": warnings,
            "lost": lost,
            "fidelity": report.fidelity if report else "clean",
        },
        problems=problems if report is not None else run.formula_errors,
        report=OfficeReport(
            dropped=[
                OfficeFidelityItem(
                    feature=i.kind[:200], where=i.where[:200], count=max(0, i.before - i.after)
                )
                for i in lost_items[:100]
            ],
            warnings=[OfficeFidelityItem(feature=w[:200]) for w in warnings],
        ),
    )


async def _execute_craft(
    request: Request,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: OfficeExecRequest,
    proposal: dict[str, Any],
    edit_id: str,
) -> OfficeExecOut:
    latest, run = await _craft_try(request, principal, artifact_id, proposal)
    if isinstance(run, OfficeExecOut):
        return run
    assert run.file is not None
    outcome = _outcome(run)
    file = run.file
    sourced: list[dict[str, Any]] = []
    if proposal["format"] == "xlsx" and run.base is not None:
        sourced, file = await asyncio.to_thread(
            _record_sources, proposal["changes"], proposal["sources"], run.base, file
        )
    try:
        detail = await store_assistant_version(
            request,
            principal,
            session_id,
            artifact_id,
            file,
            base_version=latest,
            message_id=body.message_id,
            edit_id=edit_id,
            lossy=[],
            report=outcome.report,
            saved_as="patch" if proposal["format"] == "md" else "rewrite",
            note=store.scrub(proposal["summary"]) or "AI",
        )
    except AssistantError as error:
        if error.code == "EDIT_CONFLICT":
            async with request.app.state.db.session() as s:
                now = await store.artifact_versions(s, artifact_id)
            return OfficeExecOut(status="conflict", latest_version=max(v.version for v in now))
        raise
    return OfficeExecOut(
        status="applied",
        version=detail.latest_version,
        latest_version=detail.latest_version,
        readback=run.readback(),
        refreshable=[f"{s['sheet']}!{s['range']}" for s in sourced if s.get("request")],
        problems=outcome.problems,
        **outcome.fields,
    )


async def _run_and_record(
    request: Request,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: OfficeExecRequest,
    part: dict[str, Any],
    edit_id: str,
) -> OfficeExecOut:
    try:
        with request.app.state.office_hub.at_work(principal, artifact_id):
            out = await _execute(request, principal, session_id, artifact_id, body, part, edit_id)
    except ExecUnavailableError:
        async with request.app.state.db.session() as s:
            row = await s.scalar(
                select(OfficeExecutionRow).where(
                    OfficeExecutionRow.artifact_id == artifact_id,
                    OfficeExecutionRow.edit_id == edit_id,
                )
            )
            if row is not None and row.status == "running":
                await s.delete(row)
        raise
    except ExecFailedError as error:
        out = OfficeExecOut(status="failed", message=str(error))
    except AssistantError as error:
        out = OfficeExecOut(status="failed", message=error.message)
    except Exception:  # noqa: BLE001
        log.exception("office 服务端执行失败")
        out = OfficeExecOut(status="failed", message="执行失败")
    await _record(
        request,
        principal,
        session_id,
        artifact_id,
        edit_id,
        body,
        out.status,
        out.model_dump(exclude={"status"}),
    )
    return out


async def _saved(s: AsyncSession, artifact_id: uuid.UUID, edit_id: str) -> OfficeExecOut | None:

    for version in await store.artifact_versions(s, artifact_id):
        if version.edit_id == edit_id and version.source == "assistant":
            return OfficeExecOut(
                status="applied", version=version.version, latest_version=version.version
            )
    return None


@router.post("/{artifact_id}/assistant/execute", response_model=OfficeExecOut)
async def execute_assistant_change(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: OfficeExecRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> OfficeExecOut:
    await _own_office(request, principal, session_id, artifact_id)
    async with request.app.state.db.session() as s:
        unclear = ""
        try:
            part = await _office_proposal(
                s, principal, session_id, artifact_id, body.message_id, body.call_id
            )
        except UnclearProposalError as error:
            unclear = str(error)
    edit_id = ai_edit_id(body.message_id, body.call_id)
    key = (artifact_id, edit_id)
    tasks = _tasks(request)
    task = tasks.get(key)
    if task is None:
        async with request.app.state.db.session() as s:
            row = await s.scalar(
                select(OfficeExecutionRow).where(
                    OfficeExecutionRow.artifact_id == artifact_id,
                    OfficeExecutionRow.edit_id == edit_id,
                    OfficeExecutionRow.tenant_id == principal.tenant_id,
                    OfficeExecutionRow.owner_id == principal.actor_id,
                    OfficeExecutionRow.session_id == session_id,
                )
            )
            if row is not None and row.status == FINAL:
                return _out(row)

            if saved := await _saved(s, artifact_id, edit_id):
                return saved
            if unclear:
                file = await store.get_artifact(s, session_id, artifact_id)
                return OfficeExecOut(
                    status="invalid",
                    latest_version=file.latest_version if file else 0,
                    message=unclear,
                )
        if craft_of(request).mode is None and not is_legacy(_proposal_for_executor(part)):
            raise AssistantError("OFFICE_EXEC_UNAVAILABLE", "服务端执行器不可用", 503)

        await _record(request, principal, session_id, artifact_id, edit_id, body, "running")
        task = asyncio.create_task(
            _run_and_record(request, principal, session_id, artifact_id, body, part, edit_id)
        )
        tasks[key] = task
        task.add_done_callback(lambda _: tasks.pop(key, None))
    try:
        return await asyncio.shield(task)
    except ExecUnavailableError:
        raise AssistantError("OFFICE_EXEC_UNAVAILABLE", "服务端执行器不可用", 503) from None


@router.post("/{artifact_id}/assistant/dry-run", response_model=OfficeDryRunOut)
async def dry_run_assistant_change(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: OfficeExecRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> OfficeDryRunOut:
    """提议在最新一版上试执行、**不存**（卡片上的预览）。只认库里存着的那次提议，同 execute；
    老格式的提议（xlsx / docx / pptx 的 `{op, …}`）回 invalid（“请让助手重新提议”）。
    执行器没配 / 起不来：503 `OFFICE_EXEC_UNAVAILABLE`。"""
    await _own_office(request, principal, session_id, artifact_id)
    async with request.app.state.db.session() as s:
        try:
            part = await _office_proposal(
                s, principal, session_id, artifact_id, body.message_id, body.call_id
            )
        except UnclearProposalError as error:
            file = await store.get_artifact(s, session_id, artifact_id)
            return OfficeDryRunOut(
                status="invalid",
                latest_version=file.latest_version if file else 0,
                message=str(error),
            )
    proposal = _proposal_for_executor(part)
    if is_legacy(proposal):
        async with request.app.state.db.session() as s:
            row = await store.get_artifact(s, session_id, artifact_id)
        return OfficeDryRunOut(
            status="invalid", latest_version=row.latest_version if row else 0, message=LEGACY
        )
    if craft_of(request).mode is None:
        raise AssistantError("OFFICE_EXEC_UNAVAILABLE", "服务端执行器不可用", 503)
    try:
        latest, run = await _craft_try(request, principal, artifact_id, proposal)
    except ExecUnavailableError:
        raise AssistantError("OFFICE_EXEC_UNAVAILABLE", "服务端执行器不可用", 503) from None
    except ExecFailedError as error:
        async with request.app.state.db.session() as s:
            row = await store.get_artifact(s, session_id, artifact_id)
        return OfficeDryRunOut(
            status="failed", latest_version=row.latest_version if row else 0, message=str(error)
        )
    if isinstance(run, OfficeExecOut):
        return OfficeDryRunOut(
            status=run.status if run.status in ("conflict", "already") else "invalid",
            latest_version=latest,
            message=run.message,
        )
    outcome = _outcome(run)
    return OfficeDryRunOut(
        status="ready",
        latest_version=latest,
        output=run.output,
        problems=outcome.problems,
        **outcome.fields,
    )


async def _is_last_call(
    s: AsyncSession,
    principal: Principal,
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    message_id: uuid.UUID,
    call_id: str,
) -> bool:

    try:
        await _office_proposal(s, principal, session_id, artifact_id, message_id, call_id)
    except UnclearProposalError as error:
        return error.output is not None and str(error.output.get("artifact_id")) == str(artifact_id)
    except AssistantError:
        return False
    return True


@router.get("/{artifact_id}/assistant/execution", response_model=OfficeExecOut)
async def assistant_execution(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    request: Request,
    message_id: uuid.UUID = Query(),
    call_id: str = Query(min_length=1, max_length=200),
    principal: Principal = Depends(current_principal),
) -> OfficeExecOut:
    """这次提议的服务端执行记录（卡片重新打开、或批准的请求断了之后取回结果）；没执行过 404。
    只读，不执行。

    文件先存、记录后写，以前浏览器存的更没有记录：记录不是 applied 时再看文件版本，
    存过就是 applied。
    存过、但说不准是不是这份提议存的：409 `OFFICE_EXEC_UNKNOWN`——不能当没执行过，否则会再写一遍。"""
    await _own_office(request, principal, session_id, artifact_id)
    edit_id = ai_edit_id(message_id, call_id)
    key = (artifact_id, edit_id)

    if key in _tasks(request):
        return OfficeExecOut(status="running")
    async with request.app.state.db.session() as s:
        row = await s.scalar(
            select(OfficeExecutionRow).where(
                OfficeExecutionRow.artifact_id == artifact_id,
                OfficeExecutionRow.edit_id == edit_id,
                OfficeExecutionRow.tenant_id == principal.tenant_id,
                OfficeExecutionRow.owner_id == principal.actor_id,
                OfficeExecutionRow.session_id == session_id,
            )
        )
        if row is not None and row.status == FINAL:
            return _out(row)
        if saved := await _saved(s, artifact_id, edit_id):
            if await _is_last_call(s, principal, session_id, artifact_id, message_id, call_id):
                return saved
            raise AssistantError(
                "OFFICE_EXEC_UNKNOWN", "无法确认这份提议是否已经执行过，请先查看文件", 409
            )
        if key in _tasks(request):
            return OfficeExecOut(status="running")
    if row is None:
        raise AssistantError("NOT_FOUND", "没有执行记录", 404)
    if row.status == "running":
        return OfficeExecOut(status="failed", message="执行被中断了，请再批准一次")
    return _out(row)


def _key(principal: Principal, session_id: uuid.UUID, artifact_id: uuid.UUID) -> Any:
    return (principal.tenant_id, principal.actor_id, session_id, artifact_id)


@router.post("/{artifact_id}/bridge/poll", response_model=OfficeBridgePollOut)
async def bridge_poll(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: OfficeBridgePoll,
    request: Request,
    wait: float = Query(default=20.0, ge=0, le=20),
    principal: Principal = Depends(current_principal),
) -> OfficeBridgePollOut:
    """开着这份文件的页签来领命令（长轮询，没有命令最多挂 `wait` 秒）；顺带告诉它最新是第几版。"""
    await _own_office(request, principal, session_id, artifact_id)
    commands = await bridge_of(request).poll(
        _key(principal, session_id, artifact_id), body.tab_id, wait
    )
    async with request.app.state.db.session() as s:
        row = await store.get_artifact(s, session_id, artifact_id)
    return OfficeBridgePollOut(
        commands=[
            OfficeBridgeCommand(id=c.id, action=c.action, target=c.target, expires_at=c.expires_at)
            for c in commands
        ],
        latest_version=row.latest_version if row is not None else 0,
    )


@router.post("/{artifact_id}/bridge/commands/{command_id}/claim")
async def bridge_claim(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    command_id: str,
    body: OfficeBridgeClaim,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> dict[str, bool]:
    """先领后做：只有命令的目标页签、没过期、还没被领过才领得到，否则 409（不要做）。"""
    await _own_office(request, principal, session_id, artifact_id)
    if not bridge_of(request).claim(
        _key(principal, session_id, artifact_id), command_id, body.tab_id
    ):
        raise AssistantError("BRIDGE_GONE", "这条命令已经过期或被领走了", 409)
    return {"claimed": True}


@router.post("/{artifact_id}/bridge/commands/{command_id}/result")
async def bridge_result(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    command_id: str,
    body: OfficeBridgeResult,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> dict[str, bool]:
    await _own_office(request, principal, session_id, artifact_id)
    if not bridge_of(request).result(
        _key(principal, session_id, artifact_id), command_id, body.tab_id, body.ok, body.message
    ):
        raise AssistantError("BRIDGE_GONE", "这条命令已经过期或没有领取", 409)
    return {"recorded": True}
