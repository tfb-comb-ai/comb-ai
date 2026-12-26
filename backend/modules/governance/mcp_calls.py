from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import Select, and_, func, or_, select, true
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError, NotFoundError
from contracts.mcp_calls import (
    McpCallDetail,
    McpCallEntry,
    McpCallPage,
    McpCallScope,
    McpCallStat,
    McpCallSummary,
)
from db.models import AppUser, McpCallLog, SemanticModel, SystemTimezone
from db.models import McpCallDetail as DetailRow
from db.space_models import Space
from modules.governance import authorization
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal

PAGE = 50
MAX_DAYS = 366
STATUSES = ("ok", "empty", "error", "timeout")


def managed_spaces(session: Session, principal: Principal) -> set[str]:

    if principal.actor_type != "user":
        return set()
    out: set[str] = set()
    for sid in reachable_ids(session, principal):
        space = session.get(Space, sid)
        if space is not None and (
            authorization.acts_as_owner(principal, space)
            or "space.manage" in authorization.effective_actions(session, principal, space)
        ):
            out.add(sid)
    return out


def visibility(
    session: Session, principal: Principal, *, only_mine: bool = False
) -> tuple[McpCallScope, Any]:

    table = McpCallLog.__table__
    tenant = table.c.tenant_id == principal.tenant_id
    mine = and_(table.c.actor_type == principal.actor_type, table.c.actor_id == principal.actor_id)
    if only_mine:
        return "self", and_(tenant, mine)
    if principal.actor_type == "user" and principal.is_admin:
        return "tenant", tenant
    spaces = managed_spaces(session, principal)
    if not spaces:
        return "self", and_(tenant, mine)

    theirs = and_(table.c.model_id.is_not(None), table.c.space_id.in_(sorted(spaces)))
    return "spaces", and_(tenant, or_(mine, theirs))


def _window(since: datetime | None, until: datetime | None) -> tuple[datetime, datetime]:
    end = until or datetime.now(timezone.utc)
    start = since or end - timedelta(days=30)
    if start > end:
        raise InvalidRequestError("开始时间不能晚于结束时间")
    if end - start > timedelta(days=MAX_DAYS):
        raise InvalidRequestError(f"区间最长 {MAX_DAYS} 天")
    return start, end


def _filtered(
    stmt: Select[Any],
    *,
    user: str | None,
    model: str | None,
    tool: str | None,
    status: str | None,
    space: str | None = None,
) -> Select[Any]:
    table = McpCallLog.__table__
    if space:
        stmt = stmt.where(table.c.space_id == space, table.c.model_id.is_not(None))
    if user:
        stmt = stmt.where(table.c.actor_id == user)
    if model:
        stmt = stmt.where(table.c.model_id == model)
    if tool:
        stmt = stmt.where(table.c.tool == tool)
    if status:
        if status not in STATUSES:
            raise InvalidRequestError(f"状态只能是 {'、'.join(STATUSES)}")
        stmt = stmt.where(table.c.status == status)
    return stmt


def _names(
    session: Session, principal: Principal, users: set[str], models: set[str]
) -> tuple[dict, dict]:
    tenant = principal.tenant_id
    people: dict[str, str] = {}
    if users:
        rows = session.execute(
            select(AppUser.id, AppUser.display_name, AppUser.code).where(
                AppUser.id.in_(users), AppUser.tenant_id == tenant
            )
        )
        people = {uid: name or code or "" for uid, name, code in rows}
    titles: dict[str, str] = {}
    if models:
        table = SemanticModel.__table__
        rows = session.execute(
            select(table.c.id, table.c.draft["name"].astext).where(
                table.c.id.in_(models), table.c.tenant_id == tenant
            )
        )

        titles = {
            mid: name or ""
            for mid, name in rows
            if principal.is_admin
            or authorization.has_resource(session, principal, "model", mid, include_recycled=True)
        }
    return people, titles


