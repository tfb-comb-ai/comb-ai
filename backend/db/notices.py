from __future__ import annotations

import uuid
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from datetime import datetime
from typing import Any, cast

import structlog
from sqlalchemy import DateTime, Index, String, Table, Text, func, select, text
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.orm import Mapped, Session, mapped_column

from core.error_text import redact
from db.models import Base, DatasetCollection, TableAsset

logger = structlog.get_logger(__name__)

DETAIL = 300


class Notice(Base):
    __tablename__ = "notice"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), nullable=False)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)

    event_key: Mapped[str] = mapped_column(String(200), nullable=False)

    space_id: Mapped[str | None] = mapped_column(String(36))

    source: Mapped[str] = mapped_column(String(16), nullable=False)
    ref_id: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False, default="", server_default="")

    resources: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    actor: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    detail: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index("uq_notice_event", "tenant_id", "user_id", "event_key", unique=True),
        Index("ix_notice_user", "tenant_id", "user_id", "created_at"),
        Index("ix_notice_created", "created_at"),
    )


NOTICES = cast(Table, Notice.__table__)


@contextmanager
def best_effort(session: Session, **about: str) -> Iterator[None]:

    session.flush()
    try:
        with session.begin_nested():
            yield
    except Exception:  # noqa: BLE001
        logger.exception("notice_failed", **about)


def add(
    session: Session,
    *,
    tenant_id: str,
    users: Iterable[str],
    kind: str,
    event_key: str,
    space_id: str | None,
    source: str,
    ref_id: str,
    title: str = "",
    resources: Iterable[Any] = (),
    actor: str = "",
    detail: str = "",
) -> None:

    rows = [
        {
            "id": str(uuid.uuid4()),
            "tenant_id": tenant_id,
            "user_id": user,
            "kind": kind,
            "event_key": event_key,
            "space_id": space_id,
            "source": source,
            "ref_id": ref_id,
            "title": redact(title)[:200],
            "resources": [
                {"kind": str(r["kind"]), "code": str(r["code"])}
                for r in resources
                if isinstance(r, dict) and not r.get("follow")
            ],
            "actor": actor,
            "detail": redact(detail)[:DETAIL],
        }
        for user in sorted({u for u in users if u and u != actor})
    ]
    if rows:
        session.execute(insert(NOTICES).values(rows).on_conflict_do_nothing())


def _names(
    session: Session, space_id: str | None, keys: list[tuple[str, str]]
) -> dict[tuple[str, str], str]:

    datasets, tables = (cast(Table, m.__table__) for m in (DatasetCollection, TableAsset))
    out: dict[tuple[str, str], str] = {}
    sources: list[tuple[str, Table, Any]] = [
        ("dataset", datasets, func.jsonb_extract_path_text(datasets.c.draft, "name")),
        ("table", tables, tables.c.name),
    ]
    for kind, table, name in sources:
        codes = [code for k, code in keys if k == kind]
        if not codes or space_id is None:
            continue

        code = func.regexp_replace(table.c.id, "__[0-9a-f]{8}$", "")
        rows = session.execute(
            select(code, name).where(
                table.c.space_id == space_id,
                table.c.environment_id.is_(None),
                code.in_(codes),
            )
        )
        out.update({(kind, c): n for c, n in rows if n})
    return out


def add_for_seeds(
    session: Session,
    seeds: Sequence[Any],
    *,
    kind: str,
    event_key: str,
    ref_id: str,
    users: Iterable[str] = (),
    detail: str = "",
) -> None:

    from db.code_models import CodeRepo

    seeds = [seed for seed in seeds if not seed.copy_from]
    if not seeds:
        return
    repos = cast(Table, CodeRepo.__table__)
    keys = sorted({(seed.kind, seed.code) for seed in seeds})
    space_id = session.scalar(select(repos.c.space_id).where(repos.c.id == seeds[0].repo_id))
    names = _names(session, space_id, keys)
    add(
        session,
        tenant_id=seeds[0].tenant_id,
        users={*users, *((s.created_by for s in seeds) if kind == "data_applied" else ())},
        kind=kind,
        event_key=event_key,
        space_id=space_id,
        source="data",
        ref_id=ref_id,
        title="、".join(names.get(key) or key[1] for key in keys),
        resources=[{"kind": k, "code": c} for k, c in keys],
        detail=detail,
    )
