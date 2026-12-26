import secrets
from datetime import datetime, timezone
from pathlib import Path as FilePath
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Header, Path, Query
from fastapi.responses import PlainTextResponse, Response
from sqlalchemy.orm import Session

from apps.api.deps import SessionDep, principal_from_credential, require_legal
from contracts.cube_cluster import (
    LocalDeployment,
    LocalDeploymentLog,
    LocalDeploymentResult,
    NodeHeartbeat,
    NodeJoin,
    NodeJoinOut,
    NodeRuntime,
    TargetVersion,
)
from contracts.cube_ops import CubeLogBatch, CubeSqlAuth, CubeSqlSession
from contracts.errors import (
    ConflictError,
    ForbiddenError,
    InvalidQueryError,
    NotFoundError,
    RateLimitedError,
    UnauthenticatedError,
)
from core.logging import get_logger
from core.settings import get_settings
from db.models import AppUser, SemanticModel
from modules.cube_gateway import cluster, engine_log, execution, local_deployment, registry
from modules.data_platform import cube_driver, jdbc_drivers, member_sql, snapshot_readers, warehouse
from modules.governance import row_policy, signup, space_connections, users
from modules.governance.cube_context import bind
from modules.governance.execution import bind_credential_use
from modules.governance.report_access import Throttle

router = APIRouter(tags=["internal"], include_in_schema=False)
logger = get_logger(__name__)


_pg_port_throttle = Throttle(get_settings().pg_port_queries_per_minute)


def _secret_ok(credential: str | None) -> bool:
    secret = get_settings().cube_api_secret
    return (
        len(secret.encode()) >= 32
        and bool(credential)
        and secrets.compare_digest(secret, credential or "")
    )


def _authorize(credential: str | None) -> None:
    if not _secret_ok(credential):
        raise UnauthenticatedError("模型仓库需要 Cube 服务身份")


