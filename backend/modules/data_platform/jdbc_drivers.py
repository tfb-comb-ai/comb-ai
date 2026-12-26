from __future__ import annotations

import hashlib
import io
import re
import zipfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import PurePosixPath
from urllib.parse import urlsplit

import httpx
from sqlalchemy import delete as sql_delete
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, undefer

from contracts.errors import InvalidRequestError, NotFoundError, OutboundHostDeniedError
from db.models import JdbcDriver, JdbcDriverBootstrap
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url, outbound_denial_message


@dataclass(frozen=True)
class CatalogEntry:
    id: str
    label: str
    kinds: tuple[str, ...]

    driver_class: str

    builtin: bool = False
    download_url: str = ""

    fallback_urls: tuple[str, ...] = ()
    download_sha256: str = ""
    download_version: str = ""

    help_url: str = ""


CATALOG: dict[str, CatalogEntry] = {
    entry.id: entry
    for entry in (
        CatalogEntry(
            id="hive-jdbc",
            label="Apache Hive JDBC",
            kinds=("hive", "spark", "impala"),
            driver_class="org.apache.hive.jdbc.HiveDriver",
            download_url=(
                "https://repo.maven.apache.org/maven2/org/apache/hive/hive-jdbc/2.3.9/"
                "hive-jdbc-2.3.9-standalone.jar"
            ),
            fallback_urls=(
                "https://repo1.maven.org/maven2/org/apache/hive/hive-jdbc/2.3.9/"
                "hive-jdbc-2.3.9-standalone.jar",
            ),
            download_sha256="93d621413448413cf8e39ef1b79e9b27ec60b6aaef6bfd92b08bc8e7082d457f",
            download_version="2.3.9",
            help_url="https://repo.maven.apache.org/maven2/org/apache/hive/hive-jdbc/",
        ),
        CatalogEntry(
            id="impala-jdbc",
            label="Cloudera Impala JDBC",
            kinds=("impala",),
            driver_class="com.cloudera.impala.jdbc.Driver",
            help_url="https://www.cloudera.com/downloads/connectors/impala/jdbc.html",
        ),
        CatalogEntry(
            id="doris",
            label="Cube 内置 MySQL 驱动",
            kinds=("doris",),
            driver_class="",
            builtin=True,
        ),
        CatalogEntry(
            id="clickhouse",
            label="Cube 内置 ClickHouse 驱动",
            kinds=("clickhouse",),
            driver_class="",
            builtin=True,
        ),
        CatalogEntry(
            id="postgresql",
            label="Cube 内置 PostgreSQL 驱动",
            kinds=("postgresql",),
            driver_class="",
            builtin=True,
        ),
        CatalogEntry(
            id="mysql",
            label="Cube 内置 MySQL 驱动",
            kinds=("mysql",),
            driver_class="",
            builtin=True,
        ),
        CatalogEntry(
            id="oracle",
            label="Cube 内置 Oracle 驱动",
            kinds=("oracle",),
            driver_class="",
            builtin=True,
        ),
        CatalogEntry(
            id="sqlserver",
            label="Cube 内置 SQL Server 驱动",
            kinds=("sqlserver",),
            driver_class="",
            builtin=True,
        ),
    )
}


PREFERENCE: dict[str, tuple[str, ...]] = {
    "hive": ("hive-jdbc",),
    "spark": ("hive-jdbc",),
    "impala": ("impala-jdbc", "hive-jdbc"),
    "doris": ("doris",),
    "clickhouse": ("clickhouse",),
    "postgresql": ("postgresql",),
    "mysql": ("mysql",),
    "oracle": ("oracle",),
    "sqlserver": ("sqlserver",),
}

MAX_JAR_BYTES = 200 * 1024 * 1024


_CLASSES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^org\.apache\.hive\.jdbc\.HiveDriver$"), "hive-jdbc"),
    (re.compile(r"^com\.cloudera\.impala\.jdbc\d*\.Driver$"), "impala-jdbc"),
)


_THRIFT = re.compile(r"(?:^|/)org/apache/thrift/TException\.class$")
_FILE_VERSION = re.compile(r"-(\d+(?:\.\d+)+)(?:[-.][A-Za-z0-9.]+)?\.jar$")
_JAR_NAME = re.compile(r"^([a-z0-9-]+)__([a-f0-9]{64})\.jar$")


