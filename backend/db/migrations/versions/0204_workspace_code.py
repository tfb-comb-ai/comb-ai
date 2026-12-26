from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable
from itertools import count

import sqlalchemy as sa
from alembic import context, op

revision = "0204_workspace_code"
down_revision = "0203_drop_storage_targets"
branch_labels = None
depends_on = None

_PATTERN = re.compile(r"^[a-z][a-z0-9]{1,11}$")
_MAX = 12

_DEFAULT = "'s' || substr(md5(random()::text), 1, 10)"


def _normalize(text_in: str, lead: str) -> str:
    kept = re.sub(r"[^a-z0-9]", "", (text_in or "").lower())
    if kept[:1].isdigit():
        kept = lead + kept
    kept = kept[:_MAX]
    return kept if len(kept) >= 2 else ""


def _sha6(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()[:6]


def assign(rows: Iterable[tuple[str, str, str, str, str]]) -> dict[str, str]:

    taken: set[str] = set()
    out: dict[str, str] = {}
    for identifier, kind, name, owner_id, login in rows:
        if kind == "personal":
            base, fallback = _normalize(login, "u"), "u" + _sha6(owner_id)
        else:
            base, fallback = _normalize(name, "s"), "s" + _sha6(identifier)
        stem = base if _PATTERN.match(base) else fallback
        code = stem
        if code in taken:
            for n in count(2):
                code = stem[: _MAX - len(str(n))] + str(n)
                if code not in taken:
                    break
        taken.add(code)
        out[identifier] = code
    return out


def _tenant_rows(bind: sa.engine.Connection) -> dict[str, list[tuple[str, str, str, str, str]]]:

    rows = bind.execute(
        sa.text(
            "SELECT w.tenant_id, w.id, w.kind, w.name, w.owner_id, COALESCE(u.code, '') "
            "FROM workspace w "
            "LEFT JOIN app_user u ON w.kind = 'personal' AND u.id = w.owner_id "
            "AND u.tenant_id = w.tenant_id "
            "ORDER BY w.tenant_id, w.created_at, w.id"
        )
    ).all()
    tenants: dict[str, list[tuple[str, str, str, str, str]]] = {}
    for tenant, identifier, kind, name, owner, login in rows:
        tenants.setdefault(tenant, []).append((identifier, kind, name, owner, login))
    return tenants


def _backfill(bind: sa.engine.Connection) -> None:
    for tenant_rows in _tenant_rows(bind).values():
        for identifier, code in assign(tenant_rows).items():
            bind.execute(
                sa.text("UPDATE workspace SET code = :code WHERE id = :id"),
                {"code": code, "id": identifier},
            )


def upgrade() -> None:
    op.add_column("workspace", sa.Column("code", sa.String(12), nullable=True))
    if not context.is_offline_mode():
        _backfill(op.get_bind())

    op.execute(
        "UPDATE workspace SET code = CASE WHEN kind = 'personal' "
        "THEN 'u' || substr(encode(sha256(convert_to(owner_id, 'UTF8')), 'hex'), 1, 6) "
        "ELSE 's' || substr(encode(sha256(convert_to(id, 'UTF8')), 'hex'), 1, 6) END "
        "WHERE code IS NULL"
    )
    op.alter_column("workspace", "code", nullable=False, server_default=sa.text(_DEFAULT))
    op.create_index("uq_workspace_tenant_code", "workspace", ["tenant_id", "code"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_workspace_tenant_code", table_name="workspace")
    op.drop_column("workspace", "code")
