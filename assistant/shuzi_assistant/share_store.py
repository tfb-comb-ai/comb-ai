from __future__ import annotations

import hashlib
import json
import re
import secrets
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import config_store, store
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import ATTACHMENT_PART, MessageOut, ShareCreate
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.history import attachment_summary
from shuzi_assistant.models import MessageRow, QueryRunRow, SessionRow, ShareRow
from shuzi_assistant.platform import PlatformClient

QUERY_TOOLS = frozenset({"tool-cube_query", "tool-cube_compare"})


MODEL_DATA_TOOLS = QUERY_TOOLS | {
    "tool-cube_values",
    "tool-cube_profile",
    "tool-cube_sql_query",
    "tool-cube_sql",
}

TABLE_DATA_TOOLS = frozenset({"tool-table_describe"})


PRIVATE_OUTPUT_TOOLS = frozenset(
    {
        "tool-load_memory",
        "tool-office_read",
        "tool-report_get",
        "tool-data_profile",
        "tool-data_key_check",
        "tool-source_query",
    }
)

PRIVATE_INPUT_TOOLS = frozenset({"tool-load_memory", "tool-source_query"})
ARTIFACT_TOOLS = frozenset({"tool-write_artifact", "tool-edit_artifact"})

CHART_TOOLS = QUERY_TOOLS | {"tool-make_chart"}
_FENCE = re.compile(r"^```(?:chart|table)[^\n]*\n.*?^```[ \t]*$", re.MULTILINE | re.DOTALL)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def gone() -> AssistantError:

    return AssistantError("NOT_FOUND", "分享不存在、已撤销，或你没有这个空间的权限", 404)


def query_ids_in(messages: list[MessageRow]) -> list[str]:
    return [
        str(part["toolCallId"])
        for message in messages
        for part in message.parts
        if part.get("type") in QUERY_TOOLS and "toolCallId" in part
    ]


def _input(part: dict[str, Any]) -> dict[str, Any]:

    value = part.get("input")
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    return value if isinstance(value, dict) else {}


def models_in(messages: list[MessageRow], runs: dict[str, QueryRunRow] | None = None) -> list[str]:

    found: dict[str, None] = {}
    for message in messages:
        for part in message.parts:
            if part.get("type") in MODEL_DATA_TOOLS:
                model = _input(part).get("model_id")
                if isinstance(model, str) and model:
                    found[model] = None
    for run in (runs or {}).values():
        model = run.request.get("model_id") if isinstance(run.request, dict) else None
        if isinstance(model, str) and model:
            found[model] = None
    return list(found)


def _join_table(request: Any) -> str | None:
    join = request.get("join") if isinstance(request, dict) else None
    table = join.get("table") if isinstance(join, dict) else None
    return table if isinstance(table, str) and table else None


def tables_in(messages: list[MessageRow], runs: dict[str, QueryRunRow] | None = None) -> list[str]:

    found: dict[str, None] = {}
    for message in messages:
        for part in message.parts:
            kind = part.get("type")
            if kind in TABLE_DATA_TOOLS:
                table = _input(part).get("table")
                if isinstance(table, str) and table:
                    found[table] = None
            elif kind in QUERY_TOOLS:
                output = part.get("output")
                for request in (
                    _input(part),
                    output.get("request") if isinstance(output, dict) else None,
                ):
                    if table := _join_table(request):
                        found[table] = None
    for run in (runs or {}).values():
        if table := _join_table(run.request):
            found[table] = None
    return list(found)


def same_scope(ids: list[str], mine: dict[str, str | None], author: dict[str, str | None]) -> bool:

    return all(mine.get(i) is not None and mine.get(i) == author.get(i) for i in ids)


def artifact_versions_in(messages: list[MessageRow]) -> dict[str, set[int]]:

    found: dict[str, set[int]] = {}
    for message in messages:
        for part in message.parts:
            output = part.get("output")
            if part.get("type") in ARTIFACT_TOOLS and isinstance(output, dict):
                artifact, version = output.get("artifact_id"), output.get("version")
                if isinstance(artifact, str) and isinstance(version, int):
                    found.setdefault(artifact, set()).add(version)
    return found


def producing_message(
    rows: dict[uuid.UUID, MessageRow], artifact_id: uuid.UUID, version: int
) -> MessageRow | None:

    for message in sorted(rows.values(), key=lambda m: (m.created_at, str(m.id))):
        if version in artifact_versions_in([message]).get(str(artifact_id), set()):
            return message
    return None


_VEGA_TEXT_KEYS = frozenset({"title", "subtitle", "description"})


