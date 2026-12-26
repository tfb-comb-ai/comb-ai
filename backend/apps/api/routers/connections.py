from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from apps.api.deps import AdminDep, PrincipalDep, SessionDep
from apps.api.routers.dataset_guards import bind_dataset_space
from apps.api.routers.recycle import DeleteDep
from apps.api.routers.resource_guards import guard_connection
from contracts.connection import (
    WAREHOUSE_KINDS,
    CheckStep,
    CompiledSelect,
    ConnectionCheck,
    ConnectionKindInfo,
    ConnectionSpec,
    ConnectionSummary,
    SchemaRef,
    SelectPlan,
    TableDetail,
    TablePreview,
    TableRef,
)
from contracts.errors import (
    ConflictError,
    ForbiddenError,
    InvalidRequestError,
    LicenseRequiredError,
)
from core.settings import get_settings
from modules.cube_gateway import drivers as cube_drivers
from modules.data_platform import connection as engine
from modules.data_platform import credentials as credential_store
from modules.data_platform import repository, warehouse
from modules.data_platform.connection import PREVIEW_ROWS
from modules.flow.variables import VariablePool
from modules.governance import recycle, space_connections
from modules.governance.audit import record as audit_record
from modules.governance.authorization import (
    has_resource,
    is_signup,
    require_capability,
    require_resource,
)
from modules.governance.spaces import reachable_ids

router = APIRouter(
    prefix="/connections", tags=["connections"], dependencies=[Depends(guard_connection)]
)


BROWSE_MAX_ROWS = 1_000


def _ready(session: SessionDep, spec: ConnectionSpec) -> tuple[ConnectionSpec, str]:

    pool = VariablePool(
        credential_store.resolve(
            session, credential_store.referenced(spec.model_dump_json()), space_id=spec.space_id
        )
    )
    return engine.resolve_secrets(spec, pool.render), pool.render(spec.dsn)


def _for(principal: PrincipalDep, spec: ConnectionSpec) -> ConnectionSpec:

    if principal.is_admin or spec.space_id:
        return spec
    scheme = spec.dsn.split("://", 1)[0]
    return spec.model_copy(update={"dsn": f"{scheme}://***", "ssh": None, "tls": None})


def _summary(record: object, principal: PrincipalDep | None = None) -> ConnectionSummary:
    spec = repository.connection_spec(record)  # type: ignore[arg-type]
    if principal is not None:
        spec = _for(principal, spec)
    return ConnectionSummary(
        spec=spec,
        last_checked_at=(
            record.last_checked_at.isoformat() if record.last_checked_at else None  # type: ignore[attr-defined]
        ),
        last_check_ok=record.last_check_ok,  # type: ignore[attr-defined]
        last_check_error=record.last_check_error or None,  # type: ignore[attr-defined]
    )


def _readable(
    session: Session, principal: PrincipalDep, connection_id: str, action: str = "use"
) -> ConnectionSpec:

    record = require_resource(session, principal, "connection", connection_id, action)  # type: ignore[arg-type]
    return repository.connection_spec(record)


@router.get("", response_model=list[ConnectionSummary], summary="列出数据源（数据库连接）")
def list_connections(session: SessionDep, admin: PrincipalDep) -> list[ConnectionSummary]:
    reachable = reachable_ids(session, admin)
    return [
        _summary(record, admin)
        for record in repository.list_connections(session)
        if (not record.space_id or record.space_id in reachable)
        and has_resource(session, admin, "connection", record.id, "view")
    ]


@router.get("/kinds", response_model=list[ConnectionKindInfo], summary="支持哪些库")
def list_kinds(admin: PrincipalDep) -> list[ConnectionKindInfo]:
    """配置页用它渲染类型下拉框：连接串示例和"驱动装没装"都从这里来。

    路由放在 `/{connection_id}` **之前**——否则 `kinds` 会被当成一个连接 id。
    """
    return engine.kinds()


@router.get("/duckdb-files", response_model=list[str], summary="数据目录里的 DuckDB 文件")
def list_duckdb_files(admin: AdminDep) -> list[str]:
    """给配置页渲染文件下拉用。

    DuckDB 连接要的是一个文件路径，让人手写既记不住也容易写错——
    写错还不报错，DuckDB 会**建一个空库**出来，测连接照样通过。
    """
    return engine.duckdb_files(get_settings().data_root)


