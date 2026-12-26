from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI
from sqlalchemy import Table, bindparam, delete, func, insert, select, text, update
from sqlalchemy.engine import URL, make_url
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from shuzi_assistant import config_store
from shuzi_assistant.auth import Principal
from shuzi_assistant.db import Database
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.migrate import upgrade_database
from shuzi_assistant.models import Base, ConnectionRow
from shuzi_assistant.secrets import mask_url

log = logging.getLogger(__name__)

BATCH = 1000

SMALL_BATCH = {"attachment": 4}


def batch_for(table: Table) -> int:
    return SMALL_BATCH.get(table.name, BATCH)


CONNECT_TIMEOUT = 5
SYSTEM_LABEL = "系统数据库"


def copied_tables() -> list[Table]:

    return [t for t in Base.metadata.sorted_tables if t.name != "connection"]


def normalize_url(raw: str) -> URL:

    try:
        url = make_url(raw.strip())
    except Exception as exc:
        raise AssistantError("INVALID_URL", "数据库地址格式不对", 422) from exc
    if url.get_backend_name() != "postgresql":
        raise AssistantError("INVALID_URL", "只支持 PostgreSQL 数据库", 422)
    if not url.host or not url.database:
        raise AssistantError("INVALID_URL", "数据库地址要包含主机和库名", 422)
    return url.set(drivername="postgresql+psycopg")


def _same_database(a: URL, b: URL) -> bool:
    return (a.host, a.port or 5432, a.database) == (b.host, b.port or 5432, b.database)


_SQLSTATE_TEXT = {
    "28P01": "账号或口令不正确",
    "28000": "账号没有权限连接这个库",
    "3D000": "目标库不存在",
    "42501": "账号没有在目标库建表或 schema 的权限",
    "53300": "目标库的连接数已满",
}


def describe_error(exc: BaseException) -> str:

    root: Any = getattr(exc, "orig", exc)
    code = getattr(root, "sqlstate", None) or getattr(getattr(root, "diag", None), "sqlstate", None)
    if code in _SQLSTATE_TEXT:
        return _SQLSTATE_TEXT[code]
    if isinstance(code, str) and code.startswith("23"):
        return "目标库拒绝写入某些行（违反约束）"
    if isinstance(exc, (OSError, asyncio.TimeoutError)) or code is None:
        return "连不上目标数据库（检查地址、端口、网络和账号）"
    return "目标数据库返回了错误"


@dataclass
class TargetInfo:
    ok: bool
    server_version: str
    schema_state: str
    tables: list[tuple[str, int]]
    message: str


async def present_tables(conn: AsyncConnection) -> set[str]:
    rows = await conn.execute(
        text("select table_name from information_schema.tables where table_schema = 'assistant'")
    )
    return {r[0] for r in rows}


async def table_counts(conn: AsyncConnection) -> list[tuple[str, int]]:

    present = await present_tables(conn)
    out: list[tuple[str, int]] = []
    for table in copied_tables():
        count = 0
        if table.name in present:
            count = (await conn.execute(select(func.count()).select_from(table))).scalar_one()
        out.append((table.name, int(count)))
    return out


def _engine(url: URL) -> AsyncEngine:
    return create_async_engine(
        url, poolclass=NullPool, connect_args={"connect_timeout": CONNECT_TIMEOUT}
    )


async def inspect_target(url: URL) -> TargetInfo:
    engine = _engine(url)
    try:
        async with engine.connect() as conn:
            version = str((await conn.execute(text("select version()"))).scalar())
            exists = bool(await present_tables(conn) & {t.name for t in copied_tables()})
            tables = await table_counts(conn)
            if not exists:
                can_create = (
                    await conn.execute(
                        text(
                            "select has_database_privilege("
                            "current_user, current_database(), 'CREATE')"
                        )
                    )
                ).scalar()
                if not can_create:
                    return TargetInfo(
                        False, version, "absent", tables, "这个账号没有在目标库建 schema 的权限"
                    )
                return TargetInfo(
                    True, version, "absent", tables, "目标库里还没有助手的表，迁移时会创建"
                )
            has_data = any(rows for _, rows in tables)
            message = (
                "目标库里已有助手数据，迁移要先覆盖它"
                if has_data
                else "目标库里有助手的表，没有数据"
            )
            return TargetInfo(True, version, "has_data" if has_data else "empty", tables, message)
    except Exception as exc:
        return TargetInfo(False, "", "absent", [], describe_error(exc))
    finally:
        await engine.dispose()