def _scrub_vega(node: Any) -> Any:
    if isinstance(node, dict):
        kept: dict[str, Any] = {}
        for key, value in node.items():
            if key in _VEGA_TEXT_KEYS:
                continue
            if key == "text" and (
                isinstance(value, str) or (isinstance(value, dict) and "value" in value)
            ):
                continue
            kept[key] = _scrub_vega(value)
        return kept
    if isinstance(node, list):
        return [_scrub_vega(item) for item in node]
    return node


def scrub_chart(chart: dict[str, Any]) -> dict[str, Any]:

    cleaned = {k: v for k, v in chart.items() if k not in ("title", "subtitle")}
    if isinstance(cleaned.get("style"), dict):
        cleaned["style"] = {
            k: v for k, v in cleaned["style"].items() if k not in ("x_title", "y_title")
        }
    if isinstance(cleaned.get("spec"), dict):
        cleaned["spec"] = _scrub_vega(cleaned["spec"])
    return cleaned


def public_parts(parts: list[dict[str, Any]], show_text: bool) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for part in parts:
        kind = part.get("type")
        if kind == "reasoning":
            continue
        if kind in PRIVATE_OUTPUT_TOOLS:
            drop = {"output", "errorText"} | ({"input"} if kind in PRIVATE_INPUT_TOOLS else set())
            if show_text:
                out.append({k: v for k, v in part.items() if k not in drop})
            continue
        if kind in ARTIFACT_TOOLS:
            card = {k: v for k, v in part.items() if k != "input"}
            output = card.get("output")
            if not show_text and isinstance(output, dict):
                card["output"] = {
                    **output,
                    "title": "",
                }
            out.append(card)
        elif kind in CHART_TOOLS:
            chart = (part.get("input") or {}).get("chart") if kind == "tool-make_chart" else None
            if not show_text and isinstance(chart, dict):
                part = {**part, "input": {**part["input"], "chart": scrub_chart(chart)}}
            out.append(part)
        elif kind == ATTACHMENT_PART:
            if show_text:
                out.append(attachment_summary(part))
        elif show_text:
            out.append(part)
    return out


def blocks_only(content: str) -> str:

    return "\n\n".join(match.group(0) for match in _FENCE.finditer(content))


def conversation_title(session: SessionRow, rows: dict[uuid.UUID, MessageRow]) -> str:

    if session.title.strip():
        return session.title.strip()[:200]
    for message in sorted(rows.values(), key=lambda m: (m.created_at, str(m.id))):
        if message.role == "user" and message.search_text.strip():
            return message.search_text.strip().splitlines()[0][:60]
    return "对话"


def message_out(message: MessageRow, show_text: bool) -> MessageOut:
    return MessageOut(
        id=message.id,
        parent_id=message.parent_id,
        role=message.role,
        parts=public_parts(message.parts, show_text),
        status=message.status,
        created_at=message.created_at,
        siblings=[message.id],
    )


def view_messages(opened: Opened) -> list[MessageOut]:

    if opened.share.kind == "conversation":
        shown = [message_out(m, opened.show_text) for m in opened.branch]
        return [m for m in shown if m.parts]
    out: list[MessageOut] = []
    for message in opened.branch:
        if message.role != "assistant":
            continue
        parts = [p for p in message.parts if p.get("type") in CHART_TOOLS]
        if parts:
            out.append(message_out(message, False).model_copy(update={"parts": parts}))
    return out


