from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.engine import Connection

SCHEMA = "assistant"

INDEXES = (
    ("ix_session_title_trgm", "session", "title"),
    ("ix_message_search_trgm", "message", "search_text"),
)


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def opclass(schema: str) -> str:
    return f"{_quote(schema)}.gin_trgm_ops"


def trgm_schema(conn: Connection) -> str | None:

    row = conn.execute(
        text(
            "select n.nspname, has_schema_privilege(n.nspname, 'USAGE') "
            "from pg_extension e join pg_namespace n on n.oid = e.extnamespace "
            "where e.extname = 'pg_trgm'"
        )
    ).first()
    return row[0] if row is not None and row[1] else None


def _try_create_extension(conn: Connection) -> None:

    savepoint = conn.begin_nested()
    try:
        conn.execute(text(f"CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA {_quote(SCHEMA)}"))
    except Exception:  # noqa: BLE001
        savepoint.rollback()
    else:
        savepoint.commit()


def _drop_wrong_kind(conn: Connection) -> None:

    for name, _, _ in INDEXES:
        kind = conn.execute(
            text(
                "select am.amname from pg_class c join pg_namespace n on n.oid = c.relnamespace "
                "join pg_am am on am.oid = c.relam where n.nspname = :schema and c.relname = :name"
            ),
            {"schema": SCHEMA, "name": name},
        ).scalar()
        if kind is not None and kind != "gin":
            savepoint = conn.begin_nested()
            try:
                conn.execute(text(f"DROP INDEX {_quote(SCHEMA)}.{_quote(name)}"))
                savepoint.commit()
            except Exception:  # noqa: BLE001
                savepoint.rollback()
                print(  # noqa: T201
                    f"  ⚠️ 索引 {SCHEMA}.{name} 不是 GIN（是 {kind}），超过约 8KB 的消息会存不进去；"
                    f"当前账号删不掉它，请管理员执行 DROP INDEX {SCHEMA}.{name}"
                )


def ensure_search_indexes(conn: Connection) -> bool:

    _drop_wrong_kind(conn)
    schema = trgm_schema(conn)
    if schema is None:
        _try_create_extension(conn)
        schema = trgm_schema(conn)
    if schema is None:
        return False
    for name, table, column in INDEXES:
        conn.execute(
            text(
                f"CREATE INDEX IF NOT EXISTS {_quote(name)} ON {_quote(SCHEMA)}.{_quote(table)} "
                f"USING gin ({_quote(column)} {opclass(schema)})"
            )
        )
    return True
