from __future__ import annotations

import atexit
import contextlib
import importlib.metadata
import os
import re
import sys
import tempfile
import time
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Context, Decimal, InvalidOperation
from pathlib import Path
from types import ModuleType
from typing import TYPE_CHECKING, Any

from clickhouse_sqlalchemy.exceptions import DatabaseException as ClickHouseHttpError
from requests import ConnectTimeout, RequestException, Timeout
from sqlalchemy import (
    Column,
    Engine,
    MetaData,
    Table,
    and_,
    create_engine,
    delete,
    event,
    insert,
    inspect,
    select,
    text,
)
from sqlalchemy import column as sql_column
from sqlalchemy.engine.url import make_url
from sqlalchemy.exc import NoSuchModuleError, SQLAlchemyError
from sqlglot import Dialect, exp, parse
from sqlglot.errors import SqlglotError
from sqlglot.tokens import Token, TokenType

from contracts.common import ColumnCondition
from contracts.connection import (
    CATEGORIES,
    CATEGORY_LABELS,
    DATABASE_FIELDS,
    DEFAULT_DATABASE_FIELD,
    DEFAULT_PARAMS,
    DEFAULT_PORTS,
    DIALECTS,
    DRIVERS,
    DSN_EXAMPLES,
    HAS_SCHEMA,
    KIND_LABELS,
    OPEN_DIRECT_KINDS,
    SCHEMA_HINTS,
    WAREHOUSE_KINDS,
    CheckStep,
    ColumnRef,
    ConnectionCheck,
    ConnectionKindInfo,
    ConnectionSpec,
    SchemaRef,
    SelectPlan,
    TableDetail,
    TableRef,
)
from contracts.drivers import OracleClientOut, PlatformDriverOut
from contracts.errors import ErrorCode, ForbiddenError, InvalidRequestError
from core.duckdb_sandbox import QueryCancelledError, QueryTimeoutError, _harden_statements
from core.error_text import error_reason
from core.logging import get_logger
from core.sql_gate import assert_single_select, parse_single_select

if TYPE_CHECKING:
    import pyarrow as pa


_TEMP_KEYS: list[str] = []


@atexit.register
def _wipe_temp_keys() -> None:
    for path in _TEMP_KEYS:
        with contextlib.suppress(OSError):
            os.unlink(path)


logger = get_logger(__name__)


DRIVER_ERRORS: tuple[type[Exception], ...] = (
    SQLAlchemyError,
    ClickHouseHttpError,
    RequestException,
)


def _driver_reason(exc: Exception) -> str:

    if not isinstance(exc, RequestException):
        return error_reason(exc)
    logger.warning(
        "warehouse_transport_failed", error_type=type(exc).__name__, error=error_reason(exc)
    )
    if isinstance(exc, ConnectTimeout):
        return "连接数仓超时"

    return "数仓超时没有回应" if isinstance(exc, Timeout) else "连不上数仓"


SAMPLE_ROWS = 20


PREVIEW_ROWS = 200


@dataclass(frozen=True)
class _SizeSource:
    query: str

    ask_session: str = ""

    default_schema: str = ""

    def __post_init__(self) -> None:

        if bool(self.ask_session) == bool(self.default_schema):
            raise ValueError("ask_session 和 default_schema 必须且只能填一个")


_SIZE_SOURCES: dict[str, _SizeSource] = {
    "postgresql": _SizeSource(
        query="""
            SELECT c.relname AS name,
                   pg_total_relation_size(c.oid) AS size_bytes,
                   CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples END AS row_estimate
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = :schema AND c.relkind IN ('r', 'p', 'm')
        """,
        default_schema="public",
    ),
    "mysql": _SizeSource(
        query="""
            SELECT TABLE_NAME AS name,
                   COALESCE(DATA_LENGTH, 0) + COALESCE(INDEX_LENGTH, 0) AS size_bytes,
                   TABLE_ROWS AS row_estimate
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = :schema
        """,
        ask_session="DATABASE()",
    ),
    "clickhouse": _SizeSource(
        query="""
            SELECT name, total_bytes AS size_bytes, total_rows AS row_estimate
            FROM system.tables
            WHERE database = :schema
        """,
        ask_session="currentDatabase()",
    ),
    "sqlserver": _SizeSource(
        query="""
            SELECT t.name AS name,
                   SUM(ps.reserved_page_count) * 8192 AS size_bytes,
                   SUM(CASE WHEN ps.index_id IN (0, 1) THEN ps.row_count ELSE 0 END)
                       AS row_estimate
            FROM sys.dm_db_partition_stats ps
            JOIN sys.tables t ON t.object_id = ps.object_id
            JOIN sys.schemas s ON s.schema_id = t.schema_id
            WHERE s.name = :schema
            GROUP BY t.name
        """,
        default_schema="dbo",
    ),
    "oracle": _SizeSource(
        query="""
            SELECT t.table_name AS name,
                   t.num_rows * t.avg_row_len AS size_bytes,
                   t.num_rows AS row_estimate
            FROM all_tables t
            WHERE t.owner = UPPER(:schema)
        """,
        ask_session="USER",
    ),
    "duckdb": _SizeSource(
        query="""
            SELECT table_name AS name,
                   NULL AS size_bytes,
                   estimated_size AS row_estimate
            FROM duckdb_tables()
            WHERE schema_name = :schema
        """,
        default_schema="main",
    ),
}


_SIZE_FAMILY: dict[str, str] = {
    "postgresql": "postgresql",
    "kingbase": "postgresql",
    "mysql": "mysql",
    "tidb": "mysql",
    "doris": "mysql",
    "starrocks": "mysql",
    "clickhouse": "clickhouse",
    "sqlserver": "sqlserver",
    "oracle": "oracle",
    "duckdb": "duckdb",
}


_SIZE_UNAVAILABLE: frozenset[str] = frozenset({"hive", "spark", "impala"})
CONNECT_TIMEOUT = 10


_VERSION_QUERIES: dict[str, str] = {
    **dict.fromkeys(
        (
            "postgresql",
            "kingbase",
            "mysql",
            "tidb",
            "doris",
            "starrocks",
            "clickhouse",
            "duckdb",
            "hive",
            "spark",
            "impala",
        ),
        "SELECT version()",
    ),
    "oracle": "SELECT banner FROM v$version",
    "sqlserver": "SELECT @@VERSION",
}


_DATABASE_QUERIES: dict[str, str] = {
    "postgresql": "SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate",
    "kingbase": "SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate",
    "mysql": "SHOW DATABASES",
    "tidb": "SHOW DATABASES",
    "doris": "SHOW DATABASES",
    "starrocks": "SHOW DATABASES",
    "clickhouse": "SHOW DATABASES",
    "sqlserver": "SELECT name FROM sys.databases",
}


_SYSTEM_SCHEMAS: frozenset[str] = frozenset(
    {
        "information_schema",
        "pg_catalog",
        "pg_toast",
        "sys",
        "mysql",
        "performance_schema",
        "metrics_schema",
        "__internal_schema",
        "system",
        "guest",
        "db_owner",
        "db_accessadmin",
        "db_securityadmin",
        "db_ddladmin",
        "db_backupoperator",
        "db_datareader",
        "db_datawriter",
        "db_denydatareader",
        "db_denydatawriter",
        "_impala_builtins",
        "_statistics_",
    }
)


_SCHEMA_QUERIES: dict[str, str] = {
    "oracle": "SELECT username FROM all_users WHERE oracle_maintained = 'N' ORDER BY username",
}


_FORBIDDEN_IN_IDENTIFIER = re.compile(r"[\x00-\x1f\x7f]")
MAX_IDENTIFIER = 128


def _check_identifier(name: str) -> str:
    if not name or len(name) > MAX_IDENTIFIER or _FORBIDDEN_IN_IDENTIFIER.search(name):
        raise InvalidRequestError(f"表名或列名不合法：{name[:40]}", code=ErrorCode.INVALID_REQUEST)
    return name


def _table(engine: Engine, schema: str, table: str, columns: Iterable[str] = ()) -> Table:

    _check_identifier(table)
    cols: list[Column[Any]] = [Column(_check_identifier(c)) for c in columns]
    return Table(table, MetaData(), *cols, schema=_check_identifier(schema) if schema else None)


def duckdb_files(root: Path) -> list[str]:

    if not root.is_dir():
        return []
    return sorted(str(p.relative_to(root)) for p in root.glob("**/*.duckdb"))


def _duckdb_hint(root: Path) -> str:

    found = duckdb_files(root)
    if not found:
        return "目录里一个 .duckdb 都没有——把文件放进去再配这个连接。"
    return "现有的是：" + "、".join(found[:10])


_CONNECT_TIMEOUT_ARG: dict[str, str] = {
    "postgresql": "connect_timeout",
    "kingbase": "connect_timeout",
    "mysql": "connect_timeout",
    "tidb": "connect_timeout",
    "doris": "connect_timeout",
    "starrocks": "connect_timeout",
    "oracle": "tcp_connect_timeout",
    "sqlserver": "login_timeout",
}


_QUERY_TIMEOUT_ARG: dict[str, str] = {
    "postgresql": "options",
    "kingbase": "options",
    "mysql": "read_timeout",
    "tidb": "read_timeout",
    "doris": "read_timeout",
    "starrocks": "read_timeout",
    "sqlserver": "timeout",
    "clickhouse": "timeout",
    "impala": "timeout",
    "hive": "timeout",
    "spark": "timeout",
}