@dataclass(frozen=True)
class JarInfo:
    driver: str
    driver_class: str
    version: str
    sha256: str
    size: int


def _match(class_name: str) -> str | None:
    return next((driver for pattern, driver in _CLASSES if pattern.match(class_name)), None)


def _supported() -> str:
    return "、".join(entry.label for entry in CATALOG.values() if not entry.builtin)


def inspect_jar(content: bytes, filename: str) -> JarInfo:

    if len(content) > MAX_JAR_BYTES:
        raise InvalidRequestError(f"驱动文件超过 {MAX_JAR_BYTES // (1024 * 1024)} MB")
    try:
        archive = zipfile.ZipFile(io.BytesIO(content))
        names = archive.namelist()
    except (zipfile.BadZipFile, ValueError):
        raise InvalidRequestError("不是 jar 文件（无法按 zip 打开）") from None
    with archive:
        found: tuple[str, str] | None = None
        try:
            services = archive.read("META-INF/services/java.sql.Driver").decode("utf-8", "replace")
        except KeyError:
            services = ""
        for line in services.splitlines():
            name = line.split("#", 1)[0].strip()
            driver = _match(name)
            if driver:
                found = (driver, name)
                break
        if found is None:
            for entry in names:
                if not entry.endswith(".class"):
                    continue
                name = entry[: -len(".class")].replace("/", ".")
                driver = _match(name)
                if driver:
                    found = (driver, name)
                    break
        if found is None:
            raise InvalidRequestError(f"认不出这个 jar 里的 JDBC 驱动；支持：{_supported()}")
        driver, driver_class = found
        if driver == "hive-jdbc" and not any(_THRIFT.search(entry) for entry in names):
            raise InvalidRequestError(
                "这是普通的 hive-jdbc 包，缺 thrift 等依赖：请上传 standalone 包"
                "（文件名形如 hive-jdbc-<版本>-standalone.jar）"
            )
        version = ""
        try:
            manifest = archive.read("META-INF/MANIFEST.MF").decode("utf-8", "replace")
            match = re.search(r"^Implementation-Version:\s*(\S+)", manifest, re.M)
            version = match.group(1) if match else ""
        except KeyError:
            pass
        if not version:
            pom_path = {
                "hive-jdbc": "META-INF/maven/org.apache.hive/hive-jdbc/pom.properties",
                "impala-jdbc": "META-INF/maven/Impala/ImpalaJDBC42/pom.properties",
            }[driver]
            try:
                properties = archive.read(pom_path).decode("utf-8", "replace")
                match = re.search(r"^version[ \t]*=[ \t]*(\S+)", properties, re.M)
                version = match.group(1) if match else ""
            except KeyError:
                pass
    if not version:
        match = _FILE_VERSION.search(filename)
        version = match.group(1) if match else ""
    return JarInfo(
        driver=driver,
        driver_class=driver_class,
        version=version[:64],
        sha256=hashlib.sha256(content).hexdigest(),
        size=len(content),
    )


def jar_name(driver: str, sha256: str) -> str:
    return f"{driver}__{sha256}.jar"


def parse_jar_name(name: str) -> tuple[str, str] | None:

    match = _JAR_NAME.match(name)
    if match is None or match.group(1) not in CATALOG:
        return None
    return match.group(1), match.group(2)


def pick(kind: str, loaded: list[str] | None) -> tuple[str, str | None]:

    order = PREFERENCE[kind]
    if CATALOG[order[0]].builtin:
        return order[0], None
    if loaded is None:
        return "hive-jdbc", None

    present: dict[str, str] = {}
    for name in loaded:
        parsed = parse_jar_name(name)
        if parsed is not None:
            present.setdefault(*parsed)
    for driver in order:
        if driver in present:
            return driver, present[driver]
    labels = " 或 ".join(CATALOG[driver].label for driver in order)
    raise InvalidRequestError(
        f"这台 Cube 没有加载 {labels} 驱动：到 设置 → 驱动 安装后滚动重启语义服务器"
    )


