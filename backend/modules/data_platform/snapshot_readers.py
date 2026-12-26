from __future__ import annotations

import hashlib
import secrets

from sqlalchemy import Engine, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from core.crypto import get_cipher
from db.models import TenantSnapshotReader


def _digest(tenant_id: str) -> str:
    return hashlib.sha256(tenant_id.encode()).hexdigest()


def data_source(tenant_id: str) -> str:
    return "tenant_" + _digest(tenant_id)[:16]


def role_name(tenant_id: str) -> str:
    return "cube_reader_" + _digest(tenant_id)[:12]


def reader_role(session: Session, tenant_id: str, default: str) -> str | None:

    if tenant_id == "default":
        return default
    return session.scalar(
        select(TenantSnapshotReader.role).where(TenantSnapshotReader.tenant_id == tenant_id)
    )


def credentials(session: Session, name: str) -> tuple[str, str] | None:

    row = session.scalar(
        select(TenantSnapshotReader).where(TenantSnapshotReader.data_source == name)
    )
    return (row.role, get_cipher().decrypt(row.password_enc)) if row is not None else None


def provision(admin: Engine, session: Session, tenant_id: str) -> str:

    if tenant_id == "default":
        raise ValueError("默认租户用 CUBE_SNAPSHOT_READER，不另开角色")
    role = role_name(tenant_id)
    password = secrets.token_urlsafe(32)
    quoted = f'"{role}"'
    with admin.begin() as connection:
        exists = connection.execute(
            text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": role}
        ).scalar()
        verb = "ALTER" if exists else "CREATE"
        connection.execute(text(f"{verb} ROLE {quoted} LOGIN PASSWORD '{password}'"))
        database = connection.execute(text("SELECT current_database()")).scalar_one()
        connection.execute(text(f'GRANT CONNECT ON DATABASE "{database}" TO {quoted}'))
        connection.execute(text(f"ALTER ROLE {quoted} SET default_transaction_read_only = on"))
        connection.execute(text(f"ALTER ROLE {quoted} SET statement_timeout = '60s'"))
    session.execute(
        insert(TenantSnapshotReader)
        .values(
            tenant_id=tenant_id,
            role=role,
            data_source=data_source(tenant_id),
            password_enc=get_cipher().encrypt(password),
        )
        .on_conflict_do_update(
            index_elements=[TenantSnapshotReader.tenant_id],
            set_={"password_enc": get_cipher().encrypt(password)},
        )
    )
    return role