def calls(
    session: Session,
    principal: Principal,
    *,
    user: str | None = None,
    model: str | None = None,
    tool: str | None = None,
    status: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    before: int | None = None,
    limit: int = PAGE,
    mine: bool = False,
    space: str | None = None,
) -> McpCallPage:
    scope, where = visibility(session, principal, only_mine=mine)
    start, end = _window(since, until)
    table = McpCallLog.__table__
    stmt = select(table).where(where, table.c.occurred_at >= start, table.c.occurred_at <= end)
    stmt = _filtered(stmt, user=user, model=model, tool=tool, status=status, space=space)
    if before is not None:
        stmt = stmt.where(table.c.id < before)
    rows = session.execute(stmt.order_by(table.c.id.desc()).limit(limit + 1)).mappings().all()
    more = len(rows) > limit
    rows = rows[:limit]
    people, titles = _names(
        session,
        principal,
        {r["actor_id"] for r in rows if r["actor_type"] == "user"},
        {r["model_id"] for r in rows if r["model_id"]},
    )
    items = [
        McpCallEntry(
            **{k: r[k] for k in McpCallEntry.model_fields if k in r},
            actor_name=people.get(r["actor_id"], ""),
            model_name=titles.get(r["model_id"], "") if r["model_id"] else "",
        )
        for r in rows
    ]
    return McpCallPage(
        scope=scope, items=items, next_cursor=rows[-1]["id"] if more and rows else None
    )


def summary(
    session: Session,
    principal: Principal,
    *,
    group_by: str = "user",
    since: datetime | None = None,
    until: datetime | None = None,
    tool: str | None = None,
    model: str | None = None,
    user: str | None = None,
    mine: bool = False,
    space: str | None = None,
) -> McpCallSummary:
    scope, where = visibility(session, principal, only_mine=mine)
    start, end = _window(since, until)
    table = McpCallLog.__table__
    key: Any
    if group_by == "day":
        tz = session.get(SystemTimezone, 1)
        local = func.timezone(tz.timezone if tz else "Asia/Shanghai", table.c.occurred_at)
        key = func.to_char(local, "YYYY-MM-DD")
    else:
        key = {"user": table.c.actor_id, "model": table.c.model_id, "tool": table.c.tool}[group_by]
    errors = func.count().filter(table.c.status.in_(("error", "timeout")))
    stmt = select(
        key.label("key"),
        func.count().label("calls"),
        errors.label("errors"),
        func.percentile_disc(0.5).within_group(table.c.duration_ms).label("p50"),
        func.percentile_disc(0.9).within_group(table.c.duration_ms).label("p90"),
        func.max(table.c.occurred_at).label("last_at"),
    ).where(
        where,
        table.c.occurred_at >= start,
        table.c.occurred_at <= end,
        key.is_not(None) if group_by == "model" else true(),
    )
    stmt = _filtered(stmt, user=user, model=model, tool=tool, status=None, space=space)
    order = key.asc() if group_by == "day" else func.count().desc()
    rows = session.execute(stmt.group_by(key).order_by(order).limit(MAX_DAYS + 1)).all()
    people, titles = _names(
        session,
        principal,
        {r.key for r in rows} if group_by == "user" else set(),
        {r.key for r in rows} if group_by == "model" else set(),
    )
    labels = people if group_by == "user" else titles if group_by == "model" else {}
    return McpCallSummary(
        scope=scope,
        group_by=group_by,
        since=start,
        until=end,
        rows=[
            McpCallStat(
                key=r.key,
                label=labels.get(r.key, ""),
                calls=r.calls,
                errors=r.errors,
                p50_ms=int(r.p50 or 0),
                p90_ms=int(r.p90 or 0),
                last_at=r.last_at,
            )
            for r in rows
        ],
    )


def detail(
    session: Session, principal: Principal, call_id: int, *, mine: bool = False
) -> McpCallDetail:

    _, where = visibility(session, principal, only_mine=mine)
    table, extra = McpCallLog.__table__, DetailRow.__table__
    row = (
        session.execute(
            select(
                table,
                extra.c.arguments,
                extra.c.arguments_truncated,
                extra.c.result,
                extra.c.result_truncated,
            )
            .select_from(table.outerjoin(extra, extra.c.call_id == table.c.id))
            .where(where, table.c.id == call_id)
        )
        .mappings()
        .first()
    )
    if row is None:
        raise NotFoundError("调用记录不存在")
    people, titles = _names(
        session,
        principal,
        {row["actor_id"]} if row["actor_type"] == "user" else set(),
        {row["model_id"]} if row["model_id"] else set(),
    )
    return McpCallDetail(
        **{k: row[k] for k in McpCallDetail.model_fields if k in row and row[k] is not None},
        actor_name=people.get(row["actor_id"], ""),
        model_name=titles.get(row["model_id"], "") if row["model_id"] else "",
    )
