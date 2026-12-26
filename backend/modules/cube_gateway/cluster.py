from __future__ import annotations

import hashlib
import re
import secrets
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from urllib.parse import unquote, urlsplit

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from contracts.cube_cluster import (
    ROLE_SERVICES,
    ClusterOverview,
    InstanceOut,
    InstanceRuntime,
    InstanceState,
    JdbcDriverRef,
    NodeHeartbeat,
    NodeJoin,
    NodeJoinOut,
    NodeOut,
    NodeRuntime,
    TargetVersion,
)
from contracts.errors import (
    ConflictError,
    ErrorCode,
    ForbiddenError,
    InvalidRequestError,
    UnauthenticatedError,
    not_found,
)
from contracts.semantic_server import SERVICES
from core.settings import get_settings
from db.models import CubeCluster, CubeInstance, CubeJoinToken, CubeNode, CubeRollingJob
from modules.cube_gateway import releases, runtime_config, versions
from modules.data_platform import jdbc_drivers

DEFAULT_CLUSTER = "default"
LOCAL_NODE = runtime_config.LOCAL_NODE
OFFLINE_AFTER = runtime_config.OFFLINE_AFTER
CACHE_SECONDS = 5.0
_ROLE_NAMES = {"primary": "主节点", "extension": "扩展节点"}


@dataclass(frozen=True)
class Caller:
    role: str
    cluster_id: str
    token_id: str | None
    local: bool


LOCAL = Caller(role="primary", cluster_id=DEFAULT_CLUSTER, token_id=None, local=True)


_clock = time.monotonic


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


_URL = re.compile(r"^https?://[^\s/]+(/[^\s]*)?$")


def _public_api_url(session: Session) -> str:

    row = session.get(CubeCluster, DEFAULT_CLUSTER)
    return ((row.public_api_url if row else None) or get_settings().public_api_url).rstrip("/")


def set_public_api_url(session: Session, url: str) -> None:
    url = url.strip().rstrip("/")
    if url and not _URL.match(url):
        raise InvalidRequestError(
            "平台地址要以 http:// 或 https:// 开头，如 http://10.0.0.1:8024/api/v1"
        )
    row = session.get(CubeCluster, DEFAULT_CLUSTER, with_for_update=True)
    if row is None:
        raise not_found(ErrorCode.INVALID_CONFIG, "默认集群不存在")
    row.public_api_url = url or None
    session.flush()


def _mirrored(image: str) -> str:

    mirror = get_settings().cube_image_mirror.strip().rstrip("/")
    return f"{mirror}/{image}" if mirror else image


def join_command(session: Session, role: str, token: str) -> str:

    platform = _public_api_url(session)
    settings = get_settings()
    mirror = settings.cube_image_mirror.strip().rstrip("/")

    agent = settings.cube_agent_image.strip()
    return (
        f'curl -fsSL -H "X-Shuzi-Join-Token: {token}" {platform}/internal/cube/node-compose'
        " -o compose.yml && \\\n"
        f"SHUZI_PLATFORM_URL={platform} SHUZI_JOIN_TOKEN={token} "
        + (f"SHUZI_AGENT_IMAGE={agent} " if agent else "")
        + (f"CUBE_IMAGE_MIRROR={mirror} " if mirror else "")
        + "SHUZI_NODE_ADDRESS=<本机内网地址> \\\n"
        f"docker compose -f compose.yml --profile {role} up -d"
    )


def remote_ready(session: Session) -> None:

    settings = get_settings()
    missing = [
        name
        for name, value in (
            ("CUBE_NODE_DB_URL", settings.cube_node_db_url),
            ("CUBE_AGENT_SECRET", settings.cube_agent_secret),
            ("CUBE_AGENT_IMAGE", settings.cube_agent_image.strip()),
        )
        if len(value.encode()) < (32 if name == "CUBE_AGENT_SECRET" else 1)
    ]
    if not _public_api_url(session):
        missing.append("平台地址（页面上设置，或环境变量 SHUZI_PUBLIC_API_URL）")
    if missing:
        raise InvalidRequestError(f"还没配置 {'、'.join(missing)}，不能添加远程机器")


def create_token(session: Session, *, role: str, actor: str) -> tuple[str, CubeJoinToken]:
    token = "sjt_" + secrets.token_urlsafe(32)
    row = CubeJoinToken(
        cluster_id=DEFAULT_CLUSTER,
        role=role,
        token_hash=_hash(token),
        prefix=token[:8],
        created_by=actor,
    )
    session.add(row)
    session.flush()
    return token, row