def _client() -> httpx.Client:

    return httpx.Client(timeout=120.0, follow_redirects=False)


def lock_driver(session: Session, driver: str) -> None:

    session.execute(select(func.pg_advisory_xact_lock(0x4A444243, func.hashtext(driver))))


def _activate(session: Session, row: JdbcDriver) -> None:

    other = (JdbcDriver.driver == row.driver, JdbcDriver.id != row.id)
    if row.driver == "impala-jdbc":
        session.execute(update(JdbcDriver).where(*other).values(active=False))
        session.execute(sql_delete(JdbcDriver).where(*other, JdbcDriver.status != "ready"))
    else:
        session.execute(sql_delete(JdbcDriver).where(*other))
    session.flush()
    row.active = True
    session.flush()


def upload(
    session: Session, content: bytes, filename: str, *, actor: str, now: datetime
) -> JdbcDriver:
    info = inspect_jar(content, filename)
    lock_driver(session, info.driver)
    existing = session.scalar(select(JdbcDriver).where(JdbcDriver.sha256 == info.sha256))
    if existing is not None:
        existing.content, existing.size, existing.driver_class = (
            content,
            info.size,
            info.driver_class,
        )
        if not existing.version and info.version:
            existing.version = info.version
        existing.status, existing.error = "ready", ""
        _activate(session, existing)
        return existing
    row = JdbcDriver(
        driver=info.driver,
        sha256=info.sha256,
        filename=PurePosixPath(filename.replace("\\", "/")).name[:255] or "driver.jar",
        version=info.version,
        driver_class=info.driver_class,
        size=info.size,
        source="upload",
        status="ready",
        content=content,
        created_at=now,
        created_by=actor,
    )
    session.add(row)
    session.flush()
    _activate(session, row)
    return row


def activate(session: Session, driver_id: str, *, actor: str, now: datetime) -> JdbcDriver:

    row = session.get(JdbcDriver, driver_id)
    if row is None:
        raise NotFoundError("驱动不存在")
    lock_driver(session, row.driver)
    row = session.get(
        JdbcDriver, driver_id, options=[undefer(JdbcDriver.content)], populate_existing=True
    )
    if row is None:
        raise NotFoundError("驱动不存在")
    if row.status != "ready" or not row.sha256 or not row.content:
        raise InvalidRequestError("这个驱动版本尚未就绪或文件不可用，无法启用")
    _activate(session, row)
    return row


def request_download(session: Session, driver: str, *, actor: str, now: datetime) -> JdbcDriver:

    entry = CATALOG.get(driver)
    if entry is None or not entry.download_url:
        raise InvalidRequestError("这个驱动没有可自动下载的官方地址，只能上传")
    lock_driver(session, driver)
    current = session.scalar(
        select(JdbcDriver).where(
            JdbcDriver.driver == driver,
            (JdbcDriver.status == "downloading")
            | (JdbcDriver.active & (JdbcDriver.sha256 == entry.download_sha256)),
        )
    )
    if current is not None:
        return current
    session.execute(
        sql_delete(JdbcDriver).where(JdbcDriver.driver == driver, JdbcDriver.status == "failed")
    )
    row = JdbcDriver(
        driver=driver,
        filename=entry.download_url.rsplit("/", 1)[-1],
        version=entry.download_version,
        driver_class=entry.driver_class,
        source="download",
        status="downloading",
        created_at=now,
        created_by=actor,
    )
    session.add(row)
    session.flush()
    return row


def _fetch(session: Session, url: str) -> bytes:
    check_outbound_url(url, outbound_policy.rules(session))
    chunks: list[bytes] = []
    size = 0
    with _client() as http, http.stream("GET", url) as response:
        response.raise_for_status()
        for chunk in response.iter_bytes():
            size += len(chunk)
            if size > MAX_JAR_BYTES:
                raise InvalidRequestError(f"下载的文件超过 {MAX_JAR_BYTES // (1024 * 1024)} MB")
            chunks.append(chunk)
    return b"".join(chunks)