def _connect_args(spec: ConnectionSpec, *, write: bool = False) -> dict[str, Any]:
    args: dict[str, Any] = {}
    if arg := _CONNECT_TIMEOUT_ARG.get(spec.kind):
        args[arg] = CONNECT_TIMEOUT
    if arg := _QUERY_TIMEOUT_ARG.get(spec.kind):
        args[arg] = (
            f"-c statement_timeout={spec.query_timeout * 1000}"
            + ("" if write else " -c default_transaction_read_only=on")
            if arg == "options"
            else spec.query_timeout
        )
        if arg == "options" and not write:
            args["prepare_threshold"] = 0
    if spec.tls and (spec.tls.ca or spec.tls.cert):
        args.update(_tls_args(spec))
    return args


def _tls_args(spec: ConnectionSpec) -> dict[str, Any]:

    assert spec.tls is not None
    tls = spec.tls
    if spec.kind == "clickhouse":
        out: dict[str, Any] = {}
        if tls.ca:
            out["verify"] = _pem_file(tls.ca)
        if tls.cert and tls.key_secret:
            out["cert"] = (_pem_file(tls.cert), _pem_file(tls.key_secret))
        elif tls.cert:
            out["cert"] = _pem_file(tls.cert)
        return out

    out = {}
    if tls.ca:
        out["sslrootcert"] = _pem_file(tls.ca)
    if tls.cert:
        out["sslcert"] = _pem_file(tls.cert)
    if tls.key_secret:
        out["sslkey"] = _pem_file(tls.key_secret)
    return out


def _pem_file(content: str) -> str:
    return _key_file(content)


def build_engine(
    spec: ConnectionSpec, dsn: str, *, data_root: Path | None = None, write: bool = False
) -> Engine:

    if spec.kind == "duckdb":
        raw = dsn.split("://", 1)[1].lstrip("/")
        root = (data_root or Path(".")).resolve()
        target = (root / raw).resolve()
        if not target.is_relative_to(root):
            raise ForbiddenError(f"DuckDB 文件必须在数据目录之内：{raw}")

        if not target.is_file():
            raise InvalidRequestError(
                f"数据目录里没有这个文件：{raw}。{_duckdb_hint(root)}",
                code=ErrorCode.INVALID_CONFIG,
            )
        engine = create_engine(
            f"duckdb:///{target}",
            connect_args={"read_only": True} if spec.read_only else {},
        )

        hardening = ["SET temp_directory=''", *_harden_statements(root, [target])]

        def _harden(raw: Any, _record: Any) -> None:
            cursor = raw.cursor()
            try:
                for statement in hardening:
                    cursor.execute(statement)
            finally:
                cursor.close()

        event.listen(engine, "connect", _harden)
        return engine

    engine = create_engine(dsn, pool_pre_ping=True, connect_args=_connect_args(spec, write=write))
    if spec.kind in {"impala", "hive", "spark"}:
        event.listen(
            engine,
            "connect",
            lambda raw, _record: _hs2_http_timeout(raw, spec.query_timeout),
            insert=True,
        )
    if spec.kind == "kingbase":
        engine.dialect._get_server_version_info = lambda _conn: (9, 6)  # type: ignore[assignment]
    if spec.kind == "oracle":
        timeout_ms = spec.query_timeout * 1000
        event.listen(
            engine, "connect", lambda raw, _record: setattr(raw, "call_timeout", timeout_ms)
        )
        event.listen(engine, "connect", _oracle_native_binary_float)
    return engine


def _oracle_native_binary_float(raw: Any, _record: Any) -> None:

    import oracledb

    dialect_handler = raw.outputtypehandler

    def handler(
        cursor: Any, name: str, default_type: Any, size: Any, precision: Any, scale: Any
    ) -> Any:
        if default_type is oracledb.DB_TYPE_BINARY_FLOAT:
            return None
        return dialect_handler(cursor, name, default_type, size, precision, scale)

    raw.outputtypehandler = handler


def _hs2_http_timeout(raw: Any, timeout: int) -> None:
    transport = raw.service.client._iprot.trans
    buffered_type = importlib.import_module("thrift.transport.TTransport").TBufferedTransport
    http_type = importlib.import_module("impala._thrift_api").ImpalaHttpClient
    if isinstance(transport, buffered_type):
        transport = transport._TBufferedTransport__trans
    if isinstance(transport, http_type):
        transport.close()
        transport.setTimeout(timeout * 1000)
        transport.open()


def kinds() -> list[ConnectionKindInfo]:

    out: list[ConnectionKindInfo] = []
    for kind, example in DSN_EXAMPLES.items():
        db_label, db_param = DATABASE_FIELDS.get(kind, DEFAULT_DATABASE_FIELD)
        available, reason = True, ""
        try:
            dialect = make_url(example.split("://", 1)[0] + "://h/d").get_dialect()
            dialect.import_dbapi()
        except Exception as exc:  # noqa: BLE001
            available, reason = False, str(exc).splitlines()[0][:200]
        out.append(
            ConnectionKindInfo(
                kind=kind,
                label=KIND_LABELS.get(kind, kind),
                dsn_example=example,
                driver=DRIVERS.get(kind, ""),
                default_port=DEFAULT_PORTS.get(kind),
                database_label=db_label,
                database_param=db_param,
                schema_hint=SCHEMA_HINTS.get(kind, ""),
                category=CATEGORIES.get(kind, ""),
                category_label=CATEGORY_LABELS.get(CATEGORIES.get(kind, ""), ""),
                default_params=DEFAULT_PARAMS.get(kind, ""),
                has_schema=kind in HAS_SCHEMA,
                connection_modes=["service_name", "sid"] if kind == "oracle" else [],
                supports_ssh=kind != "duckdb",
                supports_tls=kind in ("clickhouse", "postgresql", "kingbase"),
                supports_direct_query=kind in WAREHOUSE_KINDS,
                direct_query_feature=(
                    "warehouse_direct" if kind in WAREHOUSE_KINDS - OPEN_DIRECT_KINDS else ""
                ),
                available=available,
                unavailable_reason=reason,
            )
        )
    return out


def platform_drivers() -> list[PlatformDriverOut]:

    distributions = importlib.metadata.packages_distributions()
    out: list[PlatformDriverOut] = []
    for kind, example in DSN_EXAMPLES.items():
        scheme = example.split("://", 1)[0]
        base = {"kind": kind, "label": KIND_LABELS.get(kind, kind), "dialect": scheme}
        try:
            dbapi = make_url(scheme + "://h/d").get_dialect().import_dbapi()
        except Exception as exc:  # noqa: BLE001
            reason = error_reason(exc)
            out.append(
                PlatformDriverOut(
                    **base,
                    module="",
                    package="",
                    version="",
                    path="",
                    installed=False,
                    error=reason,
                )
            )
            continue

        source = dbapi if isinstance(dbapi, ModuleType) else sys.modules[dbapi.__module__]
        module = source.__name__
        top = module.split(".", 1)[0]
        package = (distributions.get(top) or [top])[0]
        try:
            version = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            version = str(getattr(source, "__version__", ""))
        file = getattr(source, "__file__", None) or ""
        out.append(
            PlatformDriverOut(
                **base,
                module=module,
                package=package,
                version=version,
                path=str(Path(file).parent) if file else "",
                installed=True,
            )
        )
    return out


_ORACLE_CLIENT: dict[str, str] = {"dir": "", "error": ""}


def init_oracle_client(lib_dir: str) -> None:

    _ORACLE_CLIENT.update(dir=lib_dir, error="")
    if not lib_dir:
        return
    import oracledb

    try:
        oracledb.init_oracle_client(lib_dir=lib_dir)
    except Exception as exc:  # noqa: BLE001
        _ORACLE_CLIENT["error"] = str(exc).splitlines()[0][:300]
        logger.warning("oracle_client_unavailable", lib_dir=lib_dir, error=_ORACLE_CLIENT["error"])


def oracle_client() -> OracleClientOut:
    import oracledb

    thick = not oracledb.is_thin_mode()
    return OracleClientOut(
        mode="thick" if thick else "thin",
        lib_dir=_ORACLE_CLIENT["dir"],
        version=".".join(str(part) for part in oracledb.clientversion()) if thick else "",
        error=_ORACLE_CLIENT["error"],
    )


def resolve_secrets(spec: ConnectionSpec, render: Callable[[str], str]) -> ConnectionSpec:

    if spec.ssh is None and spec.tls is None:
        return spec
    patch: dict[str, Any] = {}
    if spec.ssh is not None:
        patch["ssh"] = spec.ssh.model_copy(
            update={
                "secret": render(spec.ssh.secret),
                "key_passphrase": render(spec.ssh.key_passphrase),
            }
        )
    if spec.tls is not None:
        patch["tls"] = spec.tls.model_copy(update={"key_secret": render(spec.tls.key_secret)})
    return spec.model_copy(update=patch)


@contextmanager
def connected(
    spec: ConnectionSpec, dsn: str, *, data_root: Path | None = None, write: bool = False
) -> Iterator[Engine]:

    tunnel = _open_tunnel(spec, data_root=data_root)
    try:
        target = _rewrite_host(dsn, tunnel) if tunnel else dsn
        engine = _engine(spec, target, data_root=data_root, write=write)
        try:
            yield engine
        finally:
            engine.dispose()
    finally:
        if tunnel is not None:
            tunnel.stop()


