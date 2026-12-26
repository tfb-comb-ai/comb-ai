from __future__ import annotations

from fastapi import APIRouter, File, UploadFile

from apps.api.deps import AdminDep, SessionDep
from apps.api.routers.recycle import DeleteDep
from contracts.capability import (
    MAX_PACKAGE_BYTES,
    Capability,
    CapabilityDraft,
    CapabilitySummary,
    CapabilityUsage,
    CapabilityVersion,
    PluginUpload,
    RefreshResult,
    SandboxHealth,
    ToolResult,
    ToolTrial,
)
from contracts.errors import ErrorCode, InvalidRequestError
from modules.capability import repository, service
from modules.flow import repository as flow_repository
from modules.governance import recycle
from modules.governance.audit import record as audit_record

router = APIRouter(prefix="/capabilities", tags=["capabilities"])


@router.get("", response_model=list[CapabilitySummary], summary="列出全部外部能力")
def listing(session: SessionDep, admin: AdminDep) -> list[CapabilitySummary]:
    return repository.listing(session)


@router.get("/health", response_model=SandboxHealth, summary="这台机器能不能跑插件")
def health(admin: AdminDep) -> SandboxHealth:
    """**部署后第一件该看的事。**

    插件跑在 `bwrap --unshare-all` 里，它依赖非特权 user namespace，而
    Ubuntu 24.04+ 的 AppArmor 会 clamp 它。拿不到隔离就**拒绝执行**，
    不降级——降级的话隔离塌了却没有任何症状。

    另外还要有 `socat`（出站白名单靠它把回环转到 unix socket）和一个
    Python ≥3.12（Dify 的插件 SDK 要求）。
    """
    return service.health()


@router.post("/packages", response_model=PluginUpload, summary="上传一个 .difypkg")
def upload(
    admin: AdminDep,
    session: SessionDep,
    file: UploadFile = File(...),  # noqa: B008
) -> PluginUpload:
    """解包、读清单、建一个专属 venv。**建 venv 放在这一步**，不放在第一次调用时。

    第一次调用时才装依赖的话，那次调用的表现是"超时"，而真实原因是在下载几十 MB
    的包——这种错和真实原因隔了十万八千里。
    """
    blob = file.file.read()
    if len(blob) > MAX_PACKAGE_BYTES:
        raise InvalidRequestError(
            f"包太大了（上限 {MAX_PACKAGE_BYTES // 1024 // 1024}MB）",
            code=ErrorCode.INVALID_CONFIG,
        )
    info = service.install_package(blob)
    audit_record(
        session,
        actor=admin,
        action="capability.package.upload",
        resource=info.digest,
        detail={"name": info.name, "version": info.version, "author": info.author},
    )
    return info


@router.get("/{provider_id}", response_model=Capability, summary="一个能力的详情")
def detail(provider_id: str, session: SessionDep, admin: AdminDep, version: int = 0) -> Capability:
    return repository.get(session, provider_id, version=version)


@router.get(
    "/{provider_id}/versions",
    response_model=list[CapabilityVersion],
    summary="这个能力的版本历史",
)
def versions(provider_id: str, session: SessionDep, admin: AdminDep) -> list[CapabilityVersion]:
    return repository.revisions(session, provider_id)


@router.get(
    "/{provider_id}/usages",
    response_model=list[CapabilityUsage],
    summary="哪些流程在用这个能力",
)
def usages(provider_id: str, session: SessionDep, admin: AdminDep) -> list[CapabilityUsage]:
    """**这个接口是这一页存在的主要理由。**

    版本注册表让"升级不影响已有流程"在数据结构上成立了，但没有任何地方能看见
    影响面——看不见就等于没有。

    `stale` 标出"钉的那一版已经没了"的节点：那些流程跑到这一步会报错，
    而不刷这一页的话，要等到某个季度末某个人点「运行」才知道。
    """
    rows = flow_repository.capability_usages(session, provider_id)
    have = {item.version for item in repository.revisions(session, provider_id)}
    return [CapabilityUsage(**row, stale=row["pinned_version"] not in have) for row in rows]


@router.post("", response_model=Capability, summary="新建一个能力")
def create(draft: CapabilityDraft, session: SessionDep, admin: AdminDep) -> Capability:
    """建完立刻发现一次。

    不发现的话，用户回到列表看到的是一个"0 个工具"的东西，分不清是"还没发现"
    还是"这份 schema 里真的没工具"。
    """
    provider_id = repository.create(session, draft, actor=admin.actor_id)
    service.refresh(session, provider_id, actor=admin.actor_id)
    audit_record(
        session,
        actor=admin,
        action="capability.create",
        resource=provider_id,
        detail={"kind": draft.kind, "label": draft.label},
    )
    return repository.get(session, provider_id)


@router.put("/{provider_id}", response_model=Capability, summary="改一个能力")
def update(
    provider_id: str, draft: CapabilityDraft, session: SessionDep, admin: AdminDep
) -> Capability:
    repository.update(session, provider_id, draft, actor=admin.actor_id)
    audit_record(
        session,
        actor=admin,
        action="capability.update",
        resource=provider_id,
        detail={"label": draft.label},
    )
    return repository.get(session, provider_id)


@router.post("/{provider_id}/refresh", response_model=RefreshResult, summary="重新发现工具")
def refresh(provider_id: str, session: SessionDep, admin: AdminDep) -> RefreshResult:
    """重新问一次有哪些工具。和上一版逐字节相同就不涨版本。

    涨版本时返回差异（多了哪些、少了哪些、哪些参数变了）——没有它的话，
    "点了一下刷新"和"把三条流程的出数结果改了"在界面上长得一模一样。
    """
    result = service.refresh(session, provider_id, actor=admin.actor_id)
    if result.created:
        audit_record(
            session,
            actor=admin,
            action="capability.refresh",
            resource=provider_id,
            detail={
                "version": result.version,
                "added": result.diff.added,
                "removed": result.diff.removed,
                "changed": result.diff.changed,
            },
        )
    return result


@router.post("/{provider_id}/try", response_model=ToolResult, summary="试跑一个工具")
def try_run(
    provider_id: str, payload: ToolTrial, session: SessionDep, admin: AdminDep
) -> ToolResult:
    """在平台页上直接调一次，不经过工作流。

    这是"这个工具到底返回什么"的唯一答案来源——而表达式编辑器的左树要靠它。
    """
    return service.invoke(
        session,
        provider_id,
        payload.tool_name,
        payload.parameters,
        version=payload.version,
    )


@router.delete("/{provider_id}", status_code=204, summary="删掉一个能力")
def remove(provider_id: str, session: SessionDep, admin: AdminDep, options: DeleteDep) -> None:
    recycle.remove(session, admin, "capability", provider_id, options)