async def create(
    s: AsyncSession,
    platform: PlatformClient,
    principal: Principal,
    session: SessionRow,
    body: ShareCreate,
) -> tuple[ShareRow, str]:
    if not session.space_id:
        raise AssistantError("INVALID_REQUEST", "较早的对话没有绑定空间，不能分享", 400)
    rows = await store.messages_by_id(s, session.id)
    artifact_id: uuid.UUID | None = None
    if body.kind == "conversation":
        head = body.message_id or session.head_message_id
        if head is None or head not in rows:
            raise AssistantError("NOT_FOUND", "消息不存在", 404)
        title = conversation_title(session, rows)
    else:
        assert body.artifact_id is not None and body.artifact_version is not None
        artifact = await store.get_artifact(s, session.id, body.artifact_id)
        if artifact is None or body.artifact_version > artifact.latest_version:
            raise AssistantError("NOT_FOUND", "产物或版本不存在", 404)
        producer = producing_message(rows, artifact.id, body.artifact_version)
        if producer is None:
            raise AssistantError("INVALID_REQUEST", "找不到产出这一版的那条消息，不能分享", 400)
        head, artifact_id, title = producer.id, artifact.id, artifact.title
    snapshot = store.walk(rows, head)
    runs = await store.get_query_runs(s, session.id, query_ids_in(snapshot))
    model_ids = models_in(snapshot, runs)
    table_ids = tables_in(snapshot, runs)
    scopes: dict[str, str | None] = {}
    tables: dict[str, str | None] = {}
    if model_ids or table_ids:
        try:
            scopes, tables = await platform.data_scope(
                principal, session.space_id, model_ids, table_ids
            )
        except AssistantError as exc:
            if exc.status == 404:
                raise AssistantError(
                    "FORBIDDEN", "你已经没有这个空间的权限，不能分享", 403
                ) from exc
            raise
    token = secrets.token_urlsafe(32)
    row = ShareRow(
        id=uuid.uuid4(),
        token_hash=hash_token(token),
        tenant_id=principal.tenant_id,
        author_id=principal.actor_id,
        author_name="" if body.hide_author else principal.display_name or principal.actor_id,
        hide_author=body.hide_author,
        title=title,
        session_id=session.id,
        space_id=session.space_id,
        kind=body.kind,
        head_message_id=head,
        artifact_id=artifact_id,
        artifact_version=body.artifact_version,
        model_ids=model_ids,
        author_scopes={m: scopes.get(m) for m in model_ids},
        table_ids=table_ids,
        author_table_scopes={t: tables.get(t) for t in table_ids},
        created_at=datetime.now(timezone.utc),
    )
    s.add(row)
    await s.flush()
    await config_store.audit(
        s, principal, "share.create", str(row.id), {"kind": row.kind, "session_id": str(session.id)}
    )
    return row, token


async def list_for_session(s: AsyncSession, session_id: uuid.UUID) -> list[ShareRow]:
    rows = await s.scalars(
        select(ShareRow)
        .where(ShareRow.session_id == session_id)
        .order_by(ShareRow.created_at.desc())
    )
    return list(rows)


async def revoke(s: AsyncSession, principal: Principal, share_id: uuid.UUID) -> None:

    row = await s.scalar(
        select(ShareRow).where(
            ShareRow.id == share_id,
            ShareRow.tenant_id == principal.tenant_id,
            ShareRow.author_id == principal.actor_id,
        )
    )
    if row is None:
        raise AssistantError("NOT_FOUND", "分享不存在", 404)
    if row.revoked_at is None:
        row.revoked_at = datetime.now(timezone.utc)
        await s.flush()
        await config_store.audit(
            s,
            principal,
            "share.revoke",
            str(row.id),
            {"kind": row.kind, "session_id": str(row.session_id)},
        )


class Opened:
    def __init__(self, share: ShareRow, rows: dict[uuid.UUID, MessageRow], show_text: bool) -> None:
        self.share = share
        self.branch = store.walk(rows, share.head_message_id)
        self.show_text = show_text


async def open_share(
    s: AsyncSession, platform: PlatformClient, principal: Principal, token: str
) -> Opened:
    share = await s.scalar(select(ShareRow).where(ShareRow.token_hash == hash_token(token)))
    if share is None or share.revoked_at is not None or share.tenant_id != principal.tenant_id:
        raise gone()
    session = await s.get(SessionRow, share.session_id)
    if session is None or session.hidden_at is not None:
        raise gone()
    rows = await store.messages_by_id(s, share.session_id)

    snapshot = store.walk(rows, share.head_message_id)
    runs = await store.get_query_runs(s, share.session_id, query_ids_in(snapshot))
    model_ids = list(dict.fromkeys([*share.model_ids, *models_in(snapshot, runs)]))
    table_ids = list(dict.fromkeys([*(share.table_ids or []), *tables_in(snapshot, runs)]))
    show_text = True
    try:
        if model_ids or table_ids:
            mine, my_tables = await platform.data_scope(
                principal, share.space_id, model_ids, table_ids
            )

            show_text = same_scope(model_ids, mine, share.author_scopes or {}) and same_scope(
                table_ids, my_tables, share.author_table_scopes or {}
            )
        else:
            await platform.require_space(principal, share.space_id)
    except AssistantError as exc:
        if exc.status == 404:
            raise gone() from exc
        raise
    return Opened(share, rows, show_text)


async def count_open(s: AsyncSession, share_id: uuid.UUID) -> None:
    await s.execute(
        update(ShareRow)
        .where(ShareRow.id == share_id)
        .values(open_count=ShareRow.open_count + 1, last_opened_at=datetime.now(timezone.utc))
    )