@router.get("/{connection_id}", response_model=ConnectionSpec, summary="取单个连接")
def get_connection(connection_id: str, session: SessionDep, admin: PrincipalDep) -> ConnectionSpec:

    return _for(admin, _readable(session, admin, connection_id, "view"))


def _with_direct_step(
    session: Session, spec: ConnectionSpec, result: ConnectionCheck
) -> ConnectionCheck:

    if not (spec.direct_query and spec.kind in WAREHOUSE_KINDS):
        return result
    try:
        warehouse.require_direct_kind(spec.kind)
    except LicenseRequiredError as exc:
        step = CheckStep(
            key="direct_driver", status="warning", mandatory=False, message=exc.message
        )
        return result.model_copy(update={"steps": [*result.steps, step]})
    status, message = cube_drivers.direct_status(session, spec.kind, now=datetime.now(timezone.utc))
    step = CheckStep(
        key="direct_driver",
        status=status,
        mandatory=False,
        message=message,
        link="" if status == "ok" else engine.DRIVERS_PAGE,
    )
    return result.model_copy(update={"steps": [*result.steps, step]})


PLATFORM_ONLY = "平台级连接只有平台管理员能新建、修改、删除；在空间里新建的连接由空间自己维护"
SIGNUP_ONLY_READ = "开放注册的账号暂时不能新建、修改或测试数据连接"


def _no_signup(session: Session, principal: PrincipalDep) -> None:

    if is_signup(session, principal):
        raise ForbiddenError(SIGNUP_ONLY_READ, params={"reason": "signup_connections"})


def _require_write(
    session: Session,
    principal: PrincipalDep,
    space_id: str | None,
    action: str,
    connection_id: str | None = None,
) -> None:

    if action != "delete":
        _no_signup(session, principal)
    if space_id is None:
        if not principal.is_admin:
            raise ForbiddenError(PLATFORM_ONLY)
        return
    if action == "create" or connection_id is None:
        require_capability(session, principal, space_id, "connections.create", write=True)
    else:
        require_resource(session, principal, "connection", connection_id, action, write=True)  # type: ignore[arg-type]


@router.post("/check", response_model=ConnectionCheck, summary="测一下还没保存的连接")
def check_draft(spec: ConnectionSpec, session: SessionDep, admin: PrincipalDep) -> ConnectionCheck:
    """拿编辑中的配置直接连一下，**不保存**。

    **为什么需要它。** 原来只有"保存之后再测"这一条路：填错一个端口，要先把一条
    连不上的连接存进库、测出来、再改、再存——而这期间别人在列表上看到的是一条
    状态未知的连接。配置页的第一件事就该是"这么填对不对"。

    连不上不算错误，那是配置页要显示的正常结果。
    """

    spec = spec.model_copy(update={"space_id": bind_dataset_space(session, admin, spec.space_id)})

    existing = repository.find_connection(session, spec.id) if spec.id else None
    if existing is not None and existing.space_id == spec.space_id:
        _require_write(session, admin, spec.space_id, "edit", existing.id)
    else:
        _require_write(session, admin, spec.space_id, "create")
    ready, dsn = _ready(session, spec)
    result = _with_direct_step(
        session, spec, engine.check(ready, dsn, data_root=get_settings().data_root)
    )

    audit_record(
        session,
        actor=admin,
        action="connection.check_draft",
        resource=spec.id or "(未命名)",
        detail={"kind": spec.kind, "ok": result.ok},
    )
    return result


