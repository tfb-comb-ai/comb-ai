from __future__ import annotations

import json
import sys
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from db.models import AuditLog, JdbcDriver, JdbcDriverBootstrap
from modules.data_platform import jdbc_drivers

RESOURCE_DIR = Path(__file__).resolve().parents[2] / "resources" / "jdbc"
ACTOR = "system:bundled"

BUNDLED_SHA256 = {
    "impala-jdbc": "ca492b4ad303ea6f94a08214717e20b0b874bb3612c96d8274f8f4a145cbbe2b",
}


@dataclass(frozen=True)
class BootstrapResult:
    installed: tuple[str, ...]
    skipped: tuple[str, ...]


@dataclass(frozen=True)
class BundledDriver:
    filename: str
    info: jdbc_drivers.JarInfo


def _read(path: Path) -> bytes:
    if path.is_symlink():
        raise InvalidRequestError(f"预置驱动 {path.name} 不能是符号链接")
    try:
        with path.open("rb") as stream:
            return stream.read(jdbc_drivers.MAX_JAR_BYTES + 1)
    except OSError:
        raise InvalidRequestError(f"无法读取预置驱动 {path.name}") from None


def _verify(info: jdbc_drivers.JarInfo) -> None:
    expected = BUNDLED_SHA256.get(info.driver)
    if expected and info.sha256 != expected:
        raise InvalidRequestError(f"预置 {info.driver} 驱动与项目默认包 SHA256 不符")


@lru_cache(maxsize=32)
def _cached_info(path: str, _signature: tuple[int, int, int, int, int]) -> jdbc_drivers.JarInfo:
    resource = Path(path)
    return jdbc_drivers.inspect_jar(_read(resource), resource.name)


def defaults(*, directory: Path | None = None) -> dict[str, BundledDriver]:

    directory = RESOURCE_DIR if directory is None else directory
    if directory.is_symlink():
        raise InvalidRequestError("预置驱动目录不能是符号链接")
    result: dict[str, BundledDriver] = {}
    for path in sorted(directory.glob("*.jar")):
        if path.is_symlink():
            raise InvalidRequestError(f"预置驱动 {path.name} 不能是符号链接")
        try:
            stat = path.stat()
        except OSError:
            raise InvalidRequestError(f"无法读取预置驱动 {path.name}") from None
        signature = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
        info = _cached_info(str(path.absolute()), signature)
        if info.driver in result:
            raise InvalidRequestError(f"预置目录包含重复的 {info.driver} 驱动，请仅保留一份 JAR")
        _verify(info)
        result[info.driver] = BundledDriver(filename=path.name, info=info)
    return result


def restore(
    session: Session,
    driver: str,
    *,
    actor: str,
    now: datetime,
    directory: Path | None = None,
) -> JdbcDriver:

    directory = RESOURCE_DIR if directory is None else directory
    bundled = defaults(directory=directory).get(driver)
    if bundled is None:
        raise InvalidRequestError("这个驱动没有随平台提供的默认包")
    content = _read(directory / bundled.filename)
    info = jdbc_drivers.inspect_jar(content, bundled.filename)
    _verify(info)
    if info.driver != driver or info.sha256 != bundled.info.sha256:
        raise InvalidRequestError("预置驱动文件在读取时发生变化，请重试")
    return jdbc_drivers.upload(session, content, bundled.filename, actor=actor, now=now)


def initialize(
    session: Session, *, directory: Path | None = None, now: datetime
) -> BootstrapResult:

    directory = RESOURCE_DIR if directory is None else directory
    bundles: list[tuple[str, bytes, jdbc_drivers.JarInfo]] = []
    for driver, bundled in sorted(defaults(directory=directory).items()):
        content = _read(directory / bundled.filename)
        info = jdbc_drivers.inspect_jar(content, bundled.filename)
        _verify(info)
        if info.driver != driver or info.sha256 != bundled.info.sha256:
            raise InvalidRequestError("预置驱动文件在读取时发生变化，请重试")
        bundles.append((bundled.filename, content, info))

    installed: list[str] = []
    skipped: list[str] = []
    for filename, content, info in bundles:
        jdbc_drivers.lock_driver(session, info.driver)
        claimed = session.scalar(
            insert(JdbcDriverBootstrap)
            .values(driver=info.driver, sha256=info.sha256, filename=filename, processed_at=now)
            .on_conflict_do_nothing(index_elements=[JdbcDriverBootstrap.driver])
            .returning(JdbcDriverBootstrap.driver)
        )
        if claimed is None:
            skipped.append(info.driver)
            continue
        existing = session.scalar(select(JdbcDriver.id).where(JdbcDriver.driver == info.driver))
        if existing is not None:
            skipped.append(info.driver)
            action = "driver.bootstrap_skipped"
        else:
            session.add(
                JdbcDriver(
                    driver=info.driver,
                    sha256=info.sha256,
                    filename=filename,
                    version=info.version,
                    driver_class=info.driver_class,
                    size=info.size,
                    source="upload",
                    status="ready",
                    active=True,
                    content=content,
                    created_at=now,
                    created_by=ACTOR,
                )
            )
            installed.append(info.driver)
            action = "driver.bootstrap"
        session.add(
            AuditLog(
                actor_type="system",
                actor_id=ACTOR,
                action=action,
                resource=info.driver,
                detail={"sha256": info.sha256, "filename": filename, "version": info.version},
            )
        )
        session.flush()
    return BootstrapResult(installed=tuple(installed), skipped=tuple(skipped))


def main() -> int:

    from db.session import session_scope

    try:
        with session_scope() as session:
            result = initialize(session, now=datetime.now(timezone.utc))
    except InvalidRequestError as exc:
        print(f"预置 JDBC 初始化失败：{exc}", file=sys.stderr)
        return 1
    except Exception:
        print("预置 JDBC 初始化失败：无法完成控制库事务", file=sys.stderr)
        return 1
    print(json.dumps(asdict(result), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