@router.get("/internal/cube/model/{model_key}")
def get_model(
    session: SessionDep,
    model_key: Annotated[str, Path(pattern=r"^[a-f0-9]{64}$")],
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    _authorize(x_cube_model_secret)
    artifact = registry.fetch_model(session, model_key)

    registry.require_whole_sql(artifact)
    return member_sql.for_cube(artifact.model)


@router.get("/internal/cube/datasource/{name}")
def datasource(
    session: SessionDep,
    name: Annotated[
        str,
        Path(pattern=rf"{warehouse.DATASOURCE.pattern}|^tenant_[a-f0-9]{{16}}$"),
    ],
    x_cube_model_secret: Annotated[str | None, Header()] = None,
    drivers: Annotated[str | None, Query(max_length=4000)] = None,
) -> dict[str, Any]:
    """cube.js driverFactory 的回调（数仓直连 spec §4.3）。返回含口令的驱动配置，只给 Cube 身份。

    drivers：这台 Cube 启动时加载的驱动文件名（逗号分隔）；旧 cube.js 不带（驱动管理设计 §3.6）。
    `tenant_*`：非默认租户读查询副本库的只读角色（多租户方案 §5.4），库地址由 Cube 自己的配置给。
    `wh_*`：直连外部库；社区版不带的类型由商业功能 `warehouse_direct` 登记，没登记时 403
    `LICENSE_REQUIRED`。
    """
    _authorize(x_cube_model_secret)
    if name.startswith("tenant_"):
        found = snapshot_readers.credentials(session, name)
        if found is None:
            raise NotFoundError("数据源不存在")
        return {"driver": {"type": "postgres", "user": found[0], "password": found[1]}}
    session.info["tenant_id"] = "default"

    bind_credential_use(session)
    loaded = None if drivers is None else [item for item in drivers.split(",") if item]
    return {"driver": cube_driver.cube_driver(session, name, loaded)}


def _require_warehouse_grants(session: Session, tenant: str, artifact: registry.Artifact) -> None:

    wanted: dict[str, set[tuple[str, str]]] = {}
    sqls: dict[str, list[str]] = {}
    for binding in (artifact.definition.get("bindings") or {}).values():
        if isinstance(binding, dict) and binding.get("registration_id"):
            tables = wanted.setdefault(binding["registration_id"], set())
            if binding.get("table"):
                tables.add((binding.get("schema_name", ""), str(binding["table"])))
            elif isinstance(binding.get("sql"), str):
                sqls.setdefault(binding["registration_id"], []).append(binding["sql"])
    if not wanted:
        return
    model_id = artifact.definition.get("semantic_model")
    model = session.get(SemanticModel, model_id) if isinstance(model_id, str) and model_id else None

    space_id = model.space_id if model is not None else None
    preview = artifact.definition.get("preview")
    if model is None and isinstance(preview, dict) and isinstance(preview.get("space_id"), str):
        space_id = preview["space_id"]
    for registration_id, tables in wanted.items():
        space_connections.require_live_grant(
            session,
            tenant_id=tenant,
            space_id=space_id,
            registration_id=registration_id,
            tables=tables,
            sqls=tuple(sqls.get(registration_id, ())),
        )


@router.get("/internal/cube/row-filter")
def row_filter(
    session: SessionDep,
    tenant: Annotated[str, Query(pattern=r"^[A-Za-z0-9_-]{1,64}$")],
    actor: Annotated[str, Query(min_length=1, max_length=64)],
    model: Annotated[str, Query(pattern=r"^[a-f0-9]{64}$")],
    artifact: Annotated[str, Query(pattern=r"^[A-Za-z0-9_]{1,64}$")],
    actor_type: Annotated[Literal["user", "client"], Query()] = "user",
    view_as: Annotated[str | None, Query(pattern=r"^[A-Za-z0-9_-]{1,36}$")] = None,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    """cube.js queryRewrite 的决定点（行权限 spec §5.1）。租户、产物取自 Cube 的可信上下文。

    `view_as`：试查询「以某人身份查看」，只换算行权限值的那个账号，授权仍按 `actor`
    （同样来自后端签名的上下文 `viewAs`，试查询以外的上下文里没有）。"""
    _authorize(x_cube_model_secret)
    session.info["tenant_id"] = tenant
    used = registry.fetch(session, artifact)
    registry.require_whole_sql(used)
    _require_warehouse_grants(session, tenant, used)
    decision = row_policy.decide(
        session,
        tenant=tenant,
        actor=actor,
        actor_type=actor_type,
        artifact_id=artifact,
        model_key=model,
        view_as=view_as,
    )
    return decision.model_dump(exclude_defaults=True) or {"none": True}


@router.post("/internal/cube/sql-auth")
def sql_auth(
    session: SessionDep,
    body: CubeSqlAuth,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> dict[str, Any]:
    """PG 端口登录（cube.js 的 checkSqlAuth）。授权与快照解析和 JSON API 是同一段代码。

    只收个人访问令牌：BI 工具把密码长期存着，登录签的 JWT 一小时就过期；
    上下文里只留令牌记录 ID，不留明文——Cube 的标准日志会把整个 securityContext 打出来。
    """
    _authorize(x_cube_model_secret)
    if not body.password.startswith(users.TOKEN_PREFIX):
        raise UnauthenticatedError("PG 端口的密码请填个人访问令牌（pat_ 开头）")
    principal = principal_from_credential(session, body.password)
    record = users.access_token_record(session, body.password)
    if record is None or principal.tenant_id != "default":
        raise ForbiddenError("该账号暂不能使用 PG 端口")
    require_legal(session, principal, None)
    bind(session, principal)

    session.info["environment"] = None
    context, artifact_id = execution.sql_connection_context(session, body.user)
    return {**context, "channel": "sql", "artifact": artifact_id, "credential": record.id}


@router.post("/internal/cube/sql-session", status_code=204)
def sql_session(
    session: SessionDep,
    body: CubeSqlSession,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> None:
    """PG 端口每次查询的复查（cube.js queryRewrite）：令牌还有效、快照续上引用。

    连接可以开好几天，登录那一刻的判断不能一直算数：令牌撤销后下一条查询就拒绝。
    模型授权与行权限由紧接着的 row-filter 复查，这里不重复。
    """
    _authorize(x_cube_model_secret)
    session.info["tenant_id"] = body.tenant
    if body.credential is None:
        user = session.get(AppUser, body.actor, populate_existing=True)
        if user is not None and not user.enabled:
            user = None
    else:
        user = users.by_access_token_id(session, body.credential)
    if user is None or user.id != body.actor or user.tenant_id != body.tenant:
        raise UnauthenticatedError("API 令牌已撤销或过期，请换新令牌重新连接")
    if signup.reconsent_required(session, user.id):
        raise ForbiddenError(signup.LEGAL_RECONSENT, params={"reason": "legal_reconsent_required"})
    if body.credential is not None:
        limit = get_settings().pg_port_queries_per_minute
        _pg_port_throttle.limit = limit
        if not _pg_port_throttle.allow(f"{body.tenant}:{body.actor}"):
            raise RateLimitedError(f"PG 端口查询太频繁：每个账号每分钟最多 {limit} 条，请稍后再试")
    try:
        execution.pin_sql_snapshots(session, body.artifact)
    except ConflictError as exc:
        raise ConflictError("连接绑定的数据快照已回收，请重新连接以读取最新数据") from exc


@router.post("/internal/cube/logs", status_code=204)
def post_logs(
    session: SessionDep,
    batch: CubeLogBatch,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> None:
    """cube.js 的 logger 钩子批量回传引擎事件（子项目 2 spec §5）；契约只收白名单字段。"""
    _authorize(x_cube_model_secret)
    engine_log.ingest(session, batch)


@router.get("/internal/cube/refresh-contexts")
def refresh_contexts(
    session: SessionDep,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> list[dict[str, dict[str, Any]]]:
    _authorize(x_cube_model_secret)
    contexts = []
    for model_id, context in registry.published_contexts(session):
        try:
            registry.require_whole_sql(registry.fetch(session, context["artifact"]))
        except InvalidQueryError as exc:
            logger.warning("cube_refresh_skipped", model=model_id, reason=exc.message)
            continue
        contexts.append({"securityContext": context})
    return contexts


NODE_COMPOSE = FilePath(cluster.__file__).parent / "node" / "compose.yml"


def _local_agent_ok(model_secret: str | None, agent_secret: str | None) -> bool:

    expected = get_settings().cube_agent_secret
    if expected:
        return bool(agent_secret) and secrets.compare_digest(expected, agent_secret or "")
    return _secret_ok(model_secret)


def _agent(
    session: Session,
    token: str | None,
    secret: str | None,
    agent_secret: str | None = None,
    *,
    token_only: bool = False,
) -> cluster.Caller:
    return cluster.authenticate(
        session,
        token=token,
        secret_ok=not token_only and _local_agent_ok(secret, agent_secret),
        now=datetime.now(timezone.utc),
    )


def _local_deployer(session: Session, token: str | None, agent_secret: str | None) -> None:

    expected = get_settings().cube_agent_secret
    if not expected or not agent_secret or not secrets.compare_digest(expected, agent_secret):
        raise UnauthenticatedError("需要本机配置代理身份")
    caller = _agent(session, token, None, agent_secret)
    if not caller.local:
        raise ForbiddenError("注册令牌不能操作本机部署")


@router.get("/internal/cube/local-deployment", response_model=LocalDeployment | None)
def get_local_deployment(
    session: SessionDep,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> LocalDeployment | None:
    _local_deployer(session, x_shuzi_join_token, x_shuzi_agent_secret)
    return local_deployment.pending(session)


@router.post("/internal/cube/local-deployment/result", status_code=204)
def post_local_deployment_result(
    session: SessionDep,
    body: LocalDeploymentResult,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> None:
    _local_deployer(session, x_shuzi_join_token, x_shuzi_agent_secret)
    local_deployment.record_result(session, body, now=datetime.now(timezone.utc))


@router.post("/internal/cube/local-deployment/log", status_code=204)
def post_local_deployment_log(
    session: SessionDep,
    body: LocalDeploymentLog,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> None:
    _local_deployer(session, x_shuzi_join_token, x_shuzi_agent_secret)
    local_deployment.record_log(session, body, now=datetime.now(timezone.utc))


@router.post("/internal/cube/nodes/join", response_model=NodeJoinOut)
def join_node(
    session: SessionDep,
    body: NodeJoin,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> NodeJoinOut:
    """登记机器与实例；远程机器换回启动 Cube 需要的密钥，写进它的 secrets.env。"""
    caller = _agent(session, x_shuzi_join_token, x_cube_model_secret, x_shuzi_agent_secret)
    return cluster.join(session, caller, body, now=datetime.now(timezone.utc))


@router.get("/internal/cube/runtime-config", response_model=NodeRuntime)
def get_runtime_config(
    session: SessionDep,
    node: Annotated[str | None, Query(max_length=64)] = None,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> NodeRuntime:
    """配置代理每 5 秒拉一次：本机各实例的 env、重启号、期望镜像。本机代理不带 node。"""
    caller = _agent(session, x_shuzi_join_token, x_cube_model_secret, x_shuzi_agent_secret)
    return cluster.node_runtime(session, caller, node)


@router.post("/internal/cube/runtime-status", status_code=204)
def post_runtime_status(
    session: SessionDep,
    report: NodeHeartbeat,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> None:
    """心跳：各实例的版本、就绪、参数摘要、启动时间、是否回退。"""
    caller = _agent(session, x_shuzi_join_token, x_cube_model_secret, x_shuzi_agent_secret)
    cluster.record_heartbeat(session, caller, report, now=datetime.now(timezone.utc))


@router.get("/internal/cube/jdbc-drivers/{sha256}")
def get_jdbc_driver(
    session: SessionDep,
    sha256: Annotated[str, Path(pattern=r"^[a-f0-9]{64}$")],
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
    x_shuzi_agent_secret: Annotated[str | None, Header()] = None,
) -> Response:
    """配置代理按 runtime-config 的清单拉直连驱动（驱动管理设计 §3.4）。只给启用中的。"""
    _agent(session, x_shuzi_join_token, x_cube_model_secret, x_shuzi_agent_secret)
    content = jdbc_drivers.content(session, sha256)
    if content is None:
        raise NotFoundError("没有这个驱动，或它已被替换")
    return Response(content=content, media_type="application/java-archive")


@router.get("/internal/cube/node-compose", response_class=PlainTextResponse)
def get_node_compose(
    session: SessionDep,
    x_shuzi_join_token: Annotated[str | None, Header()] = None,
) -> str:
    """远程机器的加入命令用令牌下载节点 compose。"""
    _agent(session, x_shuzi_join_token, None, token_only=True)
    return NODE_COMPOSE.read_text()


@router.get("/internal/cube/target-version", response_model=TargetVersion)
def get_target_version(
    session: SessionDep,
    x_cube_model_secret: Annotated[str | None, Header()] = None,
) -> TargetVersion:
    """部署流水线据此选本机 Cube 镜像（本机代理不挂 Docker 套接字，换不了自己的镜像）。"""
    _authorize(x_cube_model_secret)
    return cluster.target_version(session)
