from datetime import datetime, timezone

from fastapi import APIRouter, Depends

from apps.api.deps import PrincipalDep, QueryServiceDep, SessionDep, TenantSessionDep
from apps.api.routers.dataset_guards import can_view_builder_resource
from apps.api.routers.model_guards import guard_model
from contracts.errors import (
    AppError,
    ConflictError,
    ErrorCode,
    ForbiddenError,
    NotFoundError,
    not_found,
)
from contracts.semantic_model import (
    CubeBinding,
    ModelDataAccess,
    PublishedSemanticModel,
    SemanticModelCheck,
    SemanticModelCheckRequest,
    SemanticModelIssue,
    SemanticModelLineageSource,
    SemanticModelNoteCreate,
    SemanticModelNoteRecord,
    SemanticModelNoteUpdate,
    SemanticModelPublication,
    SemanticModelRecord,
)
from contracts.task import DataFreshness
from core.settings import get_settings
from db.models import SemanticModel
from modules.cube_gateway import cluster
from modules.governance import model_access
from modules.governance.authorization import (
    has_resource,
    is_signup,
    require_capability,
    require_resource,
)
from modules.governance.spaces import reachable_ids
from modules.semantic_models import service as models
from modules.semantic_models.checks import check_native
from modules.tasks import freshness as task_freshness

router = APIRouter(
    prefix="/semantic-models", tags=["semantic-models"], dependencies=[Depends(guard_model)]
)


def authorize_bindings(
    session: SessionDep, principal: PrincipalDep, bindings: dict[str, CubeBinding]
) -> None:

    for binding in bindings.values():
        if binding.collection_id:
            require_resource(session, principal, "collection", binding.collection_id, "use")
            if models.is_direct(session, binding):
                continue
            try:
                dataset, _ = models._resolve_binding(session, binding)
            except (ConflictError, NotFoundError) as exc:
                if exc.code == ErrorCode.VERSION_NOT_FOUND:
                    raise

                continue
            require_resource(session, principal, "table", dataset.id, "use")
        elif binding.dataset_id:
            require_resource(session, principal, "table", binding.dataset_id, "use")


@router.get("/published", response_model=list[PublishedSemanticModel])
def published(
    session: TenantSessionDep,
    principal: PrincipalDep,
    service: QueryServiceDep,
) -> list[PublishedSemanticModel]:
    return service.published_native_models(session)


@router.get(
    "/{model_id}/my-access", response_model=ModelDataAccess, summary="我在这个模型上的数据权限"
)
def my_access(model_id: str, session: TenantSessionDep, principal: PrincipalDep) -> ModelDataAccess:
    """只回答调用者自己：行权限（按什么筛、有几个取值）和视图与字段权限（每个视图能不能用）。
    查不到数时先看这里（设计 2026-12-08-数据权限的说法与查不到时的原因）。"""
    return model_access.report(session, principal, model_id)


@router.get("/sql-hosts", response_model=list[str])
def sql_hosts(session: SessionDep, principal: PrincipalDep) -> list[str]:
    """PG 端口可连的远程 Cube 机器地址（Cube 集群设计 §4.4）；与平台同机的那台由页面用当前
    域名补上——它在库里登记的是容器内地址，外面连不到。开放注册的号只用对外入口（`/sql-endpoint`）。"""
    if is_signup(session, principal):
        return []
    return cluster.sql_hosts(session, now=datetime.now(timezone.utc))


@router.get("/sql-endpoint", response_model=str)
def sql_endpoint(principal: PrincipalDep) -> str:
    """PG 端口对外的加密入口（主机:端口）；空 = 没配，页面按内网明文端口写。"""
    return get_settings().cube_sql_public_endpoint


def _unavailable(binding: CubeBinding) -> str:

    if binding.collection_id:
        what = f"数据集 {binding.collection_id} 的表 {binding.table_id}"
    else:
        what = f"表资产 {binding.dataset_id}" if binding.dataset_id else "数据表"
    return (
        f"{what} 不存在或不可访问：数据集要先发布到这个环境，并且和模型同一个空间（或是平台级）、"
        "你有使用权限；不是这些，就在「编辑表 → 数据来源」里换一张表"
    )