async def copy_table(
    source: AsyncConnection, target: AsyncConnection, table: Table, batch: int
) -> int:

    pk = [c.name for c in table.primary_key.columns]
    self_refs = [fk.parent.name for fk in table.foreign_keys if fk.column.table is table]
    assert not self_refs or len(pk) == 1, f"{table.name}: 自引用外键的表要求单列主键"
    deferred: list[dict[str, Any]] = []
    copied = 0
    result = await source.stream(select(table).order_by(*table.primary_key.columns))
    async for part in result.partitions(batch):
        rows = [dict(r._mapping) for r in part]
        for row in rows:
            for column in self_refs:
                if row[column] is not None:
                    deferred.append({"b_pk": row[pk[0]], "b_val": row[column], "column": column})
                    row[column] = None
        await target.execute(insert(table), rows)
        copied += len(rows)
    for column in self_refs:
        pending = [
            {"b_pk": d["b_pk"], "b_val": d["b_val"]} for d in deferred if d["column"] == column
        ]
        if pending:
            stmt = (
                update(table)
                .where(table.c[pk[0]] == bindparam("b_pk"))
                .values({column: bindparam("b_val")})
            )
            for start in range(0, len(pending), batch):
                await target.execute(stmt, pending[start : start + batch])
    return copied


def _summary(tables: list[tuple[str, int]]) -> str:
    names = {"session": "会话", "message": "消息", "artifact": "产物"}
    shown = [f"{names[n]} {rows} 个" for n, rows in tables if n in names and rows]
    return "、".join(shown) or "一些配置"


@asynccontextmanager
async def pointer_session(db: Database) -> AsyncIterator[AsyncSession]:

    if db.kind == "system":
        async with db.session() as s:
            yield s
        return
    boot = Database(db.bootstrap_url)
    try:
        async with boot.session() as s:
            yield s
    finally:
        await boot.dispose()


async def _write_pointer(db: Database, actor: str, **values: Any) -> None:
    async with pointer_session(db) as s:
        row = await s.get(ConnectionRow, 1)
        if row is None:
            row = ConnectionRow(id=1, target_label="", updated_by=actor)
            s.add(row)
        for key, value in values.items():
            setattr(row, key, value)
        row.updated_by, row.updated_at = actor, datetime.now(timezone.utc)


@dataclass
class MigrationResult:
    kind: str
    label: str
    tables: list[tuple[str, int]]
    migrated_at: datetime


