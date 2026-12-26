from __future__ import annotations

import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import Session

from contracts.connection import DEFAULT_PORTS
from contracts.errors import (
    AppError,
    ConflictError,
    ForbiddenError,
    InvalidRequestError,
    NotFoundError,
    OutboundHostDeniedError,
)
from db.models import DataConnection
from modules.data_platform import jdbc_drivers, outbound_policy
from modules.data_platform.guard import check_outbound_url
from modules.data_platform.warehouse import (
    DATASOURCE,
    connection_digest,
    direct_config,
    require_direct_kind,
    resolve_connection,
)

POOL_SIZE = 4


def driver_config(
    kind: str,
    dsn: str,
    default_schema: str = "",
    *,
    driver: str = "hive-jdbc",
    driver_class: str | None = None,
) -> dict[str, Any]:

    url = make_url(dsn)
    if not url.host:
        raise ValueError("直连要求连接串里写明主机")
    if any(ch in url.host for ch in "@;/?"):
        raise ValueError(
            "连接串的主机部分含非法字符；口令含 ; ? @ / 等特殊字符时必须做 URL 百分号编码"
        )
    if kind == "clickhouse":
        return _clickhouse_config(url, default_schema)
    if kind == "postgresql":
        return _postgres_config(url)
    if kind == "mysql":
        return _mysql_config(url, default_schema)
    if kind == "oracle":
        return _oracle_config(url)
    if kind == "sqlserver":
        return _sqlserver_config(url)
    if kind in ("hive", "spark"):
        return hive2_config(kind, url, default_schema, driver_class)
    build = direct_config(kind)
    if build is None:
        raise ValueError(f"{kind} 不支持直连")
    return build(url, default_schema, driver, driver_class)


def address(kind: str, url: URL, default_schema: str) -> tuple[int, str]:

    port = url.port or DEFAULT_PORTS[kind]
    assert port is not None
    return port, url.database or default_schema or "default"


def auth_mechanism(url: URL) -> str:
    return str(url.query.get("auth_mechanism") or "PLAIN").upper()


def hive2_config(
    kind: str, url: URL, default_schema: str, driver_class: str | None
) -> dict[str, Any]:

    port, database = address(kind, url, default_schema)
    nosasl = auth_mechanism(url) == "NOSASL"
    session_vars = ";auth=noSasl" if nosasl else ""

    hive_conf = "?hive.groupby.position.alias=true" if kind == "hive" else ""
    return {
        "type": "jdbc",
        "dbType": "sparksql" if kind == "spark" else "hive",
        "url": f"jdbc:hive2://{url.host}:{port}/{database}{session_vars}{hive_conf}",
        "drivername": driver_class or jdbc_drivers.CATALOG["hive-jdbc"].driver_class,
        "properties": (
            {} if nosasl else {"user": url.username or "", "password": url.password or ""}
        ),
        "readOnly": True,
        "maxPoolSize": POOL_SIZE,
    }


def _clickhouse_config(url: URL, default_schema: str) -> dict[str, Any]:

    driver = url.drivername.split("+", 1)[1] if "+" in url.drivername else "http"
    if driver != "http":
        raise ValueError(
            "ClickHouse 直连要用 HTTP 接口：连接串写成 clickhouse+http://（端口通常 8123）"
        )
    port, database = address("clickhouse", url, default_schema)
    secure = str(url.query.get("protocol") or "").lower() == "https"
    return {
        "type": "clickhouse",
        "host": url.host,
        "port": port,
        "protocol": "https:" if secure else "http:",
        "username": url.username or "default",
        "password": url.password or "",
        "database": database,
        "readOnly": True,
        "maxPoolSize": POOL_SIZE,
    }


_PG_SSL: dict[str, Any] = {
    "disable": False,
    "allow": False,
    "prefer": False,
    "require": {"rejectUnauthorized": False},
    "verify-ca": {"rejectUnauthorized": True},
    "verify-full": {"rejectUnauthorized": True},
}


def _postgres_config(url: URL) -> dict[str, Any]:

    mode = str(url.query.get("sslmode") or "disable").lower()
    if mode not in _PG_SSL:
        raise ValueError(f"不认识的 sslmode：{mode}")
    return {
        "type": "postgres",
        "host": url.host,
        "port": url.port or DEFAULT_PORTS["postgresql"],
        "user": url.username or "",
        "password": url.password or "",
        "database": url.database or "postgres",
        "ssl": _PG_SSL[mode],
        "readOnly": True,
        "maxPoolSize": POOL_SIZE,
    }