def list_tokens(session: Session) -> list[CubeJoinToken]:
    return list(
        session.scalars(
            select(CubeJoinToken)
            .where(CubeJoinToken.cluster_id == DEFAULT_CLUSTER)
            .order_by(CubeJoinToken.created_at.desc())
        )
    )


def revoke_token(session: Session, token_id: str, *, now: datetime) -> CubeJoinToken:
    row = session.get(CubeJoinToken, token_id)
    if row is None:
        raise not_found(ErrorCode.INVALID_CONFIG, "注册令牌不存在")
    row.revoked_at = row.revoked_at or now
    session.flush()
    clear_cache()
    return row


def authenticate(session: Session, *, token: str | None, secret_ok: bool, now: datetime) -> Caller:
    if token:
        row = session.scalar(select(CubeJoinToken).where(CubeJoinToken.token_hash == _hash(token)))
        if row is None or row.revoked_at is not None:
            raise UnauthenticatedError("注册令牌无效或已作废")
        row.last_used_at = now
        return Caller(role=row.role, cluster_id=row.cluster_id, token_id=row.id, local=False)
    if secret_ok:
        return LOCAL
    raise UnauthenticatedError("需要注册令牌或 Cube 服务身份")


def _node_for(session: Session, caller: Caller, node_id: str | None) -> CubeNode | None:

    if not caller.local and not node_id:
        raise InvalidRequestError("缺少机器 id")
    node = session.get(CubeNode, LOCAL_NODE if caller.local else node_id)
    if node is None:
        if caller.local:
            return None
        raise ForbiddenError("机器未注册：重新执行加入命令")
    if node.removed:
        raise ForbiddenError("机器已被移除：删除它的 cube-runtime 卷后重新执行加入命令")
    if not caller.local and (
        node.cluster_id != caller.cluster_id or node.token_id != caller.token_id
    ):
        raise ForbiddenError("这台机器不是用这个令牌加入的")
    return node


def _secrets(session: Session, caller: Caller) -> dict[str, str]:
    remote_ready(session)
    settings = get_settings()
    db = urlsplit(settings.cube_node_db_url)
    out = {
        "CUBEJS_API_SECRET": settings.cube_api_secret,
        "CUBEJS_DB_HOST": db.hostname or "",
        "CUBEJS_DB_PORT": str(db.port or 5432),
        "CUBEJS_DB_NAME": db.path.lstrip("/"),
        "CUBEJS_DB_USER": unquote(db.username or ""),
        "CUBEJS_DB_PASS": unquote(db.password or ""),
        "SHUZI_MODEL_API_URL": _public_api_url(session),
    }
    if caller.role == "extension":
        store = session.scalar(
            select(CubeInstance.url)
            .join(CubeNode, CubeNode.id == CubeInstance.node_id)
            .where(
                CubeNode.cluster_id == caller.cluster_id,
                CubeNode.role == "primary",
                CubeNode.removed.is_(False),
                CubeInstance.service == "cubestore",
                CubeInstance.url != "",
            )
        )
        if not store:
            raise InvalidRequestError("主节点还没回报 Cube Store 地址：先启动主节点的配置代理")
        host, sep, port = store.rpartition(":")
        out["CUBEJS_CUBESTORE_HOST"] = host if sep else store
        out["CUBEJS_CUBESTORE_PORT"] = port if sep else "3030"
    return out