def _open_tunnel(spec: ConnectionSpec, *, data_root: Path | None = None) -> Any:

    ssh = spec.ssh
    if ssh is None or not ssh.enabled:
        return None
    from sshtunnel import BaseSSHTunnelForwarderError, SSHTunnelForwarder

    url = make_url(spec.dsn)
    if not url.host:
        raise InvalidRequestError(
            "走 SSH 跳板时连接串里必须写明目标主机和端口——隧道要知道往哪儿转发。",
            code=ErrorCode.INVALID_CONFIG,
        )
    kwargs: dict[str, Any] = {
        "ssh_username": ssh.username,
        "remote_bind_address": (url.host, url.port or 0),
        "allow_agent": False,
        "host_pkey_directories": [],
    }
    if ssh.auth == "key":
        _check_private_key(ssh.secret)
        kwargs["ssh_pkey"] = _key_file(ssh.secret)
        if ssh.key_passphrase:
            kwargs["ssh_private_key_password"] = ssh.key_passphrase
    else:
        kwargs["ssh_password"] = ssh.secret

    forwarder = SSHTunnelForwarder((ssh.host, ssh.port), **kwargs)
    try:
        forwarder.start()
    except (BaseSSHTunnelForwarderError, OSError) as exc:
        raise InvalidRequestError(
            f"连不上跳板机 {ssh.host}:{ssh.port}：{error_reason(exc)}",
            code=ErrorCode.UPSTREAM_ERROR,
        ) from exc
    return forwarder


def _check_private_key(key: str) -> None:

    if "PRIVATE KEY" not in key:
        raise InvalidRequestError(
            "这不像一个私钥：没找到 BEGIN … PRIVATE KEY 那一行。"
            "确认凭证里存的是私钥文件的全文，不是公钥、也不是路径。",
            code=ErrorCode.INVALID_CONFIG,
        )
    if "\n" not in key.strip():
        raise InvalidRequestError(
            "私钥只有一行——换行丢了。多半是粘进了单行输入框，"
            "浏览器会把换行去掉。去「平台 → 凭证」用多行输入框重存一次。",
            code=ErrorCode.INVALID_CONFIG,
        )


def _key_file(private_key: str) -> str:

    fd, path = tempfile.mkstemp(suffix=".pem")
    with os.fdopen(fd, "w") as handle:
        handle.write(private_key if private_key.endswith("\n") else private_key + "\n")
    os.chmod(path, 0o600)
    _TEMP_KEYS.append(path)
    return path


def _rewrite_host(dsn: str, tunnel: Any) -> str:

    url = make_url(dsn)
    return url.set(host="127.0.0.1", port=tunnel.local_bind_port).render_as_string(
        hide_password=False
    )


def _engine(
    spec: ConnectionSpec, dsn: str, *, data_root: Path | None = None, write: bool = False
) -> Engine:

    try:
        return build_engine(spec, dsn, data_root=data_root, write=write)
    except NoSuchModuleError as exc:
        dialect = dsn.split("://", 1)[0] or spec.kind
        raise InvalidRequestError(
            f"连接串里的方言 {dialect} 加载不了：要么这套后端没装它的驱动，"
            f"要么方言名写错了（{spec.kind} 的写法参考输入框里的示例）。",
            code=ErrorCode.INVALID_CONFIG,
        ) from exc
    except (SQLAlchemyError, ValueError) as exc:
        raise InvalidRequestError(
            f"连接串不对：{error_reason(exc)}", code=ErrorCode.INVALID_CONFIG
        ) from exc


_HINTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"password|authentication|access denied|login failed|ORA-01017|logon denied|"
            r"invalid credentials|unauthori",
            re.I,
        ),
        "认证失败：检查用户名与口令",
    ),
    (re.compile(r"timed? ?out|timeout", re.I), "连接超时：检查网络、防火墙与出站访问策略"),
    (
        re.compile(
            r"refused|could not connect|can't connect|cannot connect|name or service not known|"
            r"nodename nor servname|getaddrinfo|no route to host|network is unreachable",
            re.I,
        ),
        "连不上主机：检查地址、端口与网络",
    ),
)


def _connect_hint(raw: str) -> str:

    for pattern, hint in _HINTS:
        if pattern.search(raw):
            return f"{hint}（{raw}）"
    return raw


def check(spec: ConnectionSpec, dsn: str, *, data_root: Path | None = None) -> ConnectionCheck:

    started = time.perf_counter()
    steps: list[CheckStep] = []

    def finish(ok: bool, **extra: Any) -> ConnectionCheck:
        for key in ("driver", "connect", "databases", "tables"):
            if key not in {step.key for step in steps}:
                steps.append(CheckStep(key=key, status="skipped", mandatory=key in _MANDATORY))
        failed = next((step for step in steps if step.status == "failed"), None)
        return ConnectionCheck(
            ok=ok,
            message=failed.message if failed else "",
            elapsed_ms=int((time.perf_counter() - started) * 1000),
            steps=steps,
            **extra,
        )

    scheme = DSN_EXAMPLES.get(spec.kind, dsn).split("://", 1)[0]
    try:
        make_url(scheme + "://h/d").get_dialect().import_dbapi()
    except Exception as exc:  # noqa: BLE001
        reason = error_reason(exc)
        steps.append(
            CheckStep(
                key="driver",
                status="failed",
                mandatory=True,
                message=f"这套部署没有装 {DRIVERS.get(spec.kind, scheme)} 驱动：{reason}",
                link=DRIVERS_PAGE,
            )
        )
        return finish(False)
    steps.append(CheckStep(key="driver", status="ok", mandatory=True))

    version = ""
    databases: list[str] = []
    try:
        with connected(spec, dsn, data_root=data_root) as engine, engine.connect() as conn:
            version = str(conn.exec_driver_sql(_VERSION_QUERIES[spec.kind]).scalar() or "")
            steps.append(
                CheckStep(key="connect", status="ok", mandatory=True, message=version[:200])
            )
            try:
                databases, listing_error = _list_databases(conn, spec.kind)
            except Exception as exc:  # noqa: BLE001
                databases, listing_error = [], error_reason(exc)
            if spec.kind not in _DATABASE_QUERIES:
                steps.append(CheckStep(key="databases", status="skipped", mandatory=False))
            elif listing_error:
                steps.append(
                    CheckStep(
                        key="databases", status="warning", mandatory=False, message=listing_error
                    )
                )
            else:
                steps.append(
                    CheckStep(
                        key="databases", status="ok", mandatory=False, message=str(len(databases))
                    )
                )
            try:
                inspector = inspect(conn)
                count = len(inspector.get_table_names(schema=spec.default_schema or None))
                steps.append(
                    CheckStep(key="tables", status="ok", mandatory=False, message=str(count))
                )
            except Exception as exc:  # noqa: BLE001
                steps.append(
                    CheckStep(
                        key="tables",
                        status="warning",
                        mandatory=False,
                        message=error_reason(exc),
                    )
                )
    except Exception as exc:  # noqa: BLE001
        if not any(step.key == "connect" for step in steps):
            raw = error_reason(exc)
            steps.append(
                CheckStep(
                    key="connect", status="failed", mandatory=True, message=_connect_hint(raw)
                )
            )
            return finish(False)

        logger.info("check_cleanup_failed", kind=spec.kind, error=str(exc).splitlines()[0][:120])
    return finish(True, server_version=version[:200], databases=databases)


_MANDATORY = frozenset({"driver", "connect"})
DRIVERS_PAGE = "/settings?scope=platform&section=drivers"


def _list_databases(conn: Any, kind: str) -> tuple[list[str], str]:

    query = _DATABASE_QUERIES.get(kind)
    if not query:
        return [], ""
    try:
        return sorted(str(row[0]) for row in conn.exec_driver_sql(query)), ""
    except DRIVER_ERRORS as exc:
        reason = error_reason(exc)
        logger.info("databases_unavailable", kind=kind, error=reason[:120])

        with contextlib.suppress(Exception):
            conn.rollback()
        return [], reason


def _databases(conn: Any, kind: str) -> list[str]:

    return _list_databases(conn, kind)[0]


def list_schemas(
    spec: ConnectionSpec, dsn: str, *, data_root: Path | None = None
) -> list[SchemaRef]:
    with connected(spec, dsn, data_root=data_root) as engine:
        return _list_schemas(engine, spec)