@router.put("/{connection_id}", response_model=ConnectionSpec, summary="新建或更新连接")
def save_connection(
    connection_id: str,
    spec: ConnectionSpec,
    session: SessionDep,
    admin: PrincipalDep,
    create: bool = Query(default=False, description="新建：编码已存在时拒绝，不覆盖"),
) -> ConnectionSpec:
    """新建或更新。

    **`create=true` 时编码已存在就拒绝。** 没有这道闸的话，新建时敲一个已经有人用的
    编码，点保存就把那条连接的地址、凭证引用、可写标记**静默覆盖**掉了——
    两边界面上都不会有任何异常，直到用它的工作流开始连错库。
    """

    space_id = bind_dataset_space(session, admin, spec.space_id)
    if create:
        code = connection_id
        if repository.code_taken(session, admin.tenant_id, space_id, code):
            raise ConflictError(f"编码「{code}」已经被用了，换一个")
        connection_id = repository.new_connection_id(session, admin.tenant_id, space_id, code)
        if len(connection_id) > 64:
            raise InvalidRequestError(
                f"编码「{code}」太长：别的空间也有同编码的连接时最多 54 个字符"
            )
        spec = spec.model_copy(update={"code": code})
        existing = None
    else:
        existing = repository.find_connection(session, connection_id)
        if existing is None and repository.code_taken(
            session, admin.tenant_id, space_id, spec.code or connection_id
        ):
            raise ConflictError(f"编码「{spec.code or connection_id}」已经被用了，换一个")
    new_code = spec.code or connection_id
    if (
        existing is None
        and space_id is not None
        and repository.platform_code_taken(session, admin.tenant_id, new_code)
    ):
        raise ConflictError(f"编码「{new_code}」已经是平台级连接的编码，空间里换一个")
    if spec.id != connection_id:
        spec = spec.model_copy(update={"id": connection_id})
    if existing is not None:
        spec = spec.model_copy(update={"code": existing.code or existing.id})

        if space_id is not None and space_id != existing.space_id:
            raise InvalidRequestError("连接保存后不能更换所属空间")
        space_id = existing.space_id
        _require_write(session, admin, space_id, "edit", existing.id)
    else:
        _require_write(session, admin, space_id, "create")
    spec = spec.model_copy(update={"space_id": space_id})

    turning_on = spec.direct_query and not (existing is not None and existing.direct_query)

    if turning_on or (spec.direct_query and existing is not None and existing.kind != spec.kind):
        warehouse.require_direct_query(session, spec.kind)
    try:
        with session.begin_nested():
            record = repository.save_connection(session, spec)
    except IntegrityError as error:
        if existing is not None:
            raise
        raise ConflictError(f"编码「{spec.code}」刚被别处同时新建了，请重新保存一次") from error
    audit_record(
        session,
        actor=admin,
        action="connection.save",
        resource=connection_id,
        detail={
            "kind": spec.kind,
            "read_only": spec.read_only,
            "direct_query": spec.direct_query,
        },
    )

    if turning_on and space_id is not None:
        space_connections.ensure_registered(session, admin, record.id)
    return repository.connection_spec(record)


@router.delete("/{connection_id}", status_code=204, summary="删除连接")
def delete_connection(
    connection_id: str, session: SessionDep, admin: PrincipalDep, options: DeleteDep
) -> None:
    record = repository.get_connection(session, connection_id)
    _require_write(session, admin, record.space_id, "delete", connection_id)
    recycle.remove(session, admin, "connection", connection_id, options)


@router.post("/{connection_id}/check", response_model=ConnectionCheck, summary="测一下连通性")
def check_connection(
    connection_id: str, session: SessionDep, admin: PrincipalDep
) -> ConnectionCheck:
    """连一下试试。**连不上不算错误**——那是配置页要显示的正常结果，不是 500。
    能用这条连接（「使用」）就能测；平台级的照旧只给平台管理员（结果里带着连接的报错原文）。"""
    record = repository.get_connection(session, connection_id)
    if record.space_id is None and not admin.is_admin:
        raise ForbiddenError(PLATFORM_ONLY)
    _no_signup(session, admin)
    if record.space_id is not None:
        require_resource(session, admin, "connection", connection_id, "use")
    spec = repository.connection_spec(record)
    ready, dsn = _ready(session, spec)
    result = _with_direct_step(
        session, spec, engine.check(ready, dsn, data_root=get_settings().data_root)
    )
    repository.record_check(
        session, connection_id, ok=result.ok, error="" if result.ok else result.message
    )
    return result


