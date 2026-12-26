import uuid
from datetime import datetime
from typing import Annotated, Literal

import anyio
from fastapi import APIRouter, File, Form, Header, Query, Request, Response, UploadFile
from pydantic import ValidationError
from sqlalchemy.orm import Session

from apps.api.deps import PrincipalDep, QueryServiceDep, TenantSessionDep
from contracts.code import (
    AgentsChain,
    AgentsChainRequest,
    CodeActivityItem,
    CodeApplyCheck,
    CodeApplyCheckRequest,
    CodeApplyDecision,
    CodeApplyRecord,
    CodeApplyRequest,
    CodeChangeCreate,
    CodeChangeDetail,
    CodeChangeSummary,
    CodeChangeUpdate,
    CodeCheck,
    CodeCleanupRequest,
    CodeCleanupResult,
    CodeCommitDetail,
    CodeCommitInfo,
    CodeCommitRequest,
    CodeCopyCheck,
    CodeCopyRequest,
    CodeCopySource,
    CodeDeploymentDetail,
    CodeDeploymentRequest,
    CodeDeploymentSummary,
    CodeDiffFile,
    CodeDraft,
    CodeDraftDiscard,
    CodeEnvironmentCreate,
    CodeEnvironmentOut,
    CodeEnvironmentSave,
    CodeFile,
    CodeFileSave,
    CodeImpact,
    CodeObjectsStatusRequest,
    CodeObjectStatus,
    CodePreflight,
    CodePresence,
    CodePresenceBeat,
    CodePreviewBuild,
    CodePreviewModel,
    CodePreviewQuery,
    CodeProblems,
    CodeProtection,
    CodePublication,
    CodePublishDecision,
    CodePublishOutcome,
    CodePublishRecord,
    CodePublishRequest,
    CodePublishRequestItem,
    CodePublishResult,
    CodeQuotaUsage,
    CodeReferences,
    CodeRefreshSchedule,
    CodeRepoSummary,
    CodeResource,
    CodeResourceDelete,
    CodeResourceDocument,
    CodeResourceKind,
    CodeResourceMove,
    CodeResourceRename,
    CodeResourceSave,
    CodeRestoreResult,
    CodeReturnRequest,
    CodeRevertRequest,
    CodeRevertResult,
    CodeReviewCreate,
    CodeRowCoverage,
    CodeRowPolicyCandidate,
    CodeRowPolicyMapping,
    CodeRowPolicySaved,
    CodeSearch,
    CodeStaleness,
    CodeStash,
    CodeStashSave,
    CodeSyncRequest,
    CodeSyncResult,
    CodeTree,
    CodeUploadMapping,
    CodeWorkflowRun,
    SpaceReadme,
    SpaceSkills,
)
from contracts.dataset_collection import CollectionColumnValues, PreviewFilters, PreviewValues
from contracts.download import DownloadItem
from contracts.errors import InvalidRequestError
from contracts.factory_migration import (
    FactoryExportPlanRequest,
    FactoryExportRequest,
    FactoryExportResource,
    FactoryExportTable,
    FactoryImportConfirm,
    FactoryImportOptions,
    FactoryImportPreview,
    FactoryImportResult,
    FactoryImportSeedOut,
    FactorySeedRef,
)
from contracts.flow import ErrorHandler, RunRecord
from contracts.query import CompiledQuery, NativeQueryResult
from contracts.space import SpacePerson
from core.settings import get_settings
from modules.codebase import (
    agents,
    applying,
    copying,
    deploy,
    export,
    migration,
    object_status,
    preview,
    publishing,
    readme,
    resources,
    service,
    skills,
    stash,
)
from modules.cube_gateway import perf_monitor
from modules.cube_gateway.timing import StageTimer, current_timer
from modules.governance.audit import record
from modules.governance.tokens import Principal

router = APIRouter(prefix="/spaces/{space_id}/code", tags=["code"])


_import_limiter = anyio.CapacityLimiter(2)