def _list_schemas(engine: Engine, spec: ConnectionSpec) -> list[SchemaRef]:

    try:
        inspector = inspect(engine)
        query = _SCHEMA_QUERIES.get(spec.kind)
        if query:
            with engine.connect() as conn:
                names = [str(row[0]) for row in conn.exec_driver_sql(query)]
        else:
            names = [str(name) for name in inspector.get_schema_names()]
        default = spec.default_schema or inspector.default_schema_name or ""
        if spec.kind == "oracle":
            default = default.upper()
    except DRIVER_ERRORS as exc:
        raise InvalidRequestError(
            f"列库失败：{_driver_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    shown = {name for name in names if name.lower() not in _SYSTEM_SCHEMAS}
    ordered = sorted(shown, key=lambda name: (name != default, name.lower()))
    return [SchemaRef(name=name, is_default=name == default) for name in ordered]


def list_tables(
    spec: ConnectionSpec, dsn: str, *, schema: str = "", data_root: Path | None = None
) -> list[TableRef]:
    with connected(spec, dsn, data_root=data_root) as engine:
        return _list_tables(engine, spec, schema)


def _list_tables(engine: Engine, spec: ConnectionSpec, schema: str) -> list[TableRef]:
    try:
        inspector = inspect(engine)
        target = schema or spec.default_schema or None
        refs = [
            TableRef(schema_name=target or "", name=name, kind="table")
            for name in inspector.get_table_names(schema=target)
        ]
        refs += [
            TableRef(schema_name=target or "", name=name, kind="view")
            for name in inspector.get_view_names(schema=target)
        ]
    except DRIVER_ERRORS as exc:
        raise InvalidRequestError(
            f"列库表失败：{_driver_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    _attach_sizes(engine, spec, target, refs)
    return sorted(refs, key=lambda r: (r.kind, r.name))


def _attach_sizes(
    engine: Engine, spec: ConnectionSpec, schema: str | None, refs: list[TableRef]
) -> None:

    source = _SIZE_SOURCES.get(_SIZE_FAMILY.get(spec.kind, ""))
    if source is None:
        return
    target = schema or spec.default_schema or source.default_schema
    try:
        with engine.connect() as conn:
            if not target:
                rows = (
                    conn.execute(text(source.query.replace(":schema", source.ask_session)))
                    .mappings()
                    .all()
                )
            else:
                rows = conn.execute(text(source.query), {"schema": target}).mappings().all()

        sizes = {
            engine.dialect.normalize_name(row["name"])
            if spec.kind == "oracle"
            else row["name"]: row
            for row in rows
        }
    except DRIVER_ERRORS as exc:
        logger.info("table_sizes_unavailable", kind=spec.kind, error=str(exc)[:120])
        return
    for ref in refs:
        found = sizes.get(ref.name)
        if found is None:
            continue
        ref.size_bytes = int(found["size_bytes"]) if found["size_bytes"] is not None else None
        ref.row_estimate = int(found["row_estimate"]) if found["row_estimate"] is not None else None


def describe(
    spec: ConnectionSpec,
    dsn: str,
    *,
    table: str,
    schema: str = "",
    data_root: Path | None = None,
    sample: bool = True,
) -> TableDetail:

    with connected(spec, dsn, data_root=data_root) as engine:
        return _describe(engine, spec, table=table, schema=schema, sample=sample)


def _describe(
    engine: Engine, spec: ConnectionSpec, *, table: str, schema: str, sample: bool = True
) -> TableDetail:
    target = schema or spec.default_schema or ""
    rows: list[dict] = []
    sample_error = ""
    try:
        inspector = inspect(engine)
        columns = [
            ColumnRef(
                name=col["name"],
                type=str(col["type"]),
                nullable=bool(col.get("nullable", True)),
                comment=str(col.get("comment") or ""),
            )
            for col in inspector.get_columns(table, schema=target or None)
        ]
        if spec.kind in _HIVE_KINDS and columns:
            comments = _hive_comments(engine, target, table)
            columns = [
                c if c.comment else c.model_copy(update={"comment": comments.get(c.name, "")})
                for c in columns
            ]
        if spec.kind == "starrocks" and columns:
            decimals = _starrocks_decimals(engine, target, table)
            columns = [c.model_copy(update=decimals.get(c.name, {})) for c in columns]
    except DRIVER_ERRORS as exc:
        raise InvalidRequestError(
            f"读表结构失败：{_driver_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    if sample and columns:
        names = [c.name for c in columns]
        sample_query = (
            select(*[sql_column(name) for name in names])
            .select_from(_table(engine, target, table, names))
            .limit(SAMPLE_ROWS)
        )
        try:
            with engine.connect() as conn:
                cursor = conn.execute(sample_query)
                try:
                    names = list(cursor.keys())
                    rows = [
                        dict(zip(names, jsonable_row(row), strict=True))
                        for row in cursor.fetchall()
                    ]
                finally:
                    close = getattr(cursor, "close", None)
                    if callable(close):
                        close()
        except DRIVER_ERRORS as exc:
            sample_error = _driver_reason(exc)
            logger.warning(
                "table_sample_unavailable",
                kind=spec.kind,
                schema=target,
                table=table,
                error=sample_error[:200],
            )
    return TableDetail(
        table=TableRef(schema_name=target, name=table),
        columns=columns,
        sample=rows,
        sample_error=sample_error,
    )


_HIVE_KINDS = {"hive", "spark", "impala"}

_NO_COMMENT = {"", "from deserializer"}


def _describe_comments(rows: Sequence[Sequence[Any]]) -> dict[str, str]:

    comments: dict[str, str] = {}
    for row in rows:
        name = str(row[0] or "").strip()
        if not name or name.startswith("#"):
            break
        comment = str(row[2] or "").strip() if len(row) > 2 else ""
        if comment not in _NO_COMMENT:
            comments[name] = comment
    return comments


def _hive_comments(engine: Engine, schema: str, table: str) -> dict[str, str]:

    quote = engine.dialect.identifier_preparer.quote
    target = f"{quote(schema)}.{quote(table)}" if schema else quote(table)
    try:
        with engine.connect() as conn:
            return _describe_comments(conn.execute(text(f"DESCRIBE {target}")).fetchall())
    except SQLAlchemyError:
        return {}


_STARROCKS_DECIMAL = re.compile(
    r"^\s*`(?P<name>[^`]+)` decimal\d*\((?P<precision>\d+), ?(?P<scale>\d+)\)"
    r"(?P<required>(?: \w+)? NOT NULL)?",
    re.IGNORECASE | re.MULTILINE,
)


def _parse_starrocks_decimals(ddl: str) -> dict[str, dict[str, Any]]:
    return {
        m["name"]: {
            "type": f"DECIMAL({m['precision']}, {m['scale']})",
            "nullable": m["required"] is None,
        }
        for m in _STARROCKS_DECIMAL.finditer(ddl)
    }


def _starrocks_decimals(engine: Engine, schema: str, table: str) -> dict[str, dict[str, Any]]:

    quote = engine.dialect.identifier_preparer.quote
    target = f"{quote(schema)}.{quote(table)}" if schema else quote(table)
    try:
        with engine.connect() as conn:
            row = conn.execute(text(f"SHOW CREATE TABLE {target}")).first()
    except SQLAlchemyError:
        return {}
    return _parse_starrocks_decimals(str(row[1])) if row else {}


def compile_select(spec: ConnectionSpec, plan: SelectPlan) -> str:

    from sqlalchemy import create_mock_engine

    from modules.data_platform.table_query import build_select

    prefix = spec.dsn.split("://", 1)[0] if "://" in spec.dsn else DIALECTS.get(spec.kind, "")
    if not prefix:
        raise InvalidRequestError(
            f"连接 {spec.id} 的连接串看不出是哪种库", code=ErrorCode.INVALID_CONFIG
        )
    shell = create_mock_engine(f"{prefix}://", lambda *a, **k: None)
    return build_select(
        shell,  # type: ignore[arg-type]
        schema=plan.schema_name or spec.default_schema or "",
        table=plan.table,
        column_mode=plan.column_mode,
        columns=plan.columns,
        known_columns=plan.known_columns,
        filters=plan.filters,
        order_by=plan.order_by,
        offset=plan.offset,
        limit=plan.limit,
    )


def _source_filter(
    spec: ConnectionSpec,
    filters: list[ColumnCondition],
    types: Mapping[str, str],
    texts: list[str],
) -> tuple[Any, list[Any]]:

    from sqlalchemy import create_mock_engine, or_

    from modules.data_platform.table_query import condition

    prefix = spec.dsn.split("://", 1)[0] if "://" in spec.dsn else DIALECTS.get(spec.kind, "")
    if not prefix:
        raise InvalidRequestError(
            f"连接 {spec.id} 的连接串看不出是哪种库", code=ErrorCode.INVALID_CONFIG
        )
    if spec.kind in ("hive", "spark", "impala") and any(
        "'" in value or "\\" in value
        for value in [*texts, *(v for item in filters for v in item.values)]
    ):
        raise InvalidRequestError(
            "筛选值里有单引号或反斜杠，没法安全地放进数仓查询：去掉它们再筛",
            code=ErrorCode.INVALID_QUERY,
        )

    shell = create_mock_engine(f"{prefix}://", lambda *a, **k: None, paramstyle="named")
    names = dict.fromkeys(item.column for item in filters)
    target = Table("shuzi_filter", MetaData(), *[Column(name) for name in names])

    def caster(name: str) -> Callable[[str], Any]:
        if types.get(name) not in ("integer", "decimal"):
            return str

        def number(value: str) -> Decimal:
            try:
                return Decimal(value.strip())
            except InvalidOperation:
                raise InvalidRequestError(
                    f"「{name}」是数值列，筛选值要填数字：{value}", code=ErrorCode.INVALID_QUERY
                ) from None

        return number

    conditions: list[Any] = []
    for item in filters:
        expression = condition(target, item, caster(item.column))
        if item.operator == "not_in":
            expression = or_(sql_column(item.column).is_(None), expression)
        conditions.append(expression)
    return shell.dialect, conditions


def _compiled(dialect: Any, conditions: list[Any]) -> str:
    return str(and_(*conditions).compile(dialect=dialect, compile_kwargs={"literal_binds": True}))


_TSQL_ORDER_BY_TERMINATORS = frozenset({TokenType.OPTION, TokenType.FOR, TokenType.SEMICOLON})
_TSQL_CTE_BAD_NAME_TOKENS = frozenset(
    {TokenType.L_PAREN, TokenType.R_PAREN, TokenType.COMMA, TokenType.SEMICOLON}
)


def _matching_paren(tokens: Sequence[Token], open_index: int) -> int | None:

    depth = 0
    for index in range(open_index, len(tokens)):
        token_type = tokens[index].token_type
        if token_type == TokenType.L_PAREN:
            depth += 1
        elif token_type == TokenType.R_PAREN:
            depth -= 1
            if depth == 0:
                return index
    return None


def _strip_outer_semicolons(sql: str, tokens: Sequence[Token]) -> str:

    first = next((i for i, t in enumerate(tokens) if t.token_type != TokenType.SEMICOLON), None)
    if first is None:
        return ""
    last = next(
        i for i in range(len(tokens) - 1, -1, -1) if tokens[i].token_type != TokenType.SEMICOLON
    )
    start = tokens[first - 1].end + 1 if first > 0 else 0
    end = tokens[last + 1].start if last < len(tokens) - 1 else len(sql)
    return sql[start:end].strip()


def _split_leading_with(sql: str, tokens: Sequence[Token]) -> tuple[str, str] | None:

    if not tokens or tokens[0].token_type != TokenType.WITH:
        return None
    index = 1
    cte_end: int | None = None
    while index < len(tokens):
        if tokens[index].token_type in _TSQL_CTE_BAD_NAME_TOKENS:
            return None
        index += 1
        if index < len(tokens) and tokens[index].token_type == TokenType.L_PAREN:
            close = _matching_paren(tokens, index)
            if close is None:
                return None
            index = close + 1
        if index >= len(tokens) or tokens[index].token_type != TokenType.ALIAS:
            return None
        index += 1
        if index >= len(tokens) or tokens[index].token_type != TokenType.L_PAREN:
            return None
        close = _matching_paren(tokens, index)
        if close is None:
            return None
        cte_end = tokens[close].end + 1
        index = close + 1
        if index < len(tokens) and tokens[index].token_type == TokenType.COMMA:
            index += 1
            continue
        break
    if cte_end is None or index >= len(tokens):
        return None
    return sql[:cte_end].strip(), sql[cte_end:].strip()


def _allows_derived_order_by(node: exp.Query) -> bool:

    if node.args.get("limit") is not None or node.args.get("offset") is not None:
        return True
    for_clause = node.args.get("for_")
    if isinstance(for_clause, exp.ForClause):
        return str(for_clause.args.get("kind") or "").upper() in {"XML", "JSON"}
    return False


def _has_unwrapped_removable_order_by(node: exp.Subquery) -> bool:
    inner: Any = node.this
    while isinstance(inner, exp.Subquery):
        if inner.args.get("order") is not None:
            return not _allows_derived_order_by(inner)
        inner = inner.this
    return (
        isinstance(inner, exp.Query)
        and inner.args.get("order") is not None
        and not _allows_derived_order_by(inner)
    )


def _remove_top_level_order_by(sql: str, tokens: Sequence[Token]) -> str:
    depth = 0
    order_index: int | None = None
    for index, token in enumerate(tokens):
        if token.token_type == TokenType.L_PAREN:
            depth += 1
        elif token.token_type == TokenType.R_PAREN:
            depth -= 1
        elif depth == 0 and token.token_type == TokenType.ORDER_BY:
            order_index = index
    if order_index is None:
        return sql
    end_index: int | None = None
    depth = 0
    for index in range(order_index + 1, len(tokens)):
        token = tokens[index]
        if token.token_type == TokenType.L_PAREN:
            depth += 1
        elif token.token_type == TokenType.R_PAREN:
            depth -= 1
        elif depth == 0 and token.token_type in _TSQL_ORDER_BY_TERMINATORS:
            end_index = index
            break
    prefix = sql[: tokens[order_index].start].rstrip()
    if end_index is None:
        return prefix
    suffix = sql[tokens[end_index].start :].lstrip()
    return f"{prefix}\n{suffix}" if prefix else suffix


def _strip_tsql_top_order_by(sql: str, tsql: Dialect) -> str:

    current = sql
    while True:
        try:
            statements = [stmt for stmt in parse(current, read="tsql") if stmt is not None]
            tokens = tsql.tokenize(current)
        except SqlglotError:
            return current
        if len(statements) != 1 or not isinstance(statements[0], exp.Query) or not tokens:
            return current
        tree = statements[0]
        if tree.args.get("order") is not None:
            if _allows_derived_order_by(tree):
                return current
            stripped = _remove_top_level_order_by(current, tokens)
            if stripped == current:
                return current
            current = stripped
            continue

        if (
            isinstance(tree, exp.Subquery)
            and tokens[0].token_type == TokenType.L_PAREN
            and _matching_paren(tokens, 0) == len(tokens) - 1
            and _has_unwrapped_removable_order_by(tree)
        ):
            leading = current[: tokens[0].start]
            inner = current[tokens[0].end + 1 : tokens[-1].start].strip()
            current = f"{leading}{inner}".strip()
            continue
        return current


def _prepare_mssql_subquery(sql: str, fallback_body: str) -> tuple[str, str]:

    try:
        root = parse_single_select(sql, "sqlserver")
    except InvalidRequestError:
        return "", fallback_body

    tsql = Dialect.get_or_raise("tsql")
    try:
        raw_tokens = tsql.tokenize(sql)
    except SqlglotError:
        return "", fallback_body
    if not raw_tokens:
        return "", ""

    cleaned = _strip_outer_semicolons(sql, raw_tokens)
    if not cleaned:
        return "", ""
    try:
        tokens = tsql.tokenize(cleaned)
    except SqlglotError:
        return "", fallback_body
    if not tokens:
        return "", ""

    cte_prefix = ""
    main_sql = cleaned
    if root.args.get("with_") is not None:
        split = _split_leading_with(cleaned, tokens)
        if split is None:
            return "", fallback_body
        cte, main_sql = split
        cte_prefix = f"{cte}\n"
    main_sql = _strip_tsql_top_order_by(main_sql, tsql)
    return cte_prefix, main_sql


def _prepare_subquery(spec: ConnectionSpec, dialect: Any, sql: str) -> tuple[str, str]:

    body = sql.strip().rstrip(";").rstrip()
    if spec.kind != "sqlserver" and getattr(dialect, "name", "") != "mssql":
        return "", body
    if not body:
        return "", ""
    return _prepare_mssql_subquery(sql, body)


def filtered_sql(
    spec: ConnectionSpec,
    sql: str,
    filters: list[ColumnCondition],
    types: Mapping[str, str],
) -> str:

    dialect, conditions = _source_filter(spec, filters, types, [])
    prefix, body = _prepare_subquery(spec, dialect, sql)
    return f"{prefix}SELECT * FROM (\n{body}\n) shuzi_filter WHERE {_compiled(dialect, conditions)}"


def distinct_sql(
    spec: ConnectionSpec,
    sql: str,
    column: str,
    search: str,
    filters: list[ColumnCondition],
    types: Mapping[str, str],
) -> str:

    from sqlalchemy import ColumnClause, String, cast, func

    dialect, conditions = _source_filter(spec, filters, types, [search])
    target: ColumnClause[Any] = sql_column(column)
    conditions.append(target.isnot(None))
    if search:
        text_type = String(4000) if spec.kind == "oracle" else String()
        conditions.append(func.lower(cast(target, text_type)).like(f"%{search.lower()}%"))
    name = dialect.identifier_preparer.quote(column)
    prefix, body = _prepare_subquery(spec, dialect, sql)
    return (
        f"{prefix}SELECT DISTINCT {name} FROM (\n{body}\n) shuzi_filter"
        f" WHERE {_compiled(dialect, conditions)} ORDER BY {name}"
    )


def column_names(engine: Engine, spec: ConnectionSpec, *, table: str, schema: str) -> list[str]:

    target = schema or spec.default_schema or None
    try:
        return [str(col["name"]) for col in inspect(engine).get_columns(table, schema=target)]
    except DRIVER_ERRORS as exc:
        raise InvalidRequestError(
            f"读表结构失败：{_driver_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc


def read_sql(
    spec: ConnectionSpec,
    dsn: str,
    sql: str,
    *,
    max_rows: int,
    data_root: Path | None = None,
) -> list[dict[str, Any]]:

    assert_single_select(sql, spec.kind)
    with connected(spec, dsn, data_root=data_root) as engine:
        return _read_sql(engine, sql, max_rows=max_rows)


def read_arrow(
    spec: ConnectionSpec,
    dsn: str,
    sql: str,
    *,
    max_rows: int,
    data_root: Path | None = None,
    wide: Mapping[str, int | str] | None = None,
) -> pa.Table:

    import pyarrow as pa

    assert_single_select(sql, spec.kind)
    with connected(spec, dsn, data_root=data_root) as engine:
        names, fetched = _read_rows(engine, sql, max_rows=max_rows)
    if not fetched:
        return pa.Table.from_arrays([pa.array([], pa.null()) for _ in names], names=names)
    columns = list(zip(*fetched, strict=True))

    return pa.Table.from_arrays(
        [
            _column_array(
                name,
                _wide_values(name, list(column), (wide or {}).get(name)),
                arrow_type=_wide_type((wide or {}).get(name)),
            )
            for name, column in zip(names, columns, strict=True)
        ],
        names=names,
    )


def _wide_type(choice: int | str | None) -> pa.DataType | None:

    import pyarrow as pa

    if choice is None:
        return None
    return pa.string() if choice == "text" else pa.decimal128(38, int(choice))


def _wide_values(name: str, values: list[Any], choice: int | str | None) -> list[Any]:

    if choice is None:
        return values
    if choice == "text":
        return [
            None if v is None else format(v, "f") if isinstance(v, Decimal) else str(v)
            for v in values
        ]
    places = int(choice)
    out: list[Any] = []
    for v in values:
        if v is None:
            out.append(None)
            continue
        try:
            number = v if isinstance(v, Decimal) else Decimal(str(v))
        except InvalidOperation:
            number = Decimal("NaN")
        if not number.is_finite():
            raise InvalidRequestError(
                f"列「{name}」里有不是数字的值，不能按保留小数存，可以改成按文本保存。 / "
                f'Column "{name}" has values that are not numbers; store it as text instead.'
            )

        context = Context(prec=max(number.adjusted() + 1, 1) + places + 1, rounding=ROUND_HALF_UP)
        try:
            rounded = context.quantize(number, Decimal(1).scaleb(-places))
        except InvalidOperation as exc:
            raise _wide_overflow(name, places, None) from exc
        whole = len(rounded.as_tuple().digits) - places
        if whole + places > 38:
            raise _wide_overflow(name, places, whole)
        out.append(rounded)
    return out


def _wide_overflow(name: str, places: int, whole: int | None) -> InvalidRequestError:
    need = f"整数部分要 {whole} 位，" if whole is not None else ""
    need_en = f"the integer part needs {whole} digits, " if whole is not None else ""
    return InvalidRequestError(
        f"列「{name}」保留 {places} 位小数后仍放不下：{need}超过 DECIMAL 的 38 位上限"
        f"（整数部分最多 {38 - places} 位）。不会截断：少保留几位小数，或改成按文本保存。 / "
        f'Column "{name}" still does not fit with {places} decimal places: {need_en}more than '
        f"the 38 digits DECIMAL can hold (at most {38 - places} integer digits). Nothing is "
        f"truncated: keep fewer decimal places, or store the column as text.",
        code=ErrorCode.INVALID_QUERY,
    )


def _too_wide(name: str, digits: int) -> InvalidRequestError:

    example = f"CAST(ROUND(x, 6) AS DECIMAL(38, 6)) AS {name}"
    return InvalidRequestError(
        f"列「{name}」要 {digits} 位（整数位加小数位）才放得下，超过 DECIMAL 的 38 位上限，"
        f"继续取会丢小数或变成错数，所以停下了。在 SQL 里用 ROUND 和 CAST 定下精度再取，例如 "
        f"{example}（x 换成这一列原来的写法）。 / "
        f'Column "{name}" needs {digits} digits (integer plus fractional), more than the 38 that '
        f"DECIMAL can hold; continuing would lose decimals or produce wrong values. Fix the "
        f"precision in SQL with ROUND and CAST, for example {example} "
        f"(replace x with the original expression).",
        code=ErrorCode.INVALID_QUERY,
    )


def _check_merged_width(
    names: list[str],
    declared: list[pa.DataType | None],
    arrays: list[pa.Array],
    seen: dict[int, tuple[int, int]],
) -> None:

    import pyarrow as pa

    for index, (name, fixed, array) in enumerate(zip(names, declared, arrays, strict=True)):
        if fixed is not None:
            continue
        if pa.types.is_decimal(array.type):
            whole, scale = array.type.precision - array.type.scale, array.type.scale
        elif pa.types.is_integer(array.type):
            whole, scale = 19, 0
        else:
            continue
        before = seen.get(index, (0, 0))
        seen[index] = whole, scale = max(before[0], whole), max(before[1], scale)
        if whole + scale > 38:
            raise _too_wide(name, whole + scale)


def _column_array(
    name: str, values: list[Any], *, arrow_type: pa.DataType | None = None
) -> pa.Array:

    import pyarrow as pa

    if arrow_type is None and {type(v) for v in values if v is not None} == {int, Decimal}:
        values = [Decimal(v) if isinstance(v, int) else v for v in values]
    try:
        array = pa.array(values, type=arrow_type)
    except (pa.ArrowInvalid, pa.ArrowTypeError, pa.ArrowNotImplementedError, OverflowError) as exc:
        kinds = sorted({type(value).__name__ for value in values if value is not None})
        if arrow_type is not None and pa.types.is_decimal(arrow_type) and "float" in kinds:
            hint = "该列声明为 DECIMAL，驱动却返回 float，请检查驱动或来源 SQL 的数值类型"
        elif len(kinds) > 1:
            hint = (
                f"这一列里混了 {'、'.join(kinds)} 几种类型，列式存储要求整列同一种——"
                "在来源 SQL 里把它显式 cast 成一种类型再取"
            )
        else:
            hint = (
                "多半是数值超出 DECIMAL(38) 能表示的范围——"
                "在来源 SQL 里显式 round/cast 到需要的精度再取"
            )
        raise InvalidRequestError(
            f"列「{name}」装不进列式类型：{exc}。{hint}。"
            f"这里不会替你退回字符串或 double：那是把一个看得见的失败，"
            f"换成一个看不见的错数。",
            code=ErrorCode.INVALID_QUERY,
        ) from exc
    if arrow_type is None and pa.types.is_decimal(array.type) and array.type.precision > 38:
        raise _too_wide(name, array.type.precision)
    return array


STREAM_BATCH_ROWS = 50_000


class FetchLimitReachedError(Exception): ...


def _decimal_types(
    description: Any, kind: str, width: int, wide: Mapping[str, int | str] | None = None
) -> list[pa.DataType | None]:

    import pyarrow as pa

    types: list[pa.DataType | None] = [None] * width
    for index, column in enumerate(description or []):
        if index < width and wide and column and column[0] in wide:
            types[index] = _wide_type(wide[column[0]])
            continue
        if index >= width or len(column) < 6:
            continue
        code = column[1]
        precision, scale = column[4], column[5]
        type_name = str(getattr(code, "name", code)).upper()
        mysql_protocol = kind in {"mysql", "tidb", "doris", "starrocks"}
        if type_name == "DB_TYPE_NUMBER" and scale == -127 and precision:
            types[index] = pa.float64()
            continue
        numeric_code = isinstance(code, int) and (
            (kind in {"postgresql", "kingbase"} and code == 1700)
            or (mysql_protocol and code in {0, 246})
        )
        decimal = re.fullmatch(r"(?:DECIMAL|NUMERIC)\((\d+),\s*(\d+)\)", type_name)
        if decimal:
            precision, scale = int(decimal.group(1)), int(decimal.group(2))
        elif type_name not in {"DECIMAL", "NUMERIC", "DB_TYPE_NUMBER"} and not numeric_code:
            continue
        elif mysql_protocol and isinstance(precision, int) and isinstance(scale, int):
            precision -= (1 if scale > 0 else 0) + (3 if kind == "starrocks" else 1)
        if isinstance(precision, int) and isinstance(scale, int) and precision > 0:
            try:
                types[index] = pa.decimal128(precision, scale)
            except ValueError as exc:
                raise _too_wide(str(column[0]), precision) from exc
    return types


def _check_fetch_interruption(
    deadline: float | None, should_stop: Callable[[], bool] | None
) -> None:
    if should_stop is not None and should_stop():
        raise QueryCancelledError("已取消")
    if deadline is not None and time.monotonic() >= deadline:
        raise QueryTimeoutError("外部查询超过本次执行时限，已中断")


def for_each_batch(
    spec: ConnectionSpec,
    dsn: str,
    sql: str,
    *,
    consume: Callable[[pa.Table], None],
    data_root: Path | None = None,
    batch_rows: int = STREAM_BATCH_ROWS,
    first_batch_rows: int | None = None,
    deadline: float | None = None,
    should_stop: Callable[[], bool] | None = None,
    wide: Mapping[str, int | str] | None = None,
    schema_only: bool = False,
) -> None:

    assert_single_select(sql, spec.kind)
    with connected(spec, dsn, data_root=data_root) as engine:
        for_each_batch_on(
            engine,
            spec,
            sql,
            consume=consume,
            batch_rows=batch_rows,
            first_batch_rows=first_batch_rows,
            deadline=deadline,
            should_stop=should_stop,
            wide=wide,
            schema_only=schema_only,
        )


def for_each_batch_on(
    engine: Engine,
    spec: ConnectionSpec,
    sql: str,
    *,
    consume: Callable[[pa.Table], None],
    batch_rows: int = STREAM_BATCH_ROWS,
    first_batch_rows: int | None = None,
    deadline: float | None = None,
    should_stop: Callable[[], bool] | None = None,
    wide: Mapping[str, int | str] | None = None,
    schema_only: bool = False,
) -> None:

    import pyarrow as pa

    assert_single_select(sql, spec.kind)
    if batch_rows <= 0 or (first_batch_rows is not None and first_batch_rows <= 0):
        raise ValueError("分批取数的行数必须大于 0")
    _check_fetch_interruption(deadline, should_stop)
    if spec.kind == "clickhouse":

        def checked_consume(table: pa.Table) -> None:
            _check_fetch_interruption(deadline, should_stop)
            consume(table)

        _clickhouse_batches(engine, spec, sql, checked_consume, schema_only=schema_only)
        return
    driver_errors: tuple[type[Exception], ...] = (SQLAlchemyError,)
    hs2 = spec.kind in {"impala", "hive", "spark"}
    if hs2:
        driver_errors += (importlib.import_module("impala.error").Error,)
    try:
        with engine.connect() as conn:
            raw_cursor = None
            try:
                if hs2:
                    driver_connection = conn.connection.driver_connection
                    if driver_connection is None:
                        raise InvalidRequestError("数据源连接已关闭", code=ErrorCode.UPSTREAM_ERROR)
                    raw_cursor = driver_connection.cursor()

                    query_deadline = time.monotonic() + spec.query_timeout
                    until_first: float | None = (
                        min(deadline, query_deadline) if deadline is not None else query_deadline
                    )
                    _check_fetch_interruption(until_first, should_stop)
                    raw_cursor.execute_async(sql)
                    while raw_cursor.is_executing():
                        _check_fetch_interruption(until_first, should_stop)
                        time.sleep(0.1)
                    _check_fetch_interruption(until_first, should_stop)
                    result = cursor = raw_cursor
                    description = cursor.description
                    names = [column[0] for column in description or []]
                else:
                    result = conn.execution_options(
                        stream_results=True, max_row_buffer=batch_rows
                    ).execute(text(sql))
                    cursor = getattr(result, "cursor", None)
                    description = getattr(cursor, "description", None)
                    names = list(result.keys())
                    until_first = deadline
                types = _decimal_types(description, spec.kind, len(names), wide)

                for index, name in enumerate(names):
                    if wide and name in wide:
                        types[index] = _wide_type(wide[name])
                widths: dict[int, tuple[int, int]] = {}
                size = first_batch_rows or batch_rows
                empty = True
                while True:
                    limit = until_first if empty else deadline
                    _check_fetch_interruption(limit, should_stop)
                    if cursor is not None:
                        cursor.arraysize = size
                    fetched = result.fetchmany(size)
                    _check_fetch_interruption(limit, should_stop)
                    if not fetched:
                        break
                    empty = False
                    columns = list(zip(*fetched, strict=True))
                    arrays = [
                        _column_array(
                            name,
                            _wide_values(
                                name,
                                [_arrow_friendly(v) for v in column],
                                (wide or {}).get(name),
                            ),
                            arrow_type=arrow_type,
                        )
                        for name, column, arrow_type in zip(names, columns, types, strict=True)
                    ]
                    _check_merged_width(names, types, arrays, widths)
                    consume(pa.Table.from_arrays(arrays, names=names))
                    size = batch_rows
                if empty:
                    consume(
                        pa.Table.from_arrays(
                            [
                                _column_array(name, [], arrow_type=arrow_type)
                                for name, arrow_type in zip(names, types, strict=True)
                            ],
                            names=names,
                        )
                    )
            except (QueryCancelledError, QueryTimeoutError, FetchLimitReachedError):
                if raw_cursor is not None:
                    with contextlib.suppress(Exception):
                        raw_cursor.cancel_operation()
                raise
            finally:
                if raw_cursor is not None:
                    with contextlib.suppress(Exception):
                        raw_cursor.close()
    except driver_errors as exc:
        raise InvalidRequestError(
            f"查询失败：{error_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc


def _arrow_friendly(value: Any) -> Any:

    import ipaddress

    if isinstance(
        value,
        (
            ipaddress.IPv4Address,
            ipaddress.IPv6Address,
            ipaddress.IPv4Network,
            ipaddress.IPv6Network,
            ipaddress.IPv4Interface,
            ipaddress.IPv6Interface,
        ),
    ):
        return str(value)
    return value


_CH_DATETIME = re.compile(r"^DateTime(\((?P<tz>'[^']*')\))?$")
_CH_DATETIME64 = re.compile(r"^DateTime64\((?P<scale>\d)(,\s*(?P<tz>'[^']*'))?\)$")


_CH_NARROW_DECIMAL = re.compile(r"^Decimal\((?P<precision>\d+),\s*(?P<scale>\d+)\)$")


def _clickhouse_datetime64_unit(scale: int) -> tuple[str, str]:

    if scale <= 3:
        return ("s" if scale == 0 else "ms"), "Milli"
    return ("us", "Micro") if scale <= 6 else ("ns", "Nano")


def _clickhouse_base(kind: str) -> str:

    base = kind
    while True:
        before = base
        for wrapper in ("Nullable(", "LowCardinality("):
            if base.startswith(wrapper) and base.endswith(")"):
                base = base[len(wrapper) : -1]
        if base.startswith("SimpleAggregateFunction(") and base.endswith(")"):
            parts = _clickhouse_top_level_args(base[len("SimpleAggregateFunction(") : -1])
            if len(parts) == 2:
                base = parts[1]
        if base == before:
            return base


def _clickhouse_top_level_args(text: str) -> list[str]:

    parts, depth, quote, escaped, start = [], 0, "", False, 0
    for index, char in enumerate(text):
        if quote:
            escaped, quote = (
                (False, quote) if escaped else (char == "\\", "" if char == quote else quote)
            )
        elif char in "'`\"":
            quote = char
        elif char in "()":
            depth += 1 if char == "(" else -1
        elif char == "," and depth == 0:
            parts.append(text[start:index].strip())
            start = index + 1
    parts.append(text[start:].strip())
    return parts


def _clickhouse_column(name: str, kind: str, *, legacy: bool = False, nested: bool = True) -> str:
    quoted = _ck_name(name)
    base = _clickhouse_base(kind)
    if not nested and base.startswith(("Array(", "Tuple(", "Map(", "Nested(")):
        raise InvalidRequestError(
            f"ClickHouse 的列 {name}（{kind}）在 21.8 以前的版本上取不出来：数组、映射、元组"
            "转不成 Arrow。请在数据集 SQL 里把这一列转成字符串（toString(列)），或者不选这一列",
            code=ErrorCode.INVALID_QUERY,
        )
    if base in ("Int128", "UInt128", "Int256", "UInt256"):
        raise InvalidRequestError(
            f"ClickHouse 的列 {name}（{kind}）取不出来：128 / 256 位整数转不成平台的数字类型。"
            "请在数据集 SQL 里把这一列转成字符串或 Decimal"
            "（确定不超过 64 位整数范围的才用 Int64），或者不选这一列",
            code=ErrorCode.INVALID_QUERY,
        )
    matched = _CH_DATETIME.match(base)
    if legacy and (matched or base == "Date"):
        return quoted
    wide = _CH_DATETIME64.match(base)
    if legacy and wide:
        function = _clickhouse_datetime64_unit(int(wide.group("scale")))[1]
        return f"toUnixTimestamp64{function}({quoted}) AS {quoted}"
    if legacy and "DateTime64" in base:
        raise InvalidRequestError(
            f"ClickHouse 的列 {name}（{kind}）在 21.9 以前的版本上取不出来：数组、映射、元组里的"
            " DateTime64 转不成 Arrow。请在数据集 SQL 里把这一列转成别的类型"
            "（如 arrayMap(x -> toString(x), 列)），或者不选这一列",
            code=ErrorCode.INVALID_QUERY,
        )
    narrow = _CH_NARROW_DECIMAL.match(base)
    if narrow and int(narrow.group("precision")) <= 18:
        return f"toDecimal128({quoted}, {narrow.group('scale')}) AS {quoted}"
    if matched:
        tz = matched.group("tz")
        return f"toDateTime64({quoted}, 0{', ' + tz if tz else ''}) AS {quoted}"
    if base == "Date":
        return f"toDate32({quoted}) AS {quoted}"
    if base in ("IPv4", "IPv6"):
        return f"{base}NumToString({quoted}) AS {quoted}"
    if base == "UUID" or base.startswith(("Enum8(", "Enum16(")):
        return f"toString({quoted}) AS {quoted}"
    return quoted


def _ck_name(name: str) -> str:

    return "`" + name.replace("\\", "\\\\").replace("`", "``") + "`"


def _ck_literal(text: str) -> str:
    return "'" + text.replace("\\", "\\\\").replace("'", "\\'") + "'"


def _clickhouse_version(client: Any) -> tuple[int, int]:

    found = re.match(r"(\d+)\.(\d+)", str(getattr(client, "server_version", "") or ""))
    return (int(found.group(1)), int(found.group(2))) if found else (999, 0)


def _clickhouse_legacy_times(table: pa.Table, kinds: dict[str, str], server_tz: str) -> pa.Table:

    import pyarrow as pa

    for index, field in enumerate(table.schema):
        base = _clickhouse_base(kinds.get(field.name, ""))
        wide = _CH_DATETIME64.match(base)
        if wide and pa.types.is_integer(field.type):
            unit, function = _clickhouse_datetime64_unit(int(wide.group("scale")))
            tz = (wide.group("tz") or "").strip("'") or server_tz
            fetched = {"Milli": "ms", "Micro": "us", "Nano": "ns"}[function]
            column = (
                table.column(index)
                .cast(pa.timestamp(fetched, tz=tz))
                .cast(pa.timestamp(unit, tz=tz))
            )
            table = table.set_column(index, field.name, column)
            continue
        matched = _CH_DATETIME.match(base)
        if not pa.types.is_unsigned_integer(field.type) or not (matched or base == "Date"):
            continue
        column = table.column(index)
        if matched:
            tz = (matched.group("tz") or "").strip("'") or server_tz
            column = column.cast(pa.int64()).cast(pa.timestamp("s", tz=tz))
        else:
            column = column.cast(pa.int32()).cast(pa.date32())
        table = table.set_column(index, field.name, column)
    return table


def _clickhouse_narrow_decimals(table: pa.Table, kinds: dict[str, str]) -> pa.Table:

    import pyarrow as pa
    import pyarrow.compute as pc

    for index, field in enumerate(table.schema):
        kind = kinds.get(field.name, "")
        narrow = _CH_NARROW_DECIMAL.match(_clickhouse_base(kind))
        if not narrow or int(narrow.group("precision")) > 18:
            continue
        if not pa.types.is_decimal(field.type):
            continue
        precision, scale = int(narrow.group("precision")), int(narrow.group("scale"))
        target = pa.decimal128(precision, scale)
        column = table.column(index)
        try:
            column = column.cast(target)
        except pa.ArrowInvalid:
            width = next(n for n in range(1, 17) if 2 ** (8 * n - 1) > 10**precision - 1)
            bounds = pc.min_max(column).as_py()
            exact = Context(prec=100)
            low, high = (int(bounds[end].scaleb(scale, exact)) for end in ("min", "max"))
            if max(high, -low - 1) >= 2 ** (8 * width - 1):
                raise InvalidRequestError(
                    f"ClickHouse 的列 {field.name}（{kind}）有超出声明位数的值，"
                    "存进平台会变成错数。请在取数 SQL 里把这一列转宽，"
                    f"例如 toDecimal64({field.name}, {scale})",
                    code=ErrorCode.INVALID_QUERY,
                ) from None
            column = column.cast(target, safe=False)
        table = table.set_column(index, field.name, column)
    return table


def _clickhouse_batches(
    engine: Engine,
    spec: ConnectionSpec,
    sql: str,
    consume: Callable[[pa.Table], None],
    *,
    schema_only: bool = False,
) -> None:

    import clickhouse_connect
    import pyarrow as pa

    url = engine.url
    secure = str(url.query.get("protocol", "")).lower() == "https"
    kwargs: dict[str, Any] = {
        "host": url.host or "localhost",
        "port": url.port or (8443 if secure else 8123),
        "username": url.username or "default",
        "password": url.password or "",
        "database": url.database or "default",
        "secure": secure,
        "connect_timeout": CONNECT_TIMEOUT,
        "send_receive_timeout": spec.query_timeout,
        "compress": "lz4",
    }
    if spec.tls:
        if spec.tls.ca:
            kwargs["ca_cert"] = _pem_file(spec.tls.ca)
        if spec.tls.cert:
            kwargs["client_cert"] = _pem_file(spec.tls.cert)
        if spec.tls.key_secret:
            kwargs["client_cert_key"] = _pem_file(spec.tls.key_secret)

    source = "(" + sql.strip().rstrip(";") + "\n)"
    try:
        client = clickhouse_connect.get_client(**kwargs)
    except Exception as exc:  # noqa: BLE001
        raise InvalidRequestError(
            f"连不上 ClickHouse：{error_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    try:
        known = getattr(client, "server_settings", None) or {}

        def settable(name: str) -> bool:
            return not getattr(known.get(name), "readonly", 0)

        settings = (
            {"max_execution_time": spec.query_timeout} if settable("max_execution_time") else {}
        )
        described = client.query(f"DESCRIBE TABLE {source}", settings=settings).result_rows
        version = _clickhouse_version(client)
        legacy = version < (21, 9)
        select = ", ".join(
            _clickhouse_column(str(row[0]), str(row[1]), legacy=legacy, nested=version >= (21, 8))
            for row in described
        )
        kinds = {str(row[0]): str(row[1]) for row in described}
        server_tz = str(getattr(client, "server_tz", None) or "UTC")

        def fixed(table: pa.Table) -> pa.Table:
            table = _clickhouse_narrow_decimals(table, kinds)
            return _clickhouse_legacy_times(table, kinds, server_tz) if legacy else table

        tail = ""
        if schema_only:
            source = (
                "(SELECT "
                + ", ".join(
                    f"CAST(defaultValueOfTypeName({_ck_literal(kind)}), {_ck_literal(kind)})"
                    f" AS {_ck_name(name)}"
                    for name, kind in kinds.items()
                )
                + ")"
            )
            tail = " LIMIT 0"

            settings = settings | {
                name: 1
                for name in (
                    "allow_suspicious_low_cardinality_types",
                    "allow_suspicious_fixed_string_types",
                )
                if name in known and settable(name)
            }
        with client.raw_stream(
            f"SELECT {select} FROM {source}{tail}", fmt="ArrowStream", settings=settings
        ) as raw:
            reader = pa.ipc.open_stream(raw)
            empty = True
            for batch in reader:
                empty = False
                consume(fixed(pa.Table.from_batches([batch])))
            if empty:
                consume(fixed(reader.schema.empty_table()))
    except (InvalidRequestError, QueryCancelledError, QueryTimeoutError, FetchLimitReachedError):
        raise
    except Exception as exc:  # noqa: BLE001
        raise InvalidRequestError(
            f"查询失败：{error_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    finally:
        client.close()


def _read_rows(engine: Engine, sql: str, *, max_rows: int) -> tuple[list[str], list[Any]]:
    try:
        with engine.connect() as conn:
            cursor = conn.execute(text(sql))
            names = list(cursor.keys())
            fetched = cursor.fetchmany(max_rows)
            overflow = cursor.fetchone() is not None
    except DRIVER_ERRORS as exc:
        raise InvalidRequestError(
            f"查询失败：{_driver_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    if overflow:
        raise InvalidRequestError(_OVERFLOW.format(max_rows=max_rows), code=ErrorCode.INVALID_QUERY)
    return names, list(fetched)


_OVERFLOW = (
    "这一步取回的数据超过 {max_rows} 行，停下了——没有截断。"
    "用 WHERE 或聚合缩小返回行数，或者先把这张表落地成数据集再从它上面算；"
    "截断着往下跑会产出一份看起来正常、其实少了一截的数据。"
)


def _read_sql(engine: Engine, sql: str, *, max_rows: int) -> list[dict[str, Any]]:
    names, fetched = _read_rows(engine, sql, max_rows=max_rows)

    return [dict(zip(names, jsonable_row(row), strict=True)) for row in fetched]


def write_rows(
    spec: ConnectionSpec,
    dsn: str,
    rows: list[dict[str, Any]],
    *,
    table: str,
    schema: str = "",
    mode: str = "append",
    primary_key: Iterable[str] = (),
    data_root: Path | None = None,
) -> int:

    if spec.read_only:
        raise ForbiddenError(
            f"连接「{spec.name}」是只读的。写别人的库要专门授权——去连接配置里打开可写。"
        )
    if not rows:
        return 0

    keys = list(primary_key)
    if mode == "upsert" and not keys:
        raise InvalidRequestError("upsert 必须指定主键列", code=ErrorCode.INVALID_CONFIG)

    columns = list(rows[0].keys())

    payload = [{c: row.get(c) for c in columns} for row in rows]

    with connected(spec, dsn, data_root=data_root, write=True) as engine:
        return _write(engine, spec, payload, table=table, schema=schema, mode=mode, keys=keys)


def _write(
    engine: Engine,
    spec: ConnectionSpec,
    payload: list[dict[str, Any]],
    *,
    table: str,
    schema: str,
    mode: str,
    keys: list[str],
) -> int:
    columns = list(payload[0].keys())
    target = _table(engine, schema or spec.default_schema, table, columns)
    try:
        with engine.begin() as conn:
            if mode == "replace":
                conn.execute(delete(target))
            elif mode == "upsert":
                for row in payload:
                    conn.execute(
                        delete(target).where(
                            *[target.c[k] == row.get(k) for k in keys]  # noqa: RUF005
                        )
                    )
            conn.execute(insert(target), payload)
    except SQLAlchemyError as exc:
        raise InvalidRequestError(
            f"写入失败：{error_reason(exc)}", code=ErrorCode.UPSTREAM_ERROR
        ) from exc
    return len(payload)


def jsonable_row(row: Any) -> list[Any]:

    from datetime import date
    from datetime import datetime as dt
    from decimal import Decimal

    out: list[Any] = []
    for value in row:
        if isinstance(value, Decimal):
            out.append(str(value))
        elif isinstance(value, (dt, date)):
            out.append(value.isoformat())
        elif isinstance(value, (bytes, bytearray)):
            out.append(value.decode("utf-8", "replace"))
        else:
            out.append(value)
    return out


__all__ = [
    "for_each_batch",
    "for_each_batch_on",
    "jsonable_row",
    "read_arrow",
    "build_engine",
    "check",
    "describe",
    "list_tables",
    "read_sql",
    "write_rows",
]
