from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.ai_agent import AiUsageRow
from db.models import AiUsageDaily, AppUser


def _today() -> date:
    return datetime.now(timezone.utc).date()


def record(
    session: Session,
    *,
    tenant_id: str,
    actor_id: str,
    model: str,
    input_tokens: int,
    cache_read_tokens: int,
    cache_write_tokens: int,
    output_tokens: int,
    estimated: bool,
) -> None:

    stmt = insert(AiUsageDaily).values(
        tenant_id=tenant_id,
        actor_id=actor_id,
        day=_today(),
        model=model,
        input_tokens=input_tokens,
        cache_read_tokens=cache_read_tokens,
        cache_write_tokens=cache_write_tokens,
        output_tokens=output_tokens,
        requests=1,
        estimated_requests=1 if estimated else 0,
    )
    table = AiUsageDaily.__table__.c
    stmt = stmt.on_conflict_do_update(
        index_elements=[table.tenant_id, table.actor_id, table.day, table.model],
        set_={
            "input_tokens": table.input_tokens + stmt.excluded.input_tokens,
            "cache_read_tokens": table.cache_read_tokens + stmt.excluded.cache_read_tokens,
            "cache_write_tokens": table.cache_write_tokens + stmt.excluded.cache_write_tokens,
            "output_tokens": table.output_tokens + stmt.excluded.output_tokens,
            "requests": table.requests + 1,
            "estimated_requests": table.estimated_requests + stmt.excluded.estimated_requests,
        },
    )
    session.execute(stmt)


RESERVED = "~reserved"


def _reserved(session: Session, tenant_id: str, actor_id: str, day: date, tokens: int) -> None:
    stmt = insert(AiUsageDaily).values(
        tenant_id=tenant_id, actor_id=actor_id, day=day, model=RESERVED, input_tokens=tokens
    )
    table = AiUsageDaily.__table__.c
    session.execute(
        stmt.on_conflict_do_update(
            index_elements=[table.tenant_id, table.actor_id, table.day, table.model],
            set_={"input_tokens": table.input_tokens + stmt.excluded.input_tokens},
        )
    )


def reserve(
    session: Session, *, tenant_id: str, actor_id: str, limit: int, tokens: int
) -> date | None:

    session.execute(
        select(func.pg_advisory_xact_lock(func.hashtext(f"llm-quota:{tenant_id}:{actor_id}")))
    )
    if used_today(session, tenant_id=tenant_id, actor_id=actor_id) >= limit:
        return None
    day = _today()
    _reserved(session, tenant_id, actor_id, day, tokens)
    return day


SIGNUP_TOTAL = "~signup"


def reserve_total(session: Session, *, day: date, limit: int, tokens: int) -> bool:

    t = AiUsageDaily.__table__.c
    stmt = insert(AiUsageDaily).values(
        tenant_id=SIGNUP_TOTAL, actor_id=SIGNUP_TOTAL, day=day, model=RESERVED, input_tokens=tokens
    )
    upsert = stmt.on_conflict_do_update(
        index_elements=[t.tenant_id, t.actor_id, t.day, t.model],
        set_={"input_tokens": t.input_tokens + stmt.excluded.input_tokens},
        where=t.input_tokens < limit,
    )
    return session.execute(upsert.returning(t.day)).first() is not None


def release(
    session: Session,
    *,
    tenant_id: str,
    actor_id: str,
    day: date,
    tokens: int,
    total_actual: int | None = None,
) -> None:

    _reserved(session, tenant_id, actor_id, day, -tokens)
    if total_actual is not None:
        _reserved(session, SIGNUP_TOTAL, SIGNUP_TOTAL, day, -tokens)
        _reserved(session, SIGNUP_TOTAL, SIGNUP_TOTAL, _today(), total_actual)


def tenant_used_today(session: Session, *, tenant_id: str) -> int:

    total = session.scalar(
        select(func.coalesce(func.sum(AiUsageDaily.input_tokens + AiUsageDaily.output_tokens), 0))
        .where(AiUsageDaily.tenant_id == tenant_id)
        .where(AiUsageDaily.day == _today())
    )
    return int(total or 0)


def used_today(session: Session, *, tenant_id: str, actor_id: str) -> int:

    total = session.scalar(
        select(func.coalesce(func.sum(AiUsageDaily.input_tokens + AiUsageDaily.output_tokens), 0))
        .where(AiUsageDaily.tenant_id == tenant_id)
        .where(AiUsageDaily.actor_id == actor_id)
        .where(AiUsageDaily.day == _today())
    )
    return int(total or 0)


def tenants_used_today(session: Session, tenant_ids: list[str]) -> dict[str, int]:

    if not tenant_ids:
        return {}
    found = session.execute(
        select(
            AiUsageDaily.tenant_id,
            func.sum(AiUsageDaily.input_tokens + AiUsageDaily.output_tokens),
        )
        .where(AiUsageDaily.tenant_id.in_(tenant_ids), AiUsageDaily.day == _today())
        .group_by(AiUsageDaily.tenant_id)
    ).all()
    return {tenant: int(total or 0) for tenant, total in found}


def report(
    session: Session,
    *,
    tenant_id: str | None,
    since: date,
    until: date,
    group_by: Literal["user", "day", "model", "tenant"],
) -> list[AiUsageRow]:

    if (group_by == "tenant") != (tenant_id is None):
        raise ValueError("按租户汇总不限定租户；其余分组必须限定租户")
    column = {
        "user": AiUsageDaily.actor_id,
        "day": AiUsageDaily.day,
        "model": AiUsageDaily.model,
        "tenant": AiUsageDaily.tenant_id,
    }[group_by]
    total = func.sum(AiUsageDaily.input_tokens + AiUsageDaily.output_tokens)
    stmt = (
        select(
            column.label("key"),
            func.sum(AiUsageDaily.input_tokens),
            func.sum(AiUsageDaily.cache_read_tokens),
            func.sum(AiUsageDaily.cache_write_tokens),
            func.sum(AiUsageDaily.output_tokens),
            func.sum(AiUsageDaily.requests),
            func.sum(AiUsageDaily.estimated_requests),
        )
        .where(AiUsageDaily.day >= since, AiUsageDaily.day <= until)
        .where(AiUsageDaily.model != RESERVED)
        .group_by(column)
        .order_by(column.asc() if group_by == "day" else total.desc(), column)
    )
    if tenant_id is not None:
        stmt = stmt.where(AiUsageDaily.tenant_id == tenant_id)
    found = session.execute(stmt).all()
    labels: dict[str, str] = {}
    if group_by == "user" and found:
        users = session.execute(
            select(AppUser.id, AppUser.display_name, AppUser.code).where(
                AppUser.tenant_id == tenant_id, AppUser.id.in_([str(r[0]) for r in found])
            )
        )
        labels = {uid: name or code or uid for uid, name, code in users}
    return [
        AiUsageRow(
            key=str(key),
            label=labels.get(str(key), str(key)),
            input_tokens=int(i or 0),
            cache_read_tokens=int(cr or 0),
            cache_write_tokens=int(cw or 0),
            output_tokens=int(o or 0),
            requests=int(req or 0),
            estimated_requests=int(est or 0),
        )
        for key, i, cr, cw, o, req, est in found
    ]