def _fresh(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"


@router.get("", response_model=CodeRepoSummary)
def get_repo(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> CodeRepoSummary:
    _fresh(response)
    return service.summary(session, principal, space_id)


@router.get("/usage", response_model=CodeQuotaUsage)
def get_usage(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> CodeQuotaUsage:
    """仓库用量与配额：仓库设置里显示，快到上限时提前知道（超额时保存的报错里也有用量）。"""
    _fresh(response)
    return service.usage(session, principal, space_id)


@router.put("/settings", response_model=CodeRepoSummary)
def put_settings(
    space_id: str, body: CodeProtection, session: TenantSessionDep, principal: PrincipalDep
) -> CodeRepoSummary:
    return service.update_settings(session, principal, space_id, body)


@router.post("/factory-export", response_model=DownloadItem, status_code=202)
def factory_export(
    space_id: str, body: FactoryExportRequest, session: TenantSessionDep, principal: PrincipalDep
) -> DownloadItem:
    """数据工厂批量迁移：选中的表、数据集、模型连同数据打成一个包，进下载中心（调度器生成）。"""
    return migration.submit_export(session, principal, space_id, body)


@router.get("/factory-export/resources", response_model=list[FactoryExportResource])
def factory_export_resources(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    deployment_id: str | None = None,
) -> list[FactoryExportResource]:
    """导出向导第 1 步：那一版里能导出的资源，按仓库目录排成树。"""
    return migration.export_resources(session, principal, space_id, deployment_id)


@router.post("/factory-export/tables", response_model=list[FactoryExportTable])
def factory_export_tables(
    space_id: str,
    body: FactoryExportPlanRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> list[FactoryExportTable]:
    """导出向导第 2 步：要带数据的表（含模型自动带上的数据集），受行权限限制的标出来。"""
    return migration.export_tables(session, principal, space_id, body)


@router.post("/factory-import", response_model=FactoryImportPreview)
async def factory_import(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    file: UploadFile = File(),
    options: str = Form(default="{}"),
) -> FactoryImportPreview:
    """导入迁移包的第一步 = 预检：定义写进一份专门的导入变更、数据暂存，**什么都不上线**，
    返回逐项的新增 / 覆盖 / 不变和阻断、提醒。确认才执行（`/confirm`），不要了就取消（`DELETE`）。
    `options` 是 `FactoryImportOptions` 的 JSON（multipart 里只能带字符串）。"""
    try:
        chosen = FactoryImportOptions.model_validate_json(options)
    except ValidationError:
        raise InvalidRequestError("导入选项不对") from None
    data = await file.read(migration.MAX_PACKAGE_BYTES + 1)
    if len(data) > migration.MAX_PACKAGE_BYTES:
        raise InvalidRequestError(
            f"迁移包超过 {migration.MAX_PACKAGE_BYTES // 1024 // 1024}MB：请分几次导出、导入"
        )

    return await anyio.to_thread.run_sync(
        migration.stage_import,
        session,
        principal,
        space_id,
        data,
        chosen,
        limiter=_import_limiter,
    )


@router.post("/factory-import/{change_id}/confirm", response_model=FactoryImportResult)
def confirm_factory_import(
    space_id: str,
    change_id: str,
    body: FactoryImportConfirm,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> FactoryImportResult:
    """确认导入：导入并上线 / 只放进草稿；定义都没变、只带来数据的，不发版、直接为这些表排构建。"""
    return migration.confirm_import(session, principal, space_id, change_id, body)


@router.delete("/factory-import/{change_id}", status_code=204)
def cancel_factory_import(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    """取消导入：关掉导入变更、删掉它名下的暂存。"""
    migration.cancel_import(session, principal, space_id, change_id)


@router.get("/factory-seeds", response_model=list[FactoryImportSeedOut])
def factory_seeds(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    import_id: str | None = None,
) -> list[FactoryImportSeedOut]:
    """待用的导入数据（没用上的）；带 `import_id` 是那一次导入的回执（含用上的）。"""
    return migration.seeds(session, principal, space_id, import_id)


@router.post("/factory-seeds/use", response_model=list[FactoryImportSeedOut], status_code=202)
def use_factory_seeds(
    space_id: str, body: FactorySeedRef, session: TenantSessionDep, principal: PrincipalDep
) -> list[FactoryImportSeedOut]:
    """用上导入的数据：排一单构建（数据集）或落地（共享表），由 scheduler 执行。"""
    return migration.use_seeds(session, principal, space_id, body)


@router.post("/factory-seeds/discard", status_code=204)
def discard_factory_seeds(
    space_id: str, body: FactorySeedRef, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    migration.discard_seeds(session, principal, space_id, body)


@router.get("/export")
def export_repo(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    format: export.ExportFormat = "bundle",
    branch: str = Query(default="main", max_length=255),
) -> Response:
    """仓库导出：bundle 含全部分支（`git clone x.bundle`），zip 是某个分支的文件树。"""
    content, name, media = export.export(session, principal, space_id, format, branch)
    return Response(
        content,
        media_type=media,
        headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/tree", response_model=CodeTree)
def get_tree(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    change: str | None = None,
) -> CodeTree:
    _fresh(response)
    return service.tree(session, principal, space_id, change)


@router.get("/file", response_model=CodeFile)
def get_file(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    path: str = Query(min_length=1, max_length=400),
    change: str | None = None,
    commit: str | None = None,
) -> CodeFile:
    _fresh(response)
    return service.read_file(session, principal, space_id, path, change_id=change, commit=commit)


@router.get("/readme", response_model=SpaceReadme)
def space_readme(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    request: Request,
    response: Response,
) -> SpaceReadme:
    """空间说明（仓库根目录 `README.md`），读当前查看环境已部署的版本；报表页顶部的横幅来取。"""
    _fresh(response)
    environment = request.headers.get("x-shuzi-environment")
    return readme.space_readme(session, principal, space_id, environment)


@router.post("/agents", response_model=AgentsChain)
def agents_chain(
    space_id: str,
    body: AgentsChainRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
    request: Request,
    response: Response,
) -> AgentsChain:
    """项目说明（`AGENTS.md`）链，读当前查看环境已部署的版本。
    AI 助手每轮开头和工具碰到新对象时来取。"""
    _fresh(response)
    environment = request.headers.get("x-shuzi-environment")
    return agents.agents_chain(session, principal, space_id, body, environment)


@router.post("/objects/status", response_model=list[CodeObjectStatus])
def objects_status(
    space_id: str,
    body: CodeObjectsStatusRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> list[CodeObjectStatus]:
    """按（种类, 编码）批量问对象现在在不在：`ok` / `retired`（模型在回收站）/ `missing`
    （不存在或你看不到，不区分）。只读，一次最多 50 个；AI 助手标失效的记忆绑定用。"""
    _fresh(response)
    return object_status.objects_status(session, principal, space_id, body)


@router.post("/skills", response_model=SpaceSkills)
def space_skills(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    request: Request,
    response: Response,
) -> SpaceSkills:
    """空间技能（`skills/*.md`、`skills/*/SKILL.md`），读当前查看环境已部署的版本。
    AI 助手每轮开头来取，并进技能目录；POST 同 `/agents`（不进浏览器 / 代理缓存）。
    `text` 是去掉开头 YAML frontmatter 之后的正文（name / description 已在各自字段里）。"""
    _fresh(response)
    environment = request.headers.get("x-shuzi-environment")
    return skills.space_skills(session, principal, space_id, environment)


@router.get("/search", response_model=CodeSearch)
def search(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    q: str = Query(min_length=2, max_length=200),
    change: str | None = Query(default=None),
) -> CodeSearch:
    """按文件路径和内容搜（不区分大小写），最多 200 条。"""
    _fresh(response)
    return service.search(session, principal, space_id, change, q)


@router.get("/history", response_model=list[CodeCommitInfo])
def get_history(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    change: str | None = None,
) -> list[CodeCommitInfo]:
    _fresh(response)
    return service.history(session, principal, space_id, change)


@router.get("/commits/{sha}", response_model=CodeCommitDetail)
def get_commit(
    space_id: str, sha: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> CodeCommitDetail:
    _fresh(response)
    return service.commit_detail(session, principal, space_id, sha)


@router.get("/draft", response_model=CodeDraft | None)
def get_draft(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> CodeDraft | None:
    """我的草稿；没有返回 `null`。编辑页读写资源时用它，不再靠浏览器里记的“当前变更”。"""
    _fresh(response)
    return publishing.get_draft(session, principal, space_id)


@router.post("/draft", response_model=CodeDraft)
def ensure_draft(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> CodeDraft:
    """取我的草稿，没有就建（幂等）。"""
    return publishing.ensure_draft(session, principal, space_id)


@router.post("/draft/discard", response_model=CodeDraft | None)
def discard_draft_resources(
    space_id: str, body: CodeDraftDiscard, session: TenantSessionDep, principal: PrincipalDep
) -> CodeDraft | None:
    """只放弃我的草稿里这几份报表的修改（报表编辑页横幅，版本管理 P2a）。"""
    return applying.discard_from_my_draft(session, principal, space_id, body)


@router.delete("/draft", status_code=204)
def discard_draft(space_id: str, session: TenantSessionDep, principal: PrincipalDep) -> None:
    publishing.discard_draft(session, principal, space_id)


@router.get("/changes", response_model=list[CodeChangeSummary])
def list_changes(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    status: Literal["open", "review", "merged", "closed"] | None = None,
) -> list[CodeChangeSummary]:
    _fresh(response)
    return service.list_changes(session, principal, space_id, status)


@router.post("/changes", response_model=CodeChangeDetail, status_code=201)
def create_change(
    space_id: str, body: CodeChangeCreate, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    return service.create_change(session, principal, space_id, body)


@router.get("/changes/{change_id}", response_model=CodeChangeDetail)
def get_change(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeChangeDetail:
    _fresh(response)
    return service.get_change(session, principal, space_id, change_id)


@router.patch("/changes/{change_id}", response_model=CodeChangeDetail)
def patch_change(
    space_id: str,
    change_id: str,
    body: CodeChangeUpdate,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeChangeDetail:
    return service.update_change(session, principal, space_id, change_id, body)


@router.put("/changes/{change_id}/files", response_model=CodeFile)
def save_file(
    space_id: str,
    change_id: str,
    body: CodeFileSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
    via: str | None = Header(default=None, alias="X-Shuzi-Via"),
    assistant_session: str | None = Header(default=None, alias="X-Shuzi-Assistant-Session"),
) -> CodeFile:
    service.require_visible_path(session, principal, space_id, change_id, body.path)
    saved = service.save_file(session, principal, space_id, change_id, body)
    _assistant_audit(
        session, principal, via, assistant_session, "write", change_id, "doc", body.path
    )
    return saved


@router.delete("/changes/{change_id}/files", status_code=204)
def delete_file(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    path: str = Query(min_length=1, max_length=400),
    expected_blob: str | None = None,
    via: str | None = Header(default=None, alias="X-Shuzi-Via"),
    assistant_session: str | None = Header(default=None, alias="X-Shuzi-Assistant-Session"),
) -> Response:
    service.require_visible_path(session, principal, space_id, change_id, path)
    service.delete_file(session, principal, space_id, change_id, path, expected_blob)
    _assistant_audit(session, principal, via, assistant_session, "delete", change_id, "doc", path)
    return Response(status_code=204)


@router.get("/changes/{change_id}/diff/file", response_model=CodeDiffFile)
def get_diff_file(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    path: str = Query(min_length=1, max_length=400),
) -> CodeDiffFile:
    _fresh(response)
    return service.diff_file(session, principal, space_id, change_id, path)


@router.post("/changes/{change_id}/commit", response_model=CodeChangeDetail)
def commit(
    space_id: str,
    change_id: str,
    body: CodeCommitRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeChangeDetail:
    return service.commit(session, principal, space_id, change_id, body)


@router.post("/changes/{change_id}/submit", response_model=CodeChangeDetail)
def submit(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    return service.submit(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/publish", response_model=CodePublishResult)
def publish(
    space_id: str,
    change_id: str,
    body: CodePublishRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodePublishResult:
    """发布草稿：提交 → 批准（能批准自己的话）→ 合并 → 自动部署，一个事务。"""
    return publishing.publish(
        session, principal, space_id, change_id, body.note.strip(), ask_admin=body.ask_admin
    )


@router.get("/publish-requests", response_model=list[CodePublishRequestItem])
def publish_requests(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    change: str | None = None,
) -> list[CodePublishRequestItem]:
    """待我批准的发布申请（评审级以下是空列表）；给了 `change` 只取那一条。"""
    _fresh(response)
    return publishing.list_requests(session, principal, space_id, change)


@router.get("/publish-results", response_model=list[CodePublishOutcome])
def publish_results(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> list[CodePublishOutcome]:
    """我的申请被别人批准并发布的结果（近 14 天）。"""
    _fresh(response)
    return publishing.list_results(session, principal, space_id)


@router.post("/apply", response_model=CodeApplyRecord)
def apply_reports(
    space_id: str,
    body: CodeApplyRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
    via: str | None = Header(default=None, alias="X-Shuzi-Via"),
    assistant_session: str | None = Header(default=None, alias="X-Shuzi-Assistant-Session"),
) -> CodeApplyRecord:
    """报表应用（版本管理 P2a）：同步、一个事务；同一幂等键重复请求返回同一条记录。
    写入阶段的失败也返回 200 + `state = failed`（记录要留下），应用前的检查不过是 409。"""
    conversation = _uuid_or_none(assistant_session) if via == "assistant" else None
    applied = applying.apply(session, principal, space_id, body, assistant_session=conversation)
    if via == "assistant":
        record(
            session,
            actor=principal,
            action="code.apply.assistant",
            resource=applied.id,
            detail={
                "items": [{"kind": i.kind, "code": i.code} for i in body.items],
                "session": _uuid_or_none(assistant_session),
            },
        )
    return applied


@router.post("/copy/check", response_model=CodeCopyCheck)
def check_copy(
    space_id: str, body: CodeCopyRequest, session: TenantSessionDep, principal: PrincipalDep
) -> CodeCopyCheck:
    """复制前的检查（版本管理 P5）：会复制哪些、哪些表带首版数据、阻断项、`check_id`。只读。"""
    return copying.check(session, principal, space_id, body)


@router.post("/copy/request", response_model=CodeApplyRecord)
def request_copy(
    space_id: str, body: CodeCopyRequest, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord:
    """开了审批的空间里复制 = 提交审批（P2c-5）。"""
    return copying.request_copy(session, principal, space_id, body)


@router.post("/copy", response_model=CodeApplyRecord)
def copy_resource(
    space_id: str, body: CodeCopyRequest, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord:
    """复制语义模型 / 数据集（P5）：带检查拿到的 `check_id`，排一次应用上线
    （同模型 / 数据集应用）。"""
    return copying.copy(session, principal, space_id, body)


@router.get("/resources/{kind}/{code}/copy-source", response_model=CodeCopySource | None)
def copy_source(
    space_id: str, kind: str, code: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeCopySource | None:
    """这份资源是不是副本、复制自哪里（编辑页横幅）；不是副本返回 null。"""
    _space, repo, level = service._peek(session, principal, space_id)
    if repo is None or service._rank(level) < service._rank("view"):
        return None
    row = copying.source_of(session, repo.id, kind, code)
    return CodeCopySource.model_validate(row, from_attributes=True) if row is not None else None


@router.post("/apply/request", response_model=CodeApplyRecord)
def request_review(
    space_id: str, body: CodeApplyRequest, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord:
    """提交审批（P2c-5）：开了审批的空间里的“应用”。同一幂等键重复请求返回同一条。"""
    return applying.request_review(session, principal, space_id, body)


@router.get("/apply/requests", response_model=list[CodeApplyRecord])
def list_review_requests(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> list[CodeApplyRecord]:
    """待审批的申请：审批级的人看全部，其余人只看自己的。"""
    return applying.list_reviews(session, principal, space_id)


@router.post("/applies/{apply_id}/approve", response_model=CodeApplyRecord)
def approve_review(
    space_id: str,
    apply_id: str,
    body: CodeApplyDecision,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeApplyRecord:
    """批准并应用：返回真正应用的那条记录（审批期间被别人改过、叠不上时返回退回的那条申请）。"""
    return applying.approve_request(session, principal, space_id, apply_id, body)


@router.post("/applies/{apply_id}/return", response_model=CodeApplyRecord)
def return_review(
    space_id: str,
    apply_id: str,
    body: CodeApplyDecision,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeApplyRecord:
    return applying.return_request(session, principal, space_id, apply_id, body)


@router.post("/applies/{apply_id}/withdraw", response_model=CodeApplyRecord)
def withdraw_review(
    space_id: str, apply_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord:
    return applying.withdraw_request(session, principal, space_id, apply_id)


@router.post("/apply/check", response_model=CodeApplyCheck)
def check_apply(
    space_id: str, body: CodeApplyCheckRequest, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyCheck:
    """模型应用前的检查（版本管理 P2b）：阻断项、会坏的报表（看不见的只计数）、`check_id`。
    只读；应用时服务端用同一个函数重做，结果变了 409 `CHECK_STALE`。"""
    return applying.check(session, principal, space_id, body)


@router.post("/applies/{apply_id}/revert", response_model=CodeRevertResult)
def revert_apply(
    space_id: str,
    apply_id: str,
    body: CodeRevertRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeRevertResult:
    """撤销这次应用：恢复成应用之前的样子（之后又被改过的跳过），作为一次新的应用提交。"""
    return applying.revert(session, principal, space_id, apply_id, discard_draft=body.discard_draft)


@router.get("/activity", response_model=list[CodeActivityItem])
def activity(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    kind: str | None = None,
    code: str | None = None,
    before: datetime | None = None,
    limit: int = Query(20, ge=1, le=50),
) -> list[CodeActivityItem]:
    """活动记录：报表应用 + 草稿发布，一条时间线；给了 kind + code 只要碰过这份资源的。"""
    _fresh(response)
    return applying.list_activity(
        session, principal, space_id, kind=kind, code=code, before=before, limit=limit
    )


@router.get("/applies/{apply_id}", response_model=CodeApplyRecord)
def get_apply(
    space_id: str, apply_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeApplyRecord:
    return applying.get_apply(session, principal, space_id, apply_id)


@router.get("/problems", response_model=CodeProblems)
def list_problems(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> CodeProblems:
    """问题清单：报表和模型引用的东西还在不在（只读，不建仓库，不跑 SQL 干跑）。"""
    _fresh(response)
    return resources.problems(session, principal, space_id)


@router.get("/publish-history", response_model=list[CodePublishRecord])
def publish_history(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    limit: int = Query(20, ge=1, le=50),
    before: datetime | None = None,
) -> list[CodePublishRecord]:
    """发布记录：已合并的变更按合并时间倒序（`before` = 上一页最后一条的合并时间）。"""
    _fresh(response)
    return publishing.list_records(session, principal, space_id, limit, before)


@router.post("/publish-history/{change_id}/restore", response_model=CodeRestoreResult)
def restore_publish(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeRestoreResult:
    """撤销这次发布：把它改过的内容恢复成发布之前的样子，放进我的草稿（还没发布）。"""
    return publishing.restore(session, principal, space_id, change_id)


@router.get("/changes/{change_id}/staleness", response_model=CodeStaleness)
def staleness(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeStaleness:
    """草稿过期了没有：主线上在草稿的基线之后被别人改过的资源。"""
    _fresh(response)
    return publishing.staleness(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/sync", response_model=CodeSyncResult)
def sync_latest(
    space_id: str,
    change_id: str,
    body: CodeSyncRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeSyncResult:
    """同步最新：无冲突就并进草稿，有冲突只返回逐项的冲突、草稿不动，带 `choices` 再来一次。"""
    return publishing.sync(session, principal, space_id, change_id, body)


@router.post("/changes/cleanup", response_model=CodeCleanupResult)
def cleanup_changes(
    space_id: str, body: CodeCleanupRequest, session: TenantSessionDep, principal: PrincipalDep
) -> CodeCleanupResult:
    """清理长期没动过的手动变更（评审级）：草稿、等批准的不碰，关掉的还能重新打开。"""
    return publishing.cleanup(session, principal, space_id, body)


@router.get("/stash", response_model=list[CodeStash])
def list_stashes(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> list[CodeStash]:
    """我在这个空间的全部编辑暂存（P2c-6：列出新建了、还没应用的）。"""
    _fresh(response)
    return stash.list_mine(session, principal, space_id)


@router.get("/row-policy-candidates", response_model=list[CodeRowPolicyCandidate])
def row_policy_candidates(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> list[CodeRowPolicyCandidate]:
    """编辑暂存里新建、还没上线的模型：部署页给它先选行权限。"""
    _fresh(response)
    return stash.row_policy_candidates(session, principal, space_id)


@router.get("/stash/{kind}/{code}", response_model=CodeStash | None)
def get_stash(
    space_id: str,
    kind: str,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeStash | None:
    """我的编辑暂存（版本管理 P2b）；没有是 null。只有本人读得到；没有仓库的空间不建仓库。"""
    _fresh(response)
    return stash.get(session, principal, space_id, kind, code)


@router.put("/stash/{kind}/{code}", response_model=CodeStash)
def save_stash(
    space_id: str,
    kind: str,
    code: str,
    body: CodeStashSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeStash:
    """写编辑暂存：带 `expected_revision`，另一个标签页先写过
    → 409 `STASH_CONFLICT`（带服务端那份）。"""
    return stash.save(session, principal, space_id, kind, code, body)


@router.post("/stash/{kind}/{code}/from-draft", response_model=CodeStash | None)
def adopt_stash_from_draft(
    space_id: str, kind: str, code: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeStash | None:
    """老草稿迁进编辑暂存（P2c-5）：编辑页打开时调一次；迁不了（已有暂存、申请发布中）返回空。"""
    return stash.adopt_from_draft(session, principal, space_id, kind, code)


@router.delete("/stash/{kind}/{code}", status_code=204)
def discard_stash(
    space_id: str, kind: str, code: str, session: TenantSessionDep, principal: PrincipalDep
) -> None:
    stash.discard(session, principal, space_id, kind, code)


@router.put("/presence", response_model=CodePresence)
def presence_beat(
    space_id: str, body: CodePresenceBeat, session: TenantSessionDep, principal: PrincipalDep
) -> CodePresence:
    """编辑页的心跳：记下我打开了这个资源，返回此刻还有谁也打开了它。只是提示。"""
    return publishing.beat(session, principal, space_id, body)


@router.get("/presence", response_model=CodePresence)
def presence_others(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    kind: str = Query(min_length=1, max_length=16),
    code: str = Query(min_length=1, max_length=128),
) -> CodePresence:
    _fresh(response)
    return publishing.others(session, principal, space_id, kind, code)


@router.delete("/presence", status_code=204)
def presence_leave(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    kind: str = Query(min_length=1, max_length=16),
    code: str = Query(min_length=1, max_length=128),
) -> Response:
    publishing.leave(session, principal, space_id, kind, code)
    return Response(status_code=204)


@router.post("/changes/{change_id}/approve", response_model=CodePublishResult)
def approve(
    space_id: str,
    change_id: str,
    body: CodePublishDecision,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodePublishResult:
    """审批人“批准并发布”：只批准提交上来的头，阻断项和发布同源。"""
    return publishing.approve(session, principal, space_id, change_id, body.comment.strip())


@router.post("/changes/{change_id}/return", response_model=CodeDraft)
def return_request(
    space_id: str,
    change_id: str,
    body: CodeReturnRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeDraft:
    """退回修改（必须写原因）：草稿回到申请人。"""
    return publishing.return_request(session, principal, space_id, change_id, body.comment.strip())


@router.post("/changes/{change_id}/withdraw", response_model=CodeDraft)
def withdraw(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeDraft:
    """撤回发布申请：回到编辑中。"""
    return publishing.withdraw(session, principal, space_id, change_id)


@router.get("/changes/{change_id}/preflight", response_model=CodePreflight)
def preflight(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodePreflight:
    """发布前的预检：只读，阻断项和 `publish` 同源。"""
    _fresh(response)
    return publishing.preflight(session, principal, space_id, change_id)


@router.get("/changes/{change_id}/publication", response_model=CodePublication)
def publication(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodePublication:
    _fresh(response)
    return publishing.publication(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/update", response_model=CodeChangeDetail)
def update_from_main(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    return service.update_from_main(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/abort-update", response_model=CodeChangeDetail)
def abort_update(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    return service.abort_update(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/reviews", response_model=CodeChangeDetail)
def review(
    space_id: str,
    change_id: str,
    body: CodeReviewCreate,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeChangeDetail:
    return service.review(session, principal, space_id, change_id, body)


@router.post("/changes/{change_id}/merge", response_model=CodeChangeDetail)
def merge(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    detail = service.merge(session, principal, space_id, change_id)

    deploy.after_merge(session, principal, space_id)
    return detail


@router.post("/changes/{change_id}/close", response_model=CodeChangeDetail)
def close(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    return service.set_closed(session, principal, space_id, change_id, True)


@router.post("/changes/{change_id}/reopen", response_model=CodeChangeDetail)
def reopen(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeChangeDetail:
    return service.set_closed(session, principal, space_id, change_id, False)


@router.get("/resources", response_model=list[CodeResource])
def list_main_resources(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> list[CodeResource]:
    _fresh(response)
    return resources.list_resources(session, principal, space_id, None)


@router.get("/resources/{kind}/{code}", response_model=CodeResourceDocument)
def get_main_resource(
    space_id: str,
    kind: CodeResourceKind,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    at: str | None = Query(None, pattern=r"^[0-9a-f]{40}$"),
    parent: bool = False,
) -> CodeResourceDocument:
    """主线上的这份资源；带 `at` 读那个提交时的（`parent=true` 读它的第一父提交时的），
    给修改历史看改动用。"""
    _fresh(response)
    if at is not None:
        return resources.get_resource_at(session, principal, space_id, kind, code, at, parent)
    return resources.get_resource(session, principal, space_id, None, kind, code)


@router.get("/resources/{kind}/{code}/references", response_model=CodeReferences)
def main_references(
    space_id: str,
    kind: CodeResourceKind,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeReferences:
    """它引用了谁、被谁引用（主线上）。"""
    _fresh(response)
    return resources.references_of(session, principal, space_id, None, kind, code)


@router.get(
    "/changes/{change_id}/resources/{kind}/{code}/references", response_model=CodeReferences
)
def change_references(
    space_id: str,
    change_id: str,
    kind: CodeResourceKind,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeReferences:
    _fresh(response)
    return resources.references_of(session, principal, space_id, change_id, kind, code)


@router.get("/changes/{change_id}/impact", response_model=CodeImpact)
def change_impact(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeImpact:
    """这个变更改了哪些资源，哪些下游要跟着重新验证、重建（总纲 §3.1 影响分析）。"""
    _fresh(response)
    return resources.impact(session, principal, space_id, change_id)


@router.post(
    "/changes/{change_id}/resources/{kind}/{code}/rename", response_model=CodeResourceDocument
)
def rename_change_resource(
    space_id: str,
    change_id: str,
    kind: CodeResourceKind,
    code: str,
    body: CodeResourceRename,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeResourceDocument:
    """改编码：目录改名，仓库里引用它的地方一起改（总纲 §2.1）。"""
    return resources.rename_resource(session, principal, space_id, change_id, kind, code, body)


@router.post(
    "/changes/{change_id}/resources/{kind}/{code}/move", response_model=CodeResourceDocument
)
def move_change_resource(
    space_id: str,
    change_id: str,
    kind: CodeResourceKind,
    code: str,
    body: CodeResourceMove,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeResourceDocument:
    """报表换目录（目录页的「移动」）：编码不变，部署后进对应的文件夹。"""
    return resources.move_resource(session, principal, space_id, change_id, kind, code, body)


@router.get("/changes/{change_id}/resources", response_model=list[CodeResource])
def list_change_resources(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> list[CodeResource]:
    _fresh(response)
    return resources.list_resources(session, principal, space_id, change_id)


@router.get("/changes/{change_id}/check", response_model=CodeCheck)
def check_change(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeCheck:
    _fresh(response)
    return resources.check(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/check/compile", response_model=CodeCheck)
def compile_change(
    space_id: str, change_id: str, session: TenantSessionDep, principal: PrincipalDep
) -> CodeCheck:
    """手动编译检查：受影响的模型交给 Cube 编译（SQL 干跑在 `/check` 里，每次都跑）。"""
    return preview.compile_check(session, principal, space_id, change_id, get_settings())


@router.get("/changes/{change_id}/resources/{kind}/{code}", response_model=CodeResourceDocument)
def get_change_resource(
    space_id: str,
    change_id: str,
    kind: CodeResourceKind,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeResourceDocument:
    _fresh(response)
    return resources.get_resource(session, principal, space_id, change_id, kind, code)


def _uuid_or_none(value: str | None) -> str | None:

    try:
        return str(uuid.UUID(value)) if value else None
    except ValueError:
        return None


def _assistant_audit(
    session: Session,
    principal: Principal,
    via: str | None,
    assistant_session: str | None,
    verb: Literal["write", "delete"],
    change_id: str,
    kind: str,
    code: str,
) -> None:

    if via != "assistant":
        return
    record(
        session,
        actor=principal,
        action=f"code.resource.assistant_{verb}",
        resource=change_id,
        detail={"kind": kind, "code": code, "session": _uuid_or_none(assistant_session)},
    )


@router.put("/changes/{change_id}/resources/{kind}/{code}", response_model=CodeResourceDocument)
def save_change_resource(
    space_id: str,
    change_id: str,
    kind: CodeResourceKind,
    code: str,
    body: CodeResourceSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
    via: str | None = Header(default=None, alias="X-Shuzi-Via"),
    assistant_session: str | None = Header(default=None, alias="X-Shuzi-Assistant-Session"),
) -> CodeResourceDocument:
    document = resources.save_resource(session, principal, space_id, change_id, kind, code, body)
    _assistant_audit(session, principal, via, assistant_session, "write", change_id, kind, code)
    return document


@router.delete("/changes/{change_id}/resources/{kind}/{code}", status_code=204)
def delete_change_resource(
    space_id: str,
    change_id: str,
    kind: CodeResourceKind,
    code: str,
    body: CodeResourceDelete,
    session: TenantSessionDep,
    principal: PrincipalDep,
    via: str | None = Header(default=None, alias="X-Shuzi-Via"),
    assistant_session: str | None = Header(default=None, alias="X-Shuzi-Assistant-Session"),
) -> Response:
    resources.delete_resource(session, principal, space_id, change_id, kind, code, body.base)
    _assistant_audit(session, principal, via, assistant_session, "delete", change_id, kind, code)
    return Response(status_code=204)


@router.get("/environments", response_model=list[CodeEnvironmentOut])
def list_environments(
    space_id: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> list[CodeEnvironmentOut]:
    _fresh(response)
    return deploy.environments(session, principal, space_id)


@router.post("/environments", response_model=CodeEnvironmentOut, status_code=201)
def create_environment(
    space_id: str, body: CodeEnvironmentCreate, session: TenantSessionDep, principal: PrincipalDep
) -> CodeEnvironmentOut:
    """按需加命名环境（"测试"等）：部署到它不碰生产的任何一行投影。"""
    return deploy.create_environment(session, principal, space_id, body)


@router.delete("/environments/{name}", status_code=204)
def delete_environment(
    space_id: str, name: str, session: TenantSessionDep, principal: PrincipalDep
) -> Response:
    deploy.delete_environment(session, principal, space_id, name)
    return Response(status_code=204)


@router.put("/environments/{name}", response_model=CodeEnvironmentOut)
def save_environment(
    space_id: str,
    name: str,
    body: CodeEnvironmentSave,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeEnvironmentOut:
    return deploy.save_environment(session, principal, space_id, name, body)


@router.put("/environments/{name}/uploads", response_model=CodeEnvironmentOut)
def save_upload_mapping(
    space_id: str,
    name: str,
    body: CodeUploadMapping,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeEnvironmentOut:
    return deploy.save_upload(session, principal, space_id, name, body)


@router.put("/environments/{name}/row-policies", response_model=CodeRowPolicySaved)
def save_row_policies(
    space_id: str,
    name: str,
    body: CodeRowPolicyMapping,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeRowPolicySaved:
    """只改模型的数据范围：空间的「设置模型的数据权限」或仓库管理员，不要整份环境设置的管理员门槛。
    `deploy` 为真时同一个事务里按已上线的提交排一单部署，让选择生效（回复带部署编号）。"""
    return deploy.save_row_policies(session, principal, space_id, name, body)


@router.put("/environments/{name}/refresh-schedule", response_model=CodeEnvironmentOut)
def save_refresh_schedule(
    space_id: str,
    name: str,
    body: CodeRefreshSchedule,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeEnvironmentOut:
    return deploy.save_refresh_schedule(session, principal, space_id, name, body)


@router.post(
    "/environments/{name}/deployments", response_model=CodeDeploymentDetail, status_code=202
)
def request_deployment(
    space_id: str,
    name: str,
    body: CodeDeploymentRequest,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeDeploymentDetail:
    return deploy.request_deployment(session, principal, space_id, name, body)


@router.post(
    "/environments/{name}/deployments/{deployment_id}/approve", response_model=CodeDeploymentDetail
)
def approve_deployment(
    space_id: str,
    name: str,
    deployment_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeDeploymentDetail:
    """受保护环境：审批人批准后这单才进队列（总纲 §5）。"""
    return deploy.approve_deployment(session, principal, space_id, name, deployment_id)


@router.post(
    "/environments/{name}/deployments/{deployment_id}/reject", response_model=CodeDeploymentDetail
)
def reject_deployment(
    space_id: str,
    name: str,
    deployment_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CodeDeploymentDetail:
    return deploy.reject_deployment(session, principal, space_id, name, deployment_id)


@router.get("/environments/{name}/deployments", response_model=list[CodeDeploymentSummary])
def list_deployments(
    space_id: str, name: str, session: TenantSessionDep, principal: PrincipalDep, response: Response
) -> list[CodeDeploymentSummary]:
    _fresh(response)
    return deploy.list_deployments(session, principal, space_id, name)


@router.get("/deployments/{deployment_id}", response_model=CodeDeploymentDetail)
def get_deployment(
    space_id: str,
    deployment_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> CodeDeploymentDetail:
    _fresh(response)
    return deploy.get_deployment(session, principal, space_id, deployment_id)


@router.post("/changes/{change_id}/preview/datasets/{code}/tables/{table_id}", status_code=202)
def preview_table(
    space_id: str,
    change_id: str,
    code: str,
    table_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    body: PreviewFilters | None = None,
) -> dict[str, str]:
    """预览结果用原有的 /dataset-collections/jobs/{job_id}、/rows、/values 读取。
    带筛选 = 按筛选从全量重新取（只给直接查连接的 SQL 表，见 `preview.filtered_draft`）。"""
    return preview.preview_table(session, principal, space_id, change_id, code, table_id, body)


@router.post(
    "/changes/{change_id}/preview/datasets/{code}/tables/{table_id}/values",
    response_model=CollectionColumnValues,
)
def preview_values(
    space_id: str,
    change_id: str,
    code: str,
    table_id: str,
    body: PreviewValues,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> CollectionColumnValues:
    """筛选器的取值清单从来源取（只给直接查连接的 SQL 表：它的预览只读来源的前 N 行）。"""
    return preview.preview_values(session, principal, space_id, change_id, code, table_id, body)


@router.post("/changes/{change_id}/preview/datasets/{code}/build", status_code=202)
def build_preview_dataset(
    space_id: str, change_id: str, code: str, session: TenantSessionDep, principal: PrincipalDep
) -> dict[str, str]:
    """预览构建：入队让 scheduler 构建（API 不写数据平面），返回作业号供轮询。"""
    return preview.build_dataset(session, principal, space_id, change_id, code)


@router.get("/preview/view-as-people", response_model=list[SpacePerson])
def preview_view_as_people(
    space_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
    q: Annotated[str, Query(max_length=100)] = "",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[SpacePerson]:
    """试查询「以…身份查看」的选人清单（只给能用这个功能的人）。"""
    _fresh(response)
    return preview.view_as_people(session, principal, space_id, q, limit)


@router.get("/changes/{change_id}/preview/builds", response_model=list[CodePreviewBuild])
def list_preview_builds(
    space_id: str,
    change_id: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    response: Response,
) -> list[CodePreviewBuild]:
    _fresh(response)
    return preview.preview_builds(session, principal, space_id, change_id)


@router.post("/changes/{change_id}/preview/models/{code}", response_model=CodePreviewModel)
def preview_model(
    space_id: str,
    change_id: str,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    trial: str | None = Query(default=None, pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$"),
) -> CodePreviewModel:
    return preview.preview_model(
        session, principal, space_id, change_id, code, get_settings(), trial=trial
    )


@router.post(
    "/changes/{change_id}/preview/models/{code}/row-coverage", response_model=CodeRowCoverage
)
def preview_model_row_coverage(
    space_id: str,
    change_id: str,
    code: str,
    session: TenantSessionDep,
    principal: PrincipalDep,
    view: str | None = Query(default=None, pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,127}$"),
) -> CodeRowCoverage:
    """编辑页选中视图时的行权限覆盖检查：对正在编辑的定义跑部署用的同一个探针，只读、只编译不取数。
    `view`：只查这一个视图（编辑页只问打开的那个）；不带就查全部对下游开放的视图。"""
    return preview.row_coverage_check(
        session, principal, space_id, change_id, code, get_settings(), view=view
    )


@router.post("/changes/{change_id}/workflows/{code}/error-handlers/test")
def test_error_handler(
    space_id: str,
    change_id: str,
    code: str,
    body: ErrorHandler,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> dict[str, str]:
    """变更里的工作流（还没部署也行）的全局异常处理器发一条测试消息。"""
    return preview.test_error_handler(session, principal, space_id, change_id, code, body)


@router.post(
    "/changes/{change_id}/workflows/{code}/runs", response_model=RunRecord, status_code=202
)
def run_workflow(
    space_id: str,
    change_id: str,
    code: str,
    body: CodeWorkflowRun,
    request: Request,
    session: TenantSessionDep,
    principal: PrincipalDep,
) -> RunRecord:
    """进度、结果照旧用 /flows/runs/{run_id}/stream 与调试缓存接口读。"""
    from apps.api.routers.flows import _request_ip, _to_run_record

    run = preview.run_workflow(
        session,
        principal,
        space_id,
        change_id,
        code,
        body,
        request_ip=_request_ip(request),
        user_agent=request.headers.get("user-agent", "").strip()[:512] or None,
    )
    record(
        session,
        actor=principal,
        action="code.workflow.run",
        resource=f"{space_id}:{code}",
        detail={"run_id": run.id, "change_id": change_id, "node_id": body.node_id},
    )
    return _to_run_record(run)


@router.post("/changes/{change_id}/preview/query", response_model=NativeQueryResult)
def preview_query(
    space_id: str,
    change_id: str,
    body: CodePreviewQuery,
    response: Response,
    http: Request,
    session: TenantSessionDep,
    principal: PrincipalDep,
    query_service: QueryServiceDep,
) -> NativeQueryResult:

    timer = StageTimer()
    token = current_timer.set(timer)
    try:
        with perf_monitor.attributed_from(http.headers, default="trial"):
            result = preview.preview_query(
                session, principal, space_id, change_id, body, query_service
            )
            recorded = perf_monitor.last_recorded.get() is not None
    finally:
        current_timer.reset(token)
    response.headers["Server-Timing"] = timer.header()
    if recorded:
        response.headers["X-Shuzi-Perf-Record"] = "1"
    return result


@router.post("/changes/{change_id}/preview/sql", response_model=CompiledQuery)
def preview_sql(
    space_id: str,
    change_id: str,
    body: CodePreviewQuery,
    session: TenantSessionDep,
    principal: PrincipalDep,
    query_service: QueryServiceDep,
) -> CompiledQuery:
    return preview.preview_sql(session, principal, space_id, change_id, body, query_service)
