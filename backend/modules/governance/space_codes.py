from __future__ import annotations

import hashlib
import re
from itertools import count

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from db.space_models import Space
from modules.governance import codes

PATTERN = re.compile(r"^[a-z][a-z0-9]{1,11}$")
MAX = 12


def normalize(text_in: str, *, lead: str) -> str:

    kept = re.sub(r"[^a-z0-9]", "", (text_in or "").lower())
    if kept[:1].isdigit():
        kept = lead + kept
    kept = kept[:MAX]
    return kept if len(kept) >= 2 else ""


def taken(session: Session, tenant_id: str, code: str) -> bool:

    return bool(
        session.scalar(select(exists().where(Space.tenant_id == tenant_id, Space.code == code)))
    )


def allocate(session: Session, tenant_id: str, base: str, *, fallback: str) -> str:

    stem = base if PATTERN.match(base) else fallback
    if not taken(session, tenant_id, stem):
        return stem
    for n in count(2):
        candidate = stem[: MAX - len(str(n))] + str(n)
        if not taken(session, tenant_id, candidate):
            return candidate
    raise AssertionError("unreachable")


def for_team(session: Session, tenant_id: str, name: str) -> str:
    return codes.make(
        codes.SPACE_PREFIX,
        name,
        lambda code: taken(session, tenant_id, code),
        limit=codes.SPACE_MAX,
    )


def for_personal(session: Session, tenant_id: str, login_code: str, actor_id: str) -> str:
    return allocate(
        session,
        tenant_id,
        normalize(login_code, lead="u"),
        fallback="u" + hashlib.sha256(actor_id.encode()).hexdigest()[:6],
    )