def _mysql_config(url: URL, default_schema: str) -> dict[str, Any]:

    if any(url.query.get(key) for key in ("ssl_ca", "ssl_cert", "ssl_key", "ssl_capath")):
        raise InvalidRequestError(
            "直连暂不支持连接串里的证书文件：证书由公共机构签发时改用 ssl_verify_cert=true，"
            "或关掉直连"
        )
    verify = url.query.get("ssl_verify_cert") or url.query.get("ssl_verify_identity")
    return {
        "type": "mysql",
        "host": url.host,
        "port": url.port or DEFAULT_PORTS["mysql"],
        "user": url.username or "",
        "password": url.password or "",
        "database": url.database or default_schema,
        "socketPath": None,
        "ssl": (
            {
                "rejectUnauthorized": True,
                "verifyIdentity": bool(url.query.get("ssl_verify_identity")),
            }
            if verify and not url.query.get("ssl_disabled")
            else False
        ),
        "readOnly": True,
        "maxPoolSize": POOL_SIZE,
    }


_ORACLE_HOST = re.compile(r"[A-Za-z0-9_.:-]+")
_ORACLE_SERVICE = re.compile(r"[A-Za-z0-9_.$#-]+")


def _oracle_config(url: URL) -> dict[str, Any]:

    service, sid = str(url.query.get("service_name") or ""), url.database or ""
    protocol = str(url.query.get("protocol") or "tcp").upper()
    target = service or sid
    if (
        not _ORACLE_HOST.fullmatch(url.host or "")
        or not _ORACLE_SERVICE.fullmatch(target)
        or protocol not in ("TCP", "TCPS")
    ):
        raise ValueError("Oracle 直连要写明服务名或 SID，主机和名字里不能有特殊字符")
    port = url.port or DEFAULT_PORTS["oracle"]
    name = "SERVICE_NAME" if service else "SID"
    return {
        "type": "oracle",
        "host": url.host,
        "port": port,
        "db": target,
        "connectionString": (
            f"(DESCRIPTION=(ADDRESS=(PROTOCOL={protocol})(HOST={url.host})(PORT={port}))"
            f"(CONNECT_DATA=({name}={target})))"
        ),
        "user": url.username or "",
        "password": url.password or "",
        "readOnly": True,
        "maxPoolSize": POOL_SIZE,
    }


def _sqlserver_config(url: URL) -> dict[str, Any]:

    encryption = str(url.query.get("encryption") or "request").lower()
    if encryption not in ("off", "request", "require"):
        raise ValueError(f"不认识的 encryption：{encryption}")
    domain, slash, account = (url.username or "").rpartition("\\")
    return {
        "type": "mssql",
        "server": url.host,
        "port": url.port or DEFAULT_PORTS["sqlserver"],
        "database": url.database or "",
        "user": account,
        "password": url.password or "",
        "domain": domain if slash else None,
        "options": {
            "encrypt": encryption != "off",
            "trustServerCertificate": True,
            "useUTC": True,
        },
        "pool": {
            "max": POOL_SIZE,
            "min": 0,
            "idleTimeoutMillis": 30000,
            "acquireTimeoutMillis": 20000,
        },
        "readOnly": True,
        "maxPoolSize": POOL_SIZE,
    }


def cube_driver(session: Session, name: str, loaded: list[str] | None = None) -> dict[str, Any]:

    match = DATASOURCE.fullmatch(name)
    if match is None:
        raise NotFoundError("不是直连数据源")
    kind, digest = match.groups()
    require_direct_kind(kind)

    record = next(
        (
            row
            for row in session.scalars(
                select(DataConnection).where(
                    DataConnection.tenant_id == "default", DataConnection.direct_query.is_(True)
                )
            )
            if connection_digest(row.id) == digest
        ),
        None,
    )
    if record is None or not record.enabled:
        raise ForbiddenError("直连连接不存在、已停用或已关掉直连")
    if record.kind != kind:
        raise ConflictError("连接类型改过了，用它的语义模型要重新发布")

    try:
        spec, dsn = resolve_connection(session, record)
    except AppError:
        raise ForbiddenError("直连连接引用的凭证不可用") from None
    if spec.tls is not None and (spec.tls.ca or spec.tls.cert or spec.tls.key_secret):
        raise InvalidRequestError(
            "直连暂不支持连接上配置的 TLS 证书文件："
            "去掉证书改用连接串的 sslmode / protocol，或关掉直连"
        )
    try:
        host = make_url(dsn).host
        if not host:
            raise ForbiddenError("直连连接必须写明主机")
        driver, sha = jdbc_drivers.pick(kind, loaded)
        driver_class = jdbc_drivers.driver_class(session, sha) if sha else None
        config = driver_config(
            kind, dsn, spec.default_schema, driver=driver, driver_class=driver_class
        )
    except ValueError:
        raise InvalidRequestError(
            "直连连接的连接串无法解析：口令含 ; ? @ / 等特殊字符时必须做 URL 百分号编码"
        ) from None
    try:
        check_outbound_url(
            f"https://[{host}]" if ":" in host else f"https://{host}",
            outbound_policy.rules(session),
        )
    except OutboundHostDeniedError:
        raise ForbiddenError("直连连接的主机不在出站访问策略允许的范围内") from None
    return config