@router.post("/check", response_model=SemanticModelCheck)
def check(
    body: SemanticModelCheckRequest, session: SessionDep, admin: PrincipalDep
) -> SemanticModelCheck:
    """授权编辑者检查未保存草稿，结构和不可访问绑定都作为问题报告。"""
    reachable = reachable_ids(session, admin)
    if not admin.is_admin:
        for sid in reachable:
            try:
                require_capability(session, admin, sid, "models.edit")
                break
            except AppError:
                continue
        else:
            raise ForbiddenError("没有模型编辑权限")
    session.info["reachable_space_ids"] = reachable
    available = {}
    denied: dict[str, str] = {}
    for name, binding in body.bindings.items():
        try:
            authorize_bindings(session, admin, {name: binding})
        except AppError:
            denied[name] = _unavailable(binding)
            continue

        try:
            models.check_binding_spaces(session, body.space_id, {name: binding})
        except AppError as exc:
            denied[name] = exc.message
            continue
        available[name] = binding
    datasets, issues = models._resolve_datasets(session, available, body.space_id)
    for name, message in denied.items():
        datasets[name] = None
        issues.append(
            SemanticModelIssue(
                severity="error",
                code="binding_unavailable",
                path=["cubes", name, "binding"],
                message=message,
            )
        )
    issues += check_native(body.native, set(body.bindings), datasets)
    return SemanticModelCheck(issues=issues)


@router.get("", response_model=list[SemanticModelRecord])
def list_models(session: SessionDep, admin: PrincipalDep) -> list[SemanticModelRecord]:
    reachable = reachable_ids(session, admin)
    return [
        m
        for m in models.list_models(session)
        if (not m.draft.space_id or m.draft.space_id in reachable)
        and can_view_builder_resource(session, admin, "model", m.draft.id, m.draft.space_id)
    ]


@router.get("/{model_id}", response_model=SemanticModelRecord)
def get_model(model_id: str, session: SessionDep, admin: PrincipalDep) -> SemanticModelRecord:
    return models.get_model(session, model_id)


@router.get("/{model_id}/notes", response_model=list[SemanticModelNoteRecord])
def list_notes(
    model_id: str, session: SessionDep, admin: PrincipalDep
) -> list[SemanticModelNoteRecord]:
    return models.list_notes(session, model_id)


@router.post("/{model_id}/notes", response_model=SemanticModelNoteRecord)
def create_note(
    model_id: str, body: SemanticModelNoteCreate, session: SessionDep, admin: PrincipalDep
) -> SemanticModelNoteRecord:
    return models.create_note(
        session, model_id, admin.actor_id, admin.display_name or admin.actor_id, body
    )


@router.put("/{model_id}/notes/{note_id}", response_model=SemanticModelNoteRecord)
def update_note(
    model_id: str,
    note_id: str,
    body: SemanticModelNoteUpdate,
    session: SessionDep,
    admin: PrincipalDep,
) -> SemanticModelNoteRecord:
    return models.update_note(session, model_id, note_id, admin.actor_id, body)


@router.delete("/{model_id}/notes/{note_id}", status_code=204)
def delete_note(model_id: str, note_id: str, session: SessionDep, admin: PrincipalDep) -> None:
    models.delete_note(session, model_id, note_id, admin.actor_id)


@router.get("/{model_id}/lineage", response_model=SemanticModelLineageSource)
def lineage(model_id: str, session: SessionDep, admin: PrincipalDep) -> SemanticModelLineageSource:
    """取数页的数据流转图谱：线上那一版的定义。权限和读模型定义一样（路由级 guard_model）；
    看不到的数据集在图上写“无权查看”、直连 SQL 遮掉（空间角色重划 §5.8）。"""

    def can_see(collection_id: str) -> bool:
        try:
            return has_resource(session, admin, "collection", collection_id, "view")
        except AppError:
            return False

    return models.published_lineage(session, model_id, can_see)


@router.get("/{model_id}/freshness", response_model=DataFreshness)
def freshness(model_id: str, session: SessionDep, admin: PrincipalDep) -> DataFreshness:
    """数据截至（它眼下读的各份数据里最旧的那份）/ 下次刷新。权限同读模型（路由级 guard_model）。"""
    row = session.get(SemanticModel, model_id)
    if row is None:
        raise not_found(ErrorCode.INVALID_CONFIG, f"语义模型不存在: {model_id}")
    return task_freshness.for_model(session, row)


@router.get("/{model_id}/publications", response_model=list[SemanticModelPublication])
def publications(
    model_id: str, session: SessionDep, admin: PrincipalDep
) -> list[SemanticModelPublication]:
    return models.list_publications(session, model_id)
