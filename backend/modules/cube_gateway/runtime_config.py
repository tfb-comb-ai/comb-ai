from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.errors import ConflictError, InvalidRequestError
from contracts.semantic_server import (
    SERVICES,
    STATUS_SERVICES,
    ParamCheck,
    SemanticServerOut,
    SemanticServerSave,
    SemanticServerStatus,
    ServiceStatus,
    normalize,
    size_bytes,
)
from db.models import CubeCluster, CubeInstance, CubeNode, SystemSemanticServer
from modules.cube_gateway import releases, versions

Values = dict[str, dict[str, str]]


OFFLINE_AFTER = timedelta(seconds=30)

_SERVICE_GROUPS: dict[str, tuple[str, ...]] = {
    "cube": ("cube",),
    "cube-refresh-worker": ("cube-refresh-worker",),
    "cubestore": ("cubestore",),
}
_PG_SERVICES = ("cube", "cube-refresh-worker")


def _row(session: Session, *, lock: bool = False) -> SystemSemanticServer | None:
    return session.get(SystemSemanticServer, 1, with_for_update=lock, populate_existing=lock)


def _locked(session: Session) -> SystemSemanticServer:

    session.execute(insert(SystemSemanticServer).values(id=1).on_conflict_do_nothing())
    row = _row(session, lock=True)
    assert row is not None
    return row


def _cluster_version(session: Session) -> str:

    cluster = session.get(CubeCluster, "default")
    return cluster.target_version if cluster else versions.DEFAULT_VERSION


def _stored(row: SystemSemanticServer | None) -> Values:
    raw = row.settings if row else {}
    if not isinstance(raw, dict):
        return {}
    return {
        str(group): {str(k): str(v) for k, v in items.items() if v not in (None, "")}
        for group, items in raw.items()
        if isinstance(items, dict)
    }


def catalog(session: Session, version: str) -> tuple[versions.Catalog, ParamCheck]:

    item = versions.catalog(version)
    check = releases.param_check(session, version)
    if check.defaults:
        specs = {
            (group, key): (
                spec.model_copy(update={"default": change.current})
                if (change := check.defaults.get(f"{group}.{key}"))
                else spec
            )
            for (group, key), spec in item.specs.items()
        }
        item = versions.Catalog(specs=specs, renamed=item.renamed)
    return item, check


def split(stored: Values, item: versions.Catalog) -> tuple[Values, Values]:

    values: Values = {}
    used: set[tuple[str, str]] = set()
    for (group, key), spec in item.specs.items():
        for name in (key, *item.renamed.get((group, key), ())):
            raw = stored.get(group, {}).get(name)
            if raw is None:
                continue
            try:
                values.setdefault(group, {})[key] = normalize(spec, raw)
                used.add((group, name))
            except ValueError:
                pass
            break
    inactive: Values = {}
    for group, items in stored.items():
        for name, raw in items.items():
            if (group, name) not in used:
                inactive.setdefault(group, {})[name] = raw
    return values, inactive


def _running(session: Session) -> dict[str, int]:
    rows = session.execute(
        select(CubeInstance.version, func.count())
        .join(CubeNode, CubeNode.id == CubeInstance.node_id)
        .where(CubeNode.cluster_id == "default", CubeInstance.version.is_not(None))
        .group_by(CubeInstance.version)
    )
    return {str(version): int(count) for version, count in rows}


def get(session: Session) -> SemanticServerOut:
    row = _row(session)
    target = _cluster_version(session)
    item, check = catalog(session, target)
    values, inactive = split(_stored(row), item)
    return SemanticServerOut(
        version=target,
        catalog=list(item.specs.values()),
        values=values,
        inactive=inactive,
        running_versions=_running(session),
        check=check,
        revision=row.revision if row else 0,
        updated_by=row.updated_by if row else "",
        updated_at=row.updated_at if row else None,
    )


def _effective(values: Values, item: versions.Catalog, group: str, key: str) -> str | None:
    spec = item.specs.get((group, key))
    if spec is None:
        return None
    return values.get(group, {}).get(key) or spec.default


def validate(values: Values, item: versions.Catalog, version: str) -> Values:

    result: Values = {}
    for group, items in values.items():
        for key, raw in items.items():
            spec = item.specs.get((group, key))
            if spec is None:
                raise InvalidRequestError(f"Cube {version} 的 {group} 里没有可配置的参数 {key}")
            try:
                result.setdefault(group, {})[key] = normalize(spec, raw)
            except ValueError as exc:
                raise InvalidRequestError(str(exc)) from exc
    pool = result.get("cube", {}).get("CUBEJS_DB_MAX_POOL")
    concurrency = _effective(result, item, "cube", "CUBEJS_CONCURRENCY")
    if pool and concurrency and int(pool) < int(concurrency):
        raise InvalidRequestError("快照库连接池不能小于查询并发，否则查询会排队等连接")
    default_limit = _effective(result, item, "cube", "CUBEJS_DB_QUERY_DEFAULT_LIMIT")
    limit = _effective(result, item, "cube", "CUBEJS_DB_QUERY_LIMIT")
    if default_limit and limit and int(default_limit) > int(limit):
        raise InvalidRequestError("默认行数上限不能超过最大行数上限")
    store = result.get("cubestore", {})
    if "CUBESTORE_CACHE_MAX_ENTRY_SIZE" in store or "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE" in store:
        entry = _effective(result, item, "cubestore", "CUBESTORE_CACHE_MAX_ENTRY_SIZE")
        message = _effective(result, item, "cubestore", "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE")
        if entry and message and size_bytes(entry) > size_bytes(message) - 1024**2:
            raise InvalidRequestError("Cube Store 单条缓存上限必须比消息上限至少小 1MiB")
    return result