def _source_error(url: str, exc: OutboundHostDeniedError | httpx.HTTPError) -> str:

    host = urlsplit(url).hostname or "下载源"
    if isinstance(exc, OutboundHostDeniedError):
        return outbound_denial_message(url, exc)
    if isinstance(exc, httpx.HTTPStatusError):
        status = exc.response.status_code
        if 300 <= status < 400:
            return f"{host}：下载源返回 HTTP {status} 重定向，出于安全原因未跟随"
        return f"{host}：下载源返回 HTTP {status}"
    return f"{host}：网络请求失败（{type(exc).__name__}），请检查服务器网络或代理"


def _download(session: Session, entry: CatalogEntry) -> tuple[bytes, JarInfo]:

    errors: list[str] = []
    for url in dict.fromkeys((entry.download_url, *entry.fallback_urls)):
        try:
            content = _fetch(session, url)
        except (OutboundHostDeniedError, httpx.HTTPError) as exc:
            errors.append(_source_error(url, exc))
            continue
        actual = hashlib.sha256(content).hexdigest()
        if actual != entry.download_sha256:
            raise InvalidRequestError(
                f"校验和不符：期望 {entry.download_sha256}，实际 {actual}；已停止下载"
            )
        info = inspect_jar(content, url.rsplit("/", 1)[-1])
        if info.driver != entry.id:
            raise InvalidRequestError("下载文件的驱动类型与目录不符；已停止下载")
        return content, info
    raise InvalidRequestError(
        "官方来源均下载失败：" + "；".join(errors) + "。可从官方地址下载后上传"
    )


def run_downloads(session: Session, *, now: datetime) -> None:

    pending = session.execute(
        select(JdbcDriver.id, JdbcDriver.driver)
        .where(JdbcDriver.status == "downloading")
        .order_by(JdbcDriver.driver, JdbcDriver.id)
    ).all()
    for row_id, driver in pending:
        entry = CATALOG[driver]
        content: bytes | None = None
        error = ""
        try:
            content, info = _download(session, entry)
        except InvalidRequestError as exc:
            error = str(exc)
        except Exception as exc:  # noqa: BLE001
            error = f"下载失败：{type(exc).__name__}: {str(exc)[:300]}"

        lock_driver(session, driver)
        row = session.get(JdbcDriver, row_id, with_for_update=True, populate_existing=True)
        if row is None or row.status != "downloading":
            continue
        if error or content is None:
            row.status, row.error = "failed", error
            session.flush()
            continue
        row.sha256, row.size, row.content = info.sha256, info.size, content
        row.version, row.driver_class = info.version or row.version, info.driver_class
        row.status, row.error = "ready", ""
        session.flush()
        _activate(session, row)


def delete(session: Session, driver_id: str) -> JdbcDriver:
    row = session.get(JdbcDriver, driver_id)
    if row is None:
        raise NotFoundError("驱动不存在")
    lock_driver(session, row.driver)
    row = session.get(JdbcDriver, driver_id, populate_existing=True)
    if row is None:
        raise NotFoundError("驱动不存在")

    session.execute(
        insert(JdbcDriverBootstrap)
        .values(driver=row.driver, sha256=row.sha256 or "", filename=row.filename)
        .on_conflict_do_nothing(index_elements=[JdbcDriverBootstrap.driver])
    )
    session.delete(row)
    session.flush()
    return row


def rows(session: Session) -> list[JdbcDriver]:
    return list(session.scalars(select(JdbcDriver).order_by(JdbcDriver.created_at)))


def active(session: Session) -> list[JdbcDriver]:
    return list(
        session.scalars(
            select(JdbcDriver)
            .where(JdbcDriver.active, JdbcDriver.status == "ready")
            .order_by(JdbcDriver.driver)
        )
    )


def content(session: Session, sha256: str) -> bytes | None:

    row = session.scalar(
        select(JdbcDriver)
        .options(undefer(JdbcDriver.content))
        .where(JdbcDriver.sha256 == sha256, JdbcDriver.active, JdbcDriver.status == "ready")
    )
    return row.content if row is not None else None


def driver_class(session: Session, sha256: str) -> str | None:
    return session.scalar(
        select(JdbcDriver.driver_class).where(
            JdbcDriver.sha256 == sha256, JdbcDriver.status == "ready"
        )
    )