def join(session: Session, caller: Caller, body: NodeJoin, *, now: datetime) -> NodeJoinOut:
    allowed = ROLE_SERVICES[caller.role]
    rejected = [item.service for item in body.instances if item.service not in allowed]
    if rejected:
        raise InvalidRequestError(f"{_ROLE_NAMES[caller.role]}不能运行 {'、'.join(rejected)}")
    node_id = LOCAL_NODE if caller.local else body.node_id
    if not caller.local and node_id == LOCAL_NODE:
        raise InvalidRequestError("机器 id local 留给与平台同机的主节点")
    granted = {} if caller.local else _secrets(session, caller)

    node = session.get(CubeNode, node_id)
    if node is not None and node.removed:
        raise ForbiddenError("机器已被移除：删除它的 cube-runtime 卷后重新执行加入命令")
    if node is not None and not caller.local and node.token_id not in (None, caller.token_id):
        previous = session.get(CubeJoinToken, node.token_id)
        if previous is not None and previous.revoked_at is None:
            raise ForbiddenError("这个机器 id 已由另一个有效令牌加入；要换令牌先作废原来的")
    if caller.role == "primary":
        other = session.scalar(
            select(CubeNode.id).where(
                CubeNode.cluster_id == caller.cluster_id,
                CubeNode.role == "primary",
                CubeNode.removed.is_(False),
                CubeNode.id != node_id,
            )
        )
        if other:
            raise InvalidRequestError(f"集群已有主节点 {other}，一个集群只能有一个主节点")
    if node is None:
        node = CubeNode(id=node_id, cluster_id=caller.cluster_id, role=caller.role)
        session.add(node)
    elif node.role != caller.role or node.cluster_id != caller.cluster_id:
        raise InvalidRequestError("这台机器已按另一个角色加入")
    node.hostname = body.hostname
    node.address = body.address
    node.agent_version = body.agent_version
    node.token_id = caller.token_id
    node.last_seen_at = now
    session.flush()
    for item in body.instances:
        statement = insert(CubeInstance).values(
            id=f"{node_id}:{item.service}", node_id=node_id, service=item.service, url=item.url
        )
        session.execute(
            statement.on_conflict_do_update(
                index_elements=[CubeInstance.id], set_={"url": item.url}
            )
        )
    session.flush()
    return NodeJoinOut(
        node_id=node_id, cluster_id=caller.cluster_id, role=caller.role, secrets=granted
    )


def _target_version(session: Session) -> str:
    cluster = session.get(CubeCluster, DEFAULT_CLUSTER)
    return cluster.target_version if cluster else versions.DEFAULT_VERSION


def target_version(session: Session) -> TargetVersion:

    local = session.get(CubeInstance, f"{LOCAL_NODE}:cube", populate_existing=True)
    job = session.scalars(
        select(CubeRollingJob)
        .where(
            CubeRollingJob.cluster_id == DEFAULT_CLUSTER,
            CubeRollingJob.kind == "upgrade",
            CubeRollingJob.status == "running",
        )
        .execution_options(populate_existing=True)
    ).first()
    local_id = f"{LOCAL_NODE}:cube"
    if job is not None and local_id in job.instances[job.position :]:
        ready = (
            job.instances[job.position] == local_id
            and job.step == "waiting_pipeline"
            and local is not None
            and local.target_version == job.target_version
        )
        if not ready:
            raise ConflictError(
                "Cube 升级尚未进行到本机部署：等待远程试点和本机排空完成",
                params={"target_version": job.target_version},
            )
    item = releases.version(
        session, (local.target_version if local else None) or _target_version(session)
    )
    return TargetVersion(
        version=item.version,
        cube_image=_mirrored(item.cube_image),
        cubestore_image=_mirrored(item.cubestore_image),
    )


def _instances(session: Session, node_ids: list[str]) -> list[CubeInstance]:
    return list(
        session.scalars(
            select(CubeInstance)
            .where(CubeInstance.node_id.in_(node_ids))
            .order_by(CubeInstance.id)
            .execution_options(populate_existing=True)
        )
    )


def node_runtime(session: Session, caller: Caller, node_id: str | None = None) -> NodeRuntime:
    node = _node_for(session, caller, node_id)
    target = _target_version(session)
    revision, _ = runtime_config.rendered(session, target)
    instances = {i.service: i for i in _instances(session, [node.id])} if node else {}

    names = [s for s in SERVICES if s in instances] if instances else list(SERVICES)
    if not instances and not caller.local:
        names = []
    services = {}
    for service in names:
        instance = instances.get(service)
        version = (instance.target_version if instance else None) or target
        item = releases.version(session, version)

        env = runtime_config.rendered(session, version)[1][service]
        services[service] = InstanceRuntime(
            env=env,
            env_hash=runtime_config.env_hash(env),
            generation=instance.generation if instance else 0,
            version=version,
            image=_mirrored(item.cubestore_image if service == "cubestore" else item.cube_image),
        )
    jdbc = [
        JdbcDriverRef(driver=row.driver, sha256=row.sha256)
        for row in jdbc_drivers.active(session)
        if row.sha256
    ]
    return NodeRuntime(revision=revision, services=services, jdbc=jdbc)


def _jar_names(names: list[str]) -> list[str]:

    return [name for name in names if jdbc_drivers.parse_jar_name(name) is not None]