def save(session: Session, payload: SemanticServerSave, *, actor: str) -> SemanticServerOut:
    row = _locked(session)
    if row.revision != payload.expected_revision:
        raise ConflictError("语义服务器设置已被其他人修改，请刷新后再保存")
    target = _cluster_version(session)
    item, _ = catalog(session, target)
    values = validate(payload.values, item, target)

    _, kept = split(_stored(row), item)
    for group, items in values.items():
        for key in items:
            for name in (key, *item.renamed.get((group, key), ())):
                kept.get(group, {}).pop(name, None)
        kept.setdefault(group, {}).update(items)
    for name in payload.clear:
        group, _, key = name.partition(".")
        kept.get(group, {}).pop(key, None)
    row.settings = {group: items for group, items in kept.items() if items}
    row.revision += 1
    row.updated_by = actor
    row.updated_at = datetime.now(timezone.utc)
    session.flush()
    return get(session)


def render_env(values: dict[str, dict[str, str]], service: str) -> dict[str, str]:
    env: dict[str, str] = {}
    for group in _SERVICE_GROUPS[service]:
        env.update(values.get(group, {}))
    if service in _PG_SERVICES and values.get("pg"):
        env["SHUZI_PG_OPTIONS"] = " ".join(
            f"-c {key}={value}" for key, value in sorted(values["pg"].items())
        )
    concurrency = values.get("cube", {}).get("CUBEJS_CONCURRENCY")
    if service == "cube" and concurrency and "CUBEJS_DB_MAX_POOL" not in env:
        env["CUBEJS_DB_MAX_POOL"] = concurrency
    return env


def env_hash(env: dict[str, str]) -> str:
    body = "\n".join(f"{key}={value}" for key, value in sorted(env.items()))
    return hashlib.sha256(body.encode()).hexdigest()[:16]


def rendered(session: Session, version: str) -> tuple[int, dict[str, dict[str, str]]]:

    row = _row(session)
    item, check = catalog(session, version)
    values, _ = split(_stored(row), item)
    missing = set(check.missing)
    values = {
        group: {k: v for k, v in items.items() if f"{group}.{k}" not in missing}
        for group, items in values.items()
    }
    return (row.revision if row else 0), {s: render_env(values, s) for s in SERVICES}


LOCAL_NODE = "local"


def status(
    session: Session, *, now: datetime, cube_ready: bool | None = None
) -> SemanticServerStatus:

    target = _cluster_version(session)
    node = session.get(CubeNode, LOCAL_NODE, populate_existing=True)
    reports = {
        row.service: row
        for row in session.scalars(
            select(CubeInstance)
            .where(CubeInstance.node_id == LOCAL_NODE)
            .execution_options(populate_existing=True)
        )
    }
    result = []
    for service in STATUS_SERVICES:
        if service == "cube-agent":
            seen = node.last_seen_at if node else None
            result.append(
                ServiceStatus(
                    service=service,
                    online=seen is not None and now - seen <= OFFLINE_AFTER,
                    generation=0,
                    reported_at=seen,
                )
            )
            continue
        report = reports.get(service)
        if report is None:
            result.append(ServiceStatus(service=service, online=False))
            continue

        env = rendered(session, report.target_version or target)[1][service]
        expected_hash = env_hash(env)

        started_with = report.env_hash or (expected_hash if not env else "")
        pending = report.fallback or started_with != expected_hash
        result.append(
            ServiceStatus(
                service=service,
                online=report.reported_at is not None
                and now - report.reported_at <= OFFLINE_AFTER
                and not (service == "cube" and cube_ready is False),
                generation=report.generation,
                running_generation=report.running_generation,
                started_at=report.started_at,
                fallback=report.fallback,
                pending_restart=pending,
                reported_at=report.reported_at,
            )
        )
    return SemanticServerStatus(services=result)


def platform_timeout(session: Session, fallback: float) -> float:

    spec = next(p for p in versions.base_params() if p.key == "cube_timeout_seconds")
    raw = _stored(_row(session)).get("platform", {}).get(spec.key)
    try:
        return float(normalize(spec, raw)) if raw else float(fallback)
    except ValueError:
        return float(fallback)


def cubestore_max_message_size(session: object, fallback: str = "64MiB") -> str:

    try:
        if not isinstance(session, Session):
            return fallback
        spec = next(
            p for p in versions.base_params() if p.key == "CUBESTORE_TRANSPORT_MAX_MESSAGE_SIZE"
        )
        raw = _stored(_row(session)).get("cubestore", {}).get(spec.key)
        return normalize(spec, raw) if raw else (spec.default or fallback)
    except Exception:  # noqa: BLE001
        return fallback
