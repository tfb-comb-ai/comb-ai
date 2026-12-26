from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

import pymysql

from contracts.errors import UpstreamError

CONNECT_TIMEOUT = 3
READ_TIMEOUT = 10
_SCHEMA = re.compile(r"^p_[0-9a-f]{32}$")


_TABLES_SQL = (
    "SELECT t.table_name, t.created_at, t.is_ready, t.has_data, t.build_range_end, t.sealed, "
    "sum(CASE WHEN p.active THEN p.main_table_row_count ELSE 0 END) AS row_count "
    "FROM system.tables t "
    "LEFT JOIN system.indexes i ON i.table_id = t.id AND i.name = 'default' "
    "LEFT JOIN system.partitions p ON p.index_id = i.id "
    "WHERE t.table_schema = %s "
    "GROUP BY t.table_name, t.created_at, t.is_ready, t.has_data, t.build_range_end, t.sealed"
)


@dataclass(frozen=True)
class StoreTable:
    name: str
    created_at: str | None
    ready: bool
    has_data: bool
    build_range_end: str | None
    rows: int | None


class _Connection(pymysql.connections.Connection):
    def set_character_set(self, charset: str, collation: str | None = None) -> None:
        self.charset, self.encoding, self.collation = charset, "utf8", collation


def _flag(value: Any) -> bool:
    return value is True or str(value).lower() in ("true", "1")


def _text(value: Any) -> str | None:
    return None if value is None else str(value)


def _rows(value: Any) -> int | None:
    try:
        return None if value is None else int(value)
    except (TypeError, ValueError):
        return None


def address(url: str) -> tuple[str, int]:
    parts = urlsplit(url if "://" in url else f"mysql://{url}")
    if parts.scheme not in ("mysql", "cubestore") or not parts.hostname:
        raise UpstreamError("CUBESTORE_URL 要写成 mysql://主机:端口")
    return parts.hostname, parts.port or 3306


def tables(url: str, schema: str) -> list[StoreTable]:
    if not _SCHEMA.match(schema):
        raise ValueError(f"不是预聚合 schema：{schema}")
    host, port = address(url)
    try:
        connection = _Connection(
            host=host,
            port=port,
            user="shuzi",
            password="",
            connect_timeout=CONNECT_TIMEOUT,
            read_timeout=READ_TIMEOUT,
            write_timeout=READ_TIMEOUT,
            autocommit=True,
        )
    except pymysql.MySQLError as exc:
        raise UpstreamError(f"连不上 Cube Store（{host}:{port}）：{exc}") from exc
    try:
        with connection.cursor() as cursor:
            cursor.execute(_TABLES_SQL, (schema,))
            fetched = cursor.fetchall()
    except pymysql.MySQLError as exc:
        raise UpstreamError(f"读 Cube Store 系统表失败：{exc}") from exc
    finally:
        connection.close()
    return [
        StoreTable(
            name=str(row[0]),
            created_at=_text(row[1]),
            ready=_flag(row[2]),
            has_data=_flag(row[3]),
            build_range_end=_text(row[4]),
            rows=_rows(row[6]),
        )
        for row in fetched
    ]