def record_heartbeat(
    session: Session, caller: Caller, body: NodeHeartbeat, *, now: datetime
) -> None:
    node = _node_for(session, caller, body.node_id)
    if node is None:
        session.execute(
            insert(CubeNode)
            .values(id=LOCAL_NODE, cluster_id=DEFAULT_CLUSTER, role="primary")
            .on_conflict_do_nothing()
        )
        node = session.get(CubeNode, LOCAL_NODE)
        assert node is not None
    node.last_seen_at = now
    node.deployment_mode = body.deployment_mode
    if body.agent_version:
        node.agent_version = body.agent_version
    if body.cube_js:
        node.cube_js_hash = body.cube_js
    if body.jars is not None:
        node.jars = _jar_names(body.jars)
        node.jars_error = body.jars_error
    allowed = ROLE_SERVICES[node.role]
    for service, item in body.services.items():
        if service not in allowed:
            raise InvalidRequestError(f"{_ROLE_NAMES[node.role]}不能运行 {service}")
        values: dict[str, object] = {
            "running_generation": item.generation,
            "env_hash": item.env_hash,
            "started_at": item.started_at,
            "fallback": item.fallback,
            "error": item.error,
            "reported_at": now,
        }
        if item.version:
            values["version"] = item.version
        if item.jars is not None:
            values["jars"] = _jar_names(item.jars.split(","))
        if item.ready is not None:
            values["ready"] = item.ready
            if item.ready:
                values["ever_ready"] = True
        statement = insert(CubeInstance).values(
            id=f"{node.id}:{service}", node_id=node.id, service=service, **values
        )
        session.execute(
            statement.on_conflict_do_update(index_elements=[CubeInstance.id], set_=values)
        )
    session.flush()


def _stale(node: CubeNode, now: datetime, revoked: set[str]) -> bool:
    return (
        (node.token_id is not None and node.token_id in revoked)
        or node.last_seen_at is None
        or now - node.last_seen_at > OFFLINE_AFTER
    )


def _state(instance: CubeInstance, stale: bool, now: datetime) -> InstanceState:
    if instance.drained:
        return "drained"
    if stale:
        return "offline"
    if instance.reported_at is None:
        return "joining"

    if now - instance.reported_at > OFFLINE_AFTER:
        return "offline"
    if instance.service != "cube" or instance.ready:
        return "online"
    return "offline" if instance.ever_ready else "joining"


def _reference_cube_js(session: Session) -> str | None:

    return session.scalar(select(CubeNode.cube_js_hash).where(CubeNode.id == LOCAL_NODE))


def _cube_js_drifted(hash_: str | None, reference: str | None) -> bool:

    return bool(hash_ and reference and hash_ != reference)


def _revoked(session: Session) -> set[str]:
    return set(
        session.scalars(select(CubeJoinToken.id).where(CubeJoinToken.revoked_at.is_not(None)))
    )


def overview(session: Session, *, now: datetime) -> ClusterOverview:
    cluster = session.get(CubeCluster, DEFAULT_CLUSTER, populate_existing=True)
    target = cluster.target_version if cluster else versions.DEFAULT_VERSION
    nodes = list(
        session.scalars(
            select(CubeNode)
            .where(CubeNode.cluster_id == DEFAULT_CLUSTER, CubeNode.removed.is_(False))
            .order_by((CubeNode.role == "primary").desc(), CubeNode.id)
            .execution_options(populate_existing=True)
        )
    )
    by_node: dict[str, list[CubeInstance]] = {}
    for instance in _instances(session, [n.id for n in nodes]):
        by_node.setdefault(instance.node_id, []).append(instance)
    revoked = _revoked(session)
    reference = _reference_cube_js(session)
    running: set[str] = set()
    out = []
    for node in nodes:
        drifted = _cube_js_drifted(node.cube_js_hash, reference)
        stale = _stale(node, now, revoked)
        instances = []
        for instance in by_node.get(node.id, []):
            expected = instance.target_version or target
            if instance.version:
                running.add(instance.version)
            instances.append(
                InstanceOut(
                    id=instance.id,
                    service=instance.service,
                    url=instance.url,
                    state=_state(instance, stale, now),
                    version=instance.version,
                    target_version=expected,
                    version_mismatch=bool(instance.version) and instance.version != expected,
                    drained=instance.drained,
                    generation=instance.generation,
                    running_generation=instance.running_generation,
                    started_at=instance.started_at,
                    fallback=instance.fallback,
                    error=instance.error,
                )
            )
        out.append(
            NodeOut(
                id=node.id,
                role=node.role,
                hostname=node.hostname,
                address=node.address,
                agent_version=node.agent_version,
                last_seen_at=node.last_seen_at,
                online=not stale,
                local=node.id == LOCAL_NODE,
                deployment_mode=node.deployment_mode,
                deployment_online=not stale and node.deployment_mode in ("agent", "host"),
                cube_js_mismatch=drifted,
                instances=instances,
            )
        )
    mismatch = len(running) > 1 or any(i.version_mismatch for n in out for i in n.instances)
    return ClusterOverview(
        public_api_url=_public_api_url(session),
        id=DEFAULT_CLUSTER,
        name=cluster.name if cluster else "",
        target_version=target,
        version_mismatch=mismatch,
        nodes=out,
    )


