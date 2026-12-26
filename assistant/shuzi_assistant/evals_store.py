from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

from pydantic import ValidationError
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import config_store
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import (
    ATTACHMENT_PART,
    EvalCaseOut,
    EvalCaseResult,
    EvalCaseSave,
    EvalRunOut,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import (
    EvalCaseRow,
    EvalRunRow,
    FeedbackRow,
    MessageRow,
    SessionRow,
    SkillRow,
    SkillVersionRow,
)
from shuzi_assistant.platform import PlatformClient

MAX_EXPECTED = 20

_PINNED = ("release_id", "snapshot_set_id", "cursor")


_COMPARE_MARKS = frozenset({"x_cur", "x_n1"})

_COMPARE_HELPERS = frozenset({"x_c4"})

_RATIO_OVERALL = ("x_c18", "x_c19", "x_c20")

_RELATIVE = re.compile(
    "最近|上个月|上月|本月|这个月|当月|上季度|本季度|这个季度|去年|今年|本年|昨天|今天|前天"
    r"|近\s*\d+\s*(?:天|日|个月|周|年)"
)


def warnings_of(question: str) -> list[str]:

    words = list(dict.fromkeys(_RELATIVE.findall(question)))
    return [
        f"题面里的“{word}”是相对说法，而查询里的日期是固定的，过了这个月期望值就对不上；建议改成具体月份"
        for word in words
    ]


def _text(value: Any) -> str:
    return value if isinstance(value, str) else str(value)


def _ratio_expected(rows: list[dict[str, Any]], dimensions: list[str]) -> list[str]:

    found: list[str] = []
    first = rows[0] if rows else {}
    for column in _RATIO_OVERALL:
        if first.get(column) is not None and _text(first[column]) not in found:
            found.append(_text(first[column]))

    def size(row: dict[str, Any]) -> Decimal:
        try:
            return abs(Decimal(_text(row.get("x_c17"))))
        except (InvalidOperation, ValueError):
            return Decimal(-1)

    named = [d for d in dimensions if isinstance(d, str)]
    if named and rows:
        top = max(rows, key=size)
        if size(top) > 0:
            found += [_text(top[d]) for d in named if top.get(d) is not None]
    return found


def expected_values(result: dict[str, Any], query: dict[str, Any]) -> list[str]:

    inner = query.get("query") or {}
    view = query.get("view") or ""
    overlay = [str(m.get("name")) for m in (query.get("overlay") or {}).get("measures") or []]
    rows = result.get("data") or []
    if "x_n1" in overlay:
        overall = _ratio_expected(rows, list(inner.get("dimensions") or []))
        if not overall:
            raise ValueError("查询没有返回数值")
        return overall[:MAX_EXPECTED]
    columns = [str(m) for m in inner.get("measures") or []]
    columns += [f"{view}.{name}" for name in overlay]
    columns += [str(c["name"]) for c in (query.get("post") or {}).get("calculations") or []]
    if not inner.get("dimensions"):
        columns = [c for c in columns if c != "x_c2"]
    if _COMPARE_MARKS & set(overlay):
        columns = [c for c in columns if c not in _COMPARE_HELPERS]
    found: list[str] = []
    for row in rows:
        for column in columns:
            value = row.get(column)
            if value is None:
                continue
            text = _text(value)
            if text not in found:
                found.append(text)
    if not found:
        raise ValueError("查询没有返回数值")
    return found[:MAX_EXPECTED]


def last_query(parts: list[dict[str, Any]]) -> dict[str, Any] | None:

    found: dict[str, Any] | None = None
    for part in parts:
        if part.get("state") != "output-available":
            continue
        kind, output = part.get("type"), part.get("output")
        if kind == "tool-cube_query" and isinstance(part.get("input"), dict):
            found = part["input"]
        elif (
            kind == "tool-cube_compare"
            and isinstance(output, dict)
            and isinstance(output.get("request"), dict)
        ):
            found = output["request"]
    return {k: v for k, v in found.items() if k not in _PINNED} if found else None


def text_of(parts: list[dict[str, Any]]) -> str:
    return "\n".join(str(p.get("text", "")) for p in parts if p.get("type") == "text").strip()


async def leak_location(s: AsyncSession, tenant_id: str, question: str) -> str | None:

    needle = question.strip()
    if not needle:
        return None
    layer = await config_store.current_prompt(s, tenant_id, "tenant", "")
    if layer is not None and needle in layer.body:
        return "租户提示词"
    skills = await s.execute(
        select(SkillRow.name, SkillVersionRow.description, SkillVersionRow.body)
        .join(
            SkillVersionRow,
            (SkillVersionRow.skill_id == SkillRow.id)
            & (SkillVersionRow.version == SkillRow.current_version),
        )
        .where(SkillRow.tenant_id == tenant_id, SkillRow.scope == "tenant")
    )
    for name, description, body in skills.all():
        if needle in body or needle in description:
            return f"技能 {name}"
    return None


async def ensure_not_leaked(s: AsyncSession, tenant_id: str, question: str) -> None:
    where = await leak_location(s, tenant_id, question)
    if where is not None:
        raise AssistantError(
            "CONFLICT", f"这道题出现在{where}里：验证用的题不能同时用来引导回答", 409
        )


def to_out(row: EvalCaseRow) -> EvalCaseOut:
    return EvalCaseOut(
        id=row.id,
        question=row.question,
        expects=row.expects,
        query=row.query,
        phrases=row.phrases,
        enabled=row.enabled,
        source_message_id=row.source_message_id,
        expected_preview=row.expected_preview,
        expected_at=row.expected_at,
        expected_by=row.expected_by,
        warnings=warnings_of(row.question),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def list_cases(s: AsyncSession, tenant_id: str) -> list[EvalCaseRow]:
    rows = await s.scalars(
        select(EvalCaseRow)
        .where(EvalCaseRow.tenant_id == tenant_id)
        .order_by(EvalCaseRow.created_at, EvalCaseRow.id)
    )
    return list(rows)


async def get_case(s: AsyncSession, tenant_id: str, case_id: uuid.UUID) -> EvalCaseRow:

    row = await s.scalar(
        select(EvalCaseRow).where(EvalCaseRow.id == case_id, EvalCaseRow.tenant_id == tenant_id)
    )
    if row is None:
        raise AssistantError("NOT_FOUND", "评测题不存在", 404)
    return row


def _apply(row: EvalCaseRow, payload: EvalCaseSave) -> None:
    row.question = payload.question
    row.expects = payload.expects
    row.query = payload.query if payload.expects == "answer" else None
    row.phrases = payload.phrases
    row.enabled = payload.enabled


async def create_case(
    s: AsyncSession,
    admin: Principal,
    payload: EvalCaseSave,
    *,
    source_message_id: uuid.UUID | None = None,
    preview: list[str] | None = None,
) -> EvalCaseRow:
    await ensure_not_leaked(s, admin.tenant_id, payload.question)
    now = datetime.now(timezone.utc)
    row = EvalCaseRow(
        id=uuid.uuid4(),
        tenant_id=admin.tenant_id,
        created_by=admin.actor_id,
        source_message_id=source_message_id,
        created_at=now,
        updated_at=now,
    )
    _apply(row, payload)
    if preview is not None:
        row.expected_preview, row.expected_at, row.expected_by = preview, now, admin.actor_id
    s.add(row)
    await s.flush()
    await config_store.audit(s, admin, "eval_case.create", str(row.id))
    return row


async def update_case(
    s: AsyncSession, admin: Principal, case_id: uuid.UUID, payload: EvalCaseSave
) -> EvalCaseRow:
    row = await get_case(s, admin.tenant_id, case_id)
    await ensure_not_leaked(s, admin.tenant_id, payload.question)
    changed_query = payload.expects == "answer" and payload.query != row.query
    _apply(row, payload)
    if changed_query or payload.expects != "answer":
        row.expected_preview, row.expected_at, row.expected_by = (
            [],
            None,
            None,
        )
    await s.flush()
    await config_store.audit(s, admin, "eval_case.update", str(row.id))
    return row


async def delete_case(s: AsyncSession, admin: Principal, case_id: uuid.UUID) -> None:
    row = await get_case(s, admin.tenant_id, case_id)
    await s.execute(delete(EvalCaseRow).where(EvalCaseRow.id == row.id))
    await config_store.audit(s, admin, "eval_case.delete", str(case_id))


async def preview_of(
    platform: PlatformClient, admin: Principal, query: dict[str, Any]
) -> list[str]:

    try:
        result = await platform.run_query(admin, query)
        return expected_values(result, query)
    except AssistantError as exc:
        if exc.status == 502:
            raise
        raise AssistantError(
            "INVALID_REQUEST", f"用你的权限算不出期望值：{exc.message}", 400
        ) from exc
    except ValueError as exc:
        raise AssistantError("INVALID_REQUEST", f"用你的权限算不出期望值：{exc}", 400) from exc


async def recompute(
    s: AsyncSession, platform: PlatformClient, admin: Principal, case_id: uuid.UUID
) -> EvalCaseRow:
    row = await get_case(s, admin.tenant_id, case_id)
    if row.expects != "answer" or row.query is None:
        raise AssistantError("INVALID_REQUEST", "这类题没有要重算的期望值", 400)
    row.expected_preview = await preview_of(platform, admin, row.query)
    row.expected_at, row.expected_by = datetime.now(timezone.utc), admin.actor_id
    await s.flush()
    return row


async def draft_from_feedback(
    s: AsyncSession, platform: PlatformClient, admin: Principal, message_id: uuid.UUID
) -> EvalCaseRow:

    message = await s.scalar(
        select(MessageRow)
        .join(SessionRow, SessionRow.id == MessageRow.session_id)
        .join(FeedbackRow, FeedbackRow.message_id == MessageRow.id)
        .where(MessageRow.id == message_id, SessionRow.tenant_id == admin.tenant_id)
    )
    if message is None:
        raise AssistantError("NOT_FOUND", "反馈不存在", 404)
    rows = {
        m.id: m
        for m in await s.scalars(
            select(MessageRow).where(MessageRow.session_id == message.session_id)
        )
    }

    turn, current = [message], message
    while True:
        following = sorted(
            (m for m in rows.values() if m.parent_id == current.id and m.role == "assistant"),
            key=lambda m: m.created_at,
        )
        if not following:
            break
        current = following[-1]
        turn.append(current)
    query = last_query([p for m in turn for p in m.parts])
    if query is None:
        raise AssistantError("INVALID_REQUEST", "这条回答没有查询，不能自动生成，请手动新建", 400)
    question, cursor = "", rows.get(message.parent_id) if message.parent_id else None
    while cursor is not None:
        if cursor.role == "user":
            if any(p.get("type") == ATTACHMENT_PART for p in cursor.parts):
                raise AssistantError(
                    "INVALID_REQUEST", "这个提问带了附件，评测题带不上文件，不能转成评测题", 400
                )
            question = text_of(cursor.parts)
            break
        cursor = rows.get(cursor.parent_id) if cursor.parent_id else None
    try:
        payload = EvalCaseSave(question=question[:2000] or "（空）", expects="answer", query=query)
    except ValidationError as exc:
        raise AssistantError(
            "INVALID_REQUEST", "这条回答的查询不完整（缺少视图或度量），请手动新建", 400
        ) from exc
    preview = await preview_of(platform, admin, query)
    return await create_case(s, admin, payload, source_message_id=message.id, preview=preview)


def run_out(row: EvalRunRow) -> EvalRunOut:
    return EvalRunOut(
        id=row.id,
        status=row.status,
        memory=row.memory,
        started_by=row.started_by,
        started_at=row.started_at,
        finished_at=row.finished_at,
        prompt_version=row.prompt_version,
        total=row.total,
        passed=row.passed,
        not_scored=row.not_scored,
        results=[EvalCaseResult.model_validate(r) for r in row.results],
        error=row.error,
    )


async def list_runs(s: AsyncSession, tenant_id: str, limit: int) -> list[EvalRunRow]:
    rows = await s.scalars(
        select(EvalRunRow)
        .where(EvalRunRow.tenant_id == tenant_id)
        .order_by(EvalRunRow.started_at.desc())
        .limit(limit)
    )
    return list(rows)


async def running_run(s: AsyncSession, tenant_id: str) -> EvalRunRow | None:
    return await s.scalar(
        select(EvalRunRow).where(EvalRunRow.tenant_id == tenant_id, EvalRunRow.status == "running")
    )


async def get_run(s: AsyncSession, tenant_id: str, run_id: uuid.UUID) -> EvalRunRow:

    row = await s.scalar(
        select(EvalRunRow).where(EvalRunRow.id == run_id, EvalRunRow.tenant_id == tenant_id)
    )
    if row is None:
        raise AssistantError("NOT_FOUND", "评测运行不存在", 404)
    return row