@router.get(
    "/{connection_id}/schemas", response_model=list[SchemaRef], summary="列出连接里的库（schema）"
)
def list_schemas(connection_id: str, session: SessionDep, admin: PrincipalDep) -> list[SchemaRef]:
    spec = _readable(session, admin, connection_id)
    ready, dsn = _ready(session, spec)
    return engine.list_schemas(ready, dsn, data_root=get_settings().data_root)


@router.get("/{connection_id}/tables", response_model=list[TableRef], summary="列出库里的表")
def list_tables(
    connection_id: str,
    session: SessionDep,
    admin: PrincipalDep,
    schema: str = Query(default="", description="留空用连接上配的默认 schema"),
) -> list[TableRef]:
    spec = _readable(session, admin, connection_id)
    ready, dsn = _ready(session, spec)
    return engine.list_tables(ready, dsn, schema=schema, data_root=get_settings().data_root)


@router.post(
    "/{connection_id}/preview", response_model=TablePreview, summary="按筛选/排序预览一段数据"
)
def preview_table(
    connection_id: str, plan: SelectPlan, session: SessionDep, admin: PrincipalDep
) -> TablePreview:
    """默认取前 200 行；界面上配的筛选和排序翻译成本方言的 SQL 再执行。

    **这个入口不接受用户写的 SQL。** 能写 SQL 的地方是 SQL 控制台，它有自己的
    沙箱、语句闸门和可见范围（15 号文）。这里只把 `SelectPlan` 编译出来——
    条件是结构化的，列名过标识符校验，值走绑定参数，拼不出第二条语句。
    """
    spec = _readable(session, admin, connection_id, "preview")

    wanted = min(plan.limit or PREVIEW_ROWS, PREVIEW_ROWS)
    probe = engine.compile_select(spec, plan.model_copy(update={"limit": wanted + 1}))
    ready, dsn = _ready(session, spec)
    root = get_settings().data_root
    rows = engine.read_sql(ready, dsn, probe, max_rows=wanted + 1, data_root=root)
    truncated = len(rows) > wanted

    sql = engine.compile_select(spec, plan.model_copy(update={"limit": wanted}))

    detail = engine.describe(
        ready, dsn, table=plan.table, schema=plan.schema_name, data_root=root, sample=False
    )
    return TablePreview(
        columns=detail.columns,
        rows=rows[:wanted],
        sql=sql,
        truncated=truncated,
    )


@router.post(
    "/{connection_id}/compile", response_model=CompiledSelect, summary="把 UI 模式的查询编译成 SQL"
)
def compile_select(
    connection_id: str, plan: SelectPlan, session: SessionDep, admin: PrincipalDep
) -> CompiledSelect:
    """只编译，**不连库、不执行**。

    编译只需要方言（引号怎么打、分页怎么写），不需要一条真连接——所以配置页上
    改一个条件就能立刻看到 SQL，不会因为库连不上或者要过 SSH 跳板而转圈。

    看得到生成的 SQL 是 UI 模式的一半价值：配错的表现是行数不对而不是报错，
    看不到 SQL 就只能靠猜。它也是"从 UI 切到 SQL 模式"的起点。
    """
    spec = _readable(session, admin, connection_id)
    return CompiledSelect(sql=engine.compile_select(spec, plan))


@router.get("/{connection_id}/tables/{table}", response_model=TableDetail, summary="表结构与样例")
def describe_table(
    connection_id: str,
    table: str,
    session: SessionDep,
    admin: PrincipalDep,
    schema: str = Query(default=""),
    sample: bool = Query(
        default=True,
        description="false 时只返回字段，不对这张表发取样 SELECT（SQL 控制台的列补全用）",
    ),
) -> TableDetail:
    """字段 + 前几行。光看列名判断不了"这个 amount 是分还是元"，看一眼数据就知道。

    列补全只要字段：`sample=false` 不碰表里的数据——否则每敲几个字符就对生产数仓读一次，
    Hive 严格分区模式下取样还会让整个调用失败。默认 true，悬停预览等原有调用方不变。
    """

    spec = _readable(session, admin, connection_id, "preview" if sample else "use")
    ready, dsn = _ready(session, spec)
    return engine.describe(
        ready, dsn, table=table, schema=schema, data_root=get_settings().data_root, sample=sample
    )