def sql_hosts(session: Session, *, now: datetime) -> list[str]:

    return [
        node.address
        for node in overview(session, now=now).nodes
        if not node.local
        and node.address
        and any(i.service == "cube" and i.state == "online" for i in node.instances)
    ]


def _instance(session: Session, instance_id: str) -> CubeInstance:
    row = session.get(CubeInstance, instance_id, with_for_update=True)
    if row is None:
        raise not_found(ErrorCode.INVALID_CONFIG, f"实例 {instance_id} 不存在")
    return row


def drain(session: Session, instance_id: str, drained: bool) -> CubeInstance:
    row = _instance(session, instance_id)
    expected = row.target_version or _target_version(session)
    if not drained and row.version and row.version != expected:
        raise InvalidRequestError(
            f"{instance_id} 跑的是 {row.version}，期望 {expected}：等它换好版本再恢复分流"
        )
    row.drained = drained
    session.flush()
    clear_cache()
    return row


def restart_instance(session: Session, instance_id: str) -> int:
    row = _instance(session, instance_id)
    row.generation += 1
    session.flush()
    return row.generation


def request_restart(session: Session, services: list[str]) -> dict[str, int]:

    rows = session.scalars(
        select(CubeInstance)
        .join(CubeNode, CubeNode.id == CubeInstance.node_id)
        .where(
            CubeNode.cluster_id == DEFAULT_CLUSTER,
            CubeNode.removed.is_(False),
            CubeInstance.service.in_(services),
        )
        .with_for_update(of=CubeInstance)
    ).all()
    result = dict.fromkeys(services, 0)
    for row in rows:
        row.generation += 1
        if row.node_id == LOCAL_NODE:
            result[row.service] = row.generation
    session.flush()
    return result


def remove_node(session: Session, node_id: str) -> None:
    if node_id == LOCAL_NODE:
        raise InvalidRequestError("与平台同机的主节点不能移除")
    node = session.get(CubeNode, node_id)
    if node is None:
        raise not_found(ErrorCode.INVALID_CONFIG, f"机器 {node_id} 不存在")
    node.removed = True
    session.flush()
    clear_cache()


_cache: tuple[float, list[str], dict[str, str], str] | None = None


def clear_cache() -> None:
    global _cache
    _cache = None


def _snapshot(session: Session) -> tuple[float, list[str], dict[str, str], str]:
    global _cache
    at = _clock()
    if _cache is not None and at - _cache[0] < CACHE_SECONDS:
        return _cache
    now = _utcnow()
    target = _target_version(session)
    rows = session.execute(
        select(
            CubeInstance.url,
            CubeInstance.version,
            CubeInstance.ready,
            CubeInstance.drained,
            CubeInstance.reported_at,
            CubeNode.last_seen_at,
            CubeNode.cube_js_hash,
            CubeJoinToken.revoked_at,
        )
        .join(CubeNode, CubeNode.id == CubeInstance.node_id)
        .outerjoin(CubeJoinToken, CubeJoinToken.id == CubeNode.token_id)
        .where(
            CubeNode.cluster_id == DEFAULT_CLUSTER,
            CubeNode.removed.is_(False),
            CubeInstance.service == "cube",
            CubeInstance.url != "",
        )
    ).all()
    reference = _reference_cube_js(session)
    online = sorted(
        row.url.rstrip("/")
        for row in rows
        if row.ready
        and not _cube_js_drifted(row.cube_js_hash, reference)
        and not row.drained
        and row.revoked_at is None
        and row.last_seen_at is not None
        and now - row.last_seen_at <= OFFLINE_AFTER
        and row.reported_at is not None
        and now - row.reported_at <= OFFLINE_AFTER
    )
    known = {row.url.rstrip("/"): row.version or target for row in rows}
    _cache = (at, online, known, target)
    return _cache


def query_urls(session: Session, fallback: list[str]) -> list[str]:

    return _snapshot(session)[1] or fallback


def instance_version(session: Session, url: str) -> str:

    _, _, known, target = _snapshot(session)
    return known.get(url.rstrip("/"), target)