async def run_migration(
    app: FastAPI, principal: Principal, raw_url: str | None, overwrite: bool
) -> MigrationResult:

    state = app.state
    db: Database = state.db
    gate = state.maintenance
    settings = state.settings

    if raw_url is None:
        if db.kind == "system":
            raise AssistantError("SAME_DATABASE", "已经在使用系统数据库", 409)
        target = make_url(db.bootstrap_url)
        token: str | None = None
        kind, label = "system", SYSTEM_LABEL
    else:
        target = normalize_url(raw_url)
        if _same_database(target, make_url(db.url)):
            raise AssistantError("SAME_DATABASE", "目标就是当前正在使用的数据库", 409)
        token = state.cipher.encrypt(target.render_as_string(hide_password=False))
        await state.platform.check_db_host(principal.token, target.host or "", target.port or 5432)
        kind, label = "external", mask_url(target.render_as_string(hide_password=False))

    if gate.active:
        raise AssistantError("MIGRATION_RUNNING", "已经有一个迁移在进行", 409)
    gate.active = True
    old_url, old_kind = db.url, db.kind
    target_string = target.render_as_string(hide_password=False)
    switched = False
    try:
        if not await gate.drained(settings.migrate_wait_seconds):
            raise AssistantError("MIGRATION_BUSY", "还有回答正在生成，请稍后再试", 409)
        await _write_pointer(db, principal.actor_id, state="migrating")
        await asyncio.to_thread(upgrade_database, target_string)
        tables = await _copy_all(db, target, overwrite)
        await db.switch(target_string, kind=kind, verify=True)
        switched = True
        migrated_at = datetime.now(timezone.utc)
        await _write_pointer(
            db,
            principal.actor_id,
            target_url_enc=token,
            target_label=label if kind == "external" else "",
            state="idle",
            migrated_at=migrated_at,
            last_error=None,
        )
        await _audit(db, principal, kind, label, tables)
        return MigrationResult(kind, label, tables, migrated_at)
    except BaseException as exc:
        if switched:
            await db.switch(old_url, kind=old_kind)
        message = exc.message if isinstance(exc, AssistantError) else describe_error(exc)

        failed = not isinstance(exc, AssistantError) or exc.code == "MIGRATION_FAILED"
        await _record_failure(db, principal.actor_id, message if failed else None)
        if isinstance(exc, AssistantError):
            raise

        log.error("库地址迁移失败：%s（%s）", message, type(exc).__name__)
        raise AssistantError(
            "MIGRATION_FAILED", f"迁移失败：{message}，已回滚，仍在使用原来的库", 500
        ) from exc
    finally:
        gate.active = False


async def _copy_all(db: Database, target: URL, overwrite: bool) -> list[tuple[str, int]]:
    target_engine = _engine(target)
    try:
        async with target_engine.begin() as tconn:
            present = await table_counts(tconn)
            if any(rows for _, rows in present):
                if not overwrite:
                    raise AssistantError(
                        "TARGET_NOT_EMPTY",
                        f"目标库里已有助手数据（{_summary(present)}）。确认要覆盖就勾选「覆盖」后重试",
                        409,
                    )
                for table in reversed(copied_tables()):
                    await tconn.execute(delete(table))
            async with db.engine.connect() as sconn:
                await sconn.execution_options(
                    isolation_level="REPEATABLE READ", postgresql_readonly=True
                )
                expected = await table_counts(sconn)
                for table in copied_tables():
                    await copy_table(sconn, tconn, table, batch_for(table))
            actual = await table_counts(tconn)
            for (name, want), (_, got) in zip(expected, actual, strict=True):
                if want != got:
                    raise AssistantError(
                        "MIGRATION_FAILED",
                        f"复制后行数对不上（{name}：原库 {want} 行，目标库 {got} 行），已回滚",
                        500,
                    )
            return actual
    finally:
        await target_engine.dispose()


async def _audit(
    db: Database, principal: Principal, kind: str, label: str, tables: list[tuple[str, int]]
) -> None:

    try:
        async with db.session() as s:
            await config_store.audit(
                s,
                principal,
                "database.migrate",
                target=kind,
                detail={"label": label, "rows": dict(tables)},
            )
    except Exception:
        log.exception("迁移成功，但配置审计没写进新库")


async def _record_failure(db: Database, actor: str, message: str | None) -> None:

    try:
        extra = {"last_error": message} if message else {}
        await _write_pointer(db, actor, state="idle", **extra)
    except Exception:
        log.exception("无法把迁移失败写进指针")


@dataclass
class Status:
    schema_version: str | None
    tables: list[tuple[str, int]]
    pointer: ConnectionRow | None


async def read_status(app: FastAPI) -> Status:

    db: Database = app.state.db
    async with db.session() as s:
        conn = await s.connection()
        tables = await table_counts(conn)
        version = (
            await conn.execute(text("select version_num from assistant.alembic_version"))
        ).scalar()
    async with pointer_session(db) as s:
        pointer = await s.get(ConnectionRow, 1)
        if pointer is not None:
            s.expunge(pointer)
    return Status(str(version) if version else None, tables, pointer)
