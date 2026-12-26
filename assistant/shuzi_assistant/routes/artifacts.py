from __future__ import annotations

import uuid
from datetime import datetime, timezone

import anyio
from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import attachment_store, config_store, secret_scan, store
from shuzi_assistant.artifacts import basic_problems
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.compaction import CARRIED_MARK, RECEIPT_MARK
from shuzi_assistant.contracts import (
    ArtifactContentRequest,
    ArtifactDetail,
    ArtifactFromAttachmentRequest,
    ArtifactImportRequest,
    ArtifactMarkRequest,
    ArtifactPropsRequest,
    ArtifactPublishCheck,
    ArtifactRollbackRequest,
    ArtifactSavedRequest,
    ArtifactStyleRequest,
    ArtifactSummary,
    ArtifactVersionOut,
    PageStatusReport,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.hardcoded import cells_from_llm_text, hardcoded_numbers, new_hardcoded_numbers
from shuzi_assistant.models import ArtifactRow, ArtifactVersionRow
from shuzi_assistant.page_kit import external_problems, load_kit, set_style, style_of
from shuzi_assistant.page_kit.checks import component_problems, set_card_props

router = APIRouter(prefix="/api/v1/assistant/sessions/{session_id}/artifacts", tags=["assistant"])


def _summary(row: ArtifactRow) -> dict[str, object]:
    return {
        "id": row.id,
        "kind": row.kind,
        "title": row.title,
        "latest_version": row.latest_version,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "origin": row.origin,
        "space_id": row.space_id,
        "saved_to": row.saved_to,
    }


def _missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "产物不存在", 404)


def _reject_new_secrets(code: str, kind: str, content: str, baseline: str | None) -> None:

    leaked = secret_scan.new_hits(content, baseline)
    if leaked:
        raise AssistantError(code, secret_scan.page_problem(leaked, kind), 422)


_SCANNED = frozenset({"report", "html", "svg", "mermaid"})


def secret_warning(row: ArtifactRow, versions: list[ArtifactVersionRow]) -> str | None:

    if row.kind not in _SCANNED or not versions:
        return None
    hits = secret_scan.scan(max(versions, key=lambda v: v.version).content)
    if not hits:
        return None
    return f"疑似带着密钥：{secret_scan.where(hits)}。分享或发布会把它带出去，请先去掉"


REQUEST_LIMIT = 200


def _request_of(parts: list[dict[str, object]] | None) -> str | None:

    if parts is None:
        return None
    text = "\n".join(str(p.get("text", "")) for p in parts if p.get("type") == "text").strip()
    if not text or text.startswith((RECEIPT_MARK, CARRIED_MARK)):
        return None
    return " ".join(text.split())[:REQUEST_LIMIT]


@router.get("", response_model=list[ArtifactSummary])
async def list_artifacts(
    session_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> list[ArtifactSummary]:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        rows = await store.list_artifacts(s, session_id)
        return [ArtifactSummary(**_summary(r)) for r in rows]


async def artifact_detail(
    s: AsyncSession, session_id: uuid.UUID, artifact_id: uuid.UUID, *, hidden: bool = False
) -> ArtifactDetail:

    row = await store.get_artifact(s, session_id, artifact_id, hidden=hidden)
    if row is None:
        raise _missing()
    versions = await store.artifact_versions(s, artifact_id)

    said = await store.user_message_parts(
        s, session_id, {v.message_id for v in versions if v.message_id is not None}
    )
    return detail_of(row, versions, said)


def detail_of(
    row: ArtifactRow,
    versions: list[ArtifactVersionRow],
    said: dict[uuid.UUID, list[dict[str, object]]],
) -> ArtifactDetail:

    return ArtifactDetail(
        **_summary(row),
        secret_warning=secret_warning(row, versions),
        versions=[
            ArtifactVersionOut(
                version=v.version,
                content=v.content,
                created_at=v.created_at,
                source=v.source,
                message_id=v.message_id,
                note=v.note,
                marked=v.marked,
                name=v.name,
                remark=v.remark,
                request=_request_of(said.get(v.message_id)) if v.message_id else None,
                actor_id=v.actor_id,
                actor_name=v.actor_name,
                present=v.present or [],
            )
            for v in versions
        ],
    )


@router.post("/import", response_model=ArtifactDetail)
async def import_page(
    session_id: uuid.UUID,
    body: ArtifactImportRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """把平台数据应用的页面原样取进对话，成为一份带来源的 HTML 产物（「请求修改」用）。不经大模型。

    内容逐字存下、**不跑页面检查**：副本要和取到的那一份一模一样（发布时靠“线上内容是不是这份产物的某一版”
    判断线上有没有被别人改过）；老页面里加载不了的地址，助手下一次改它时由现有检查打回。
    密钥同理不拦（没有基线、拦了用户就改不了自己的页面），只在返回的 `secret_warning` 里提醒；
    之后助手 / 编辑模式再往里加的密钥照样拦（只认新引入的）。

    只认会话所有者（别人、别的租户、被隐藏的会话都是同一个 404）；会话必须属于报表所在的空间——
    否则助手在这个对话里查不到它，也发布不回去。**防重复触发**：同一会话里同一来源已经有副本就返回那一份
    （以先到的为准，连点、重试不留下第二份）。会话正在生成时 409。"""
    db = request.app.state.db
    origin = body.origin
    async with db.session() as s:
        session = await store.get_session(s, principal, session_id)
        if session is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        if session.space_id != origin.space_id:
            raise AssistantError("SPACE_MISMATCH", "这个对话不属于这份报表所在的空间", 422)
        existing = await store.find_copy(s, session_id, origin.kind, origin.code)
        if existing is not None:
            return await artifact_detail(s, session_id, existing.id)
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with db.session() as s:
            row = await store.create_artifact(
                s,
                session_id,
                "html",
                body.title,
                body.html,
                source="import",
                note=f"取自数据应用《{origin.name}》",
                origin=origin.model_dump(),
            )
            return await artifact_detail(s, session_id, row.id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)


@router.post("/from-attachment", response_model=ArtifactDetail)
async def save_attachment_as_page(
    session_id: uuid.UUID,
    body: ArtifactFromAttachmentRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """上传的 html 附件另存为本会话的一份 HTML 产物（附件页签里「另存为新页面」）。不经大模型。

    附件必须属于这个会话、是 html（按名字或类型认）；内容是浏览器里那份工作副本（附件页签里
    改过的），**逐字存下、不跑页面检查**——和取数据应用副本（`/import`）同一个理由：这是用户
    自己的文件，不是助手写的，
    加载不了的地址由助手下一次改它时的检查打回；疑似密钥不拦，在返回的 `secret_warning` 里提醒。
    只认会话所有者；会话正在生成时 409。"""
    db = request.app.state.db
    async with db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        meta = await attachment_store.get_meta(s, principal, session_id, body.attachment_id)
        if meta is None:
            raise AssistantError("NOT_FOUND", "附件不存在", 404)
        name = str(meta.name).lower()
        if not (name.endswith((".html", ".htm")) or str(meta.media_type).startswith("text/html")):
            raise AssistantError("INVALID_REQUEST", "这个附件不是 HTML 页面", 422)
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with db.session() as s:
            row = await store.create_artifact(
                s,
                session_id,
                "html",
                body.title,
                body.html,
                source="import",
                note=f"另存自附件《{meta.name}》"[:200],
            )
            return await artifact_detail(s, session_id, row.id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)


@router.get("/{artifact_id}", response_model=ArtifactDetail)
async def get_artifact(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        return await artifact_detail(s, session_id, artifact_id)


@router.put("/{artifact_id}/status", status_code=204)
async def report_page_status(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: PageStatusReport,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    """浏览器报来的页面运行情况（`page_status` 工具读它）。只收本人会话里的 html 产物；
    只记最新一份、只在内存里（见 page_status.py）。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None or row.kind != "html":
            raise _missing()
    await request.app.state.page_status.put(artifact_id, body)
    return Response(status_code=204)


@router.post("/{artifact_id}/style", response_model=ArtifactDetail)
async def set_artifact_style(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: ArtifactStyleRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """给一份 HTML 页面换风格：只替换根元素的 `data-style`，存成新的一版（来由 `style`）。
    不经大模型。

    只认会话所有者（别人、别的租户、被隐藏的会话都是同一个 404）。**防重复触发**：已经是这套风格
    就原样返回、不加版本（以先到的为准）。会话正在生成时 409——助手这一轮可能也在写这份产物，
    两边各加一版会撞号。

    **连着换几次风格只算一版**（版本太多看着困惑）：最新一版本身就是换风格存的、
    没被标记，就改写它，说明写“最初的风格 → 现在的风格”；
    中间隔了别的版本（助手写的、编辑的）照旧另起一版。"""
    db = request.app.state.db
    async with db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None:
            raise _missing()
        if row.kind != "html":
            raise AssistantError("NOT_A_PAGE", "只有 HTML 页面能换风格", 422)
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with db.session() as s:
            versions = {v.version: v for v in await store.artifact_versions(s, artifact_id)}
            latest = versions[max(versions)]
            rewrite = (
                latest.source == "style" and not latest.marked and latest.version - 1 in versions
            )
            kit = load_kit()
            origin = versions[latest.version - 1] if rewrite else latest
            before = kit.style(style_of(origin.content))
            after = kit.style(body.style)
            updated = set_style(latest.content, after.id)
            _reject_new_secrets("INVALID_CONTENT", row.kind, updated, latest.content)
            note = f"换风格：{before.name} → {after.name}"
            if updated == latest.content:
                pass
            elif rewrite:
                await store.rewrite_artifact_version(s, artifact_id, latest.version, updated, note)
            else:
                await store.add_artifact_version(s, artifact_id, updated, source="style", note=note)
            return await artifact_detail(s, session_id, artifact_id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)


@router.post("/{artifact_id}/props", response_model=ArtifactDetail)
async def set_artifact_props(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: ArtifactPropsRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """属性面板：改一张组件图卡标签上的参数（标题、占几栏、组件自己的参数），存成新的一版
    （来由 `props`）。不经大模型，别的地方逐字不动。

    只认会话所有者（别人、别的租户、被隐藏的会话都是同一个 404）。改完的页面过一遍保存前的检查，
    **只拦这次改动新引入的问题**（页面别处本来就有的不算在这次头上）。**防重复触发**：改完和现在
    一样就原样返回、不加版本（以先到的为准）。会话正在生成时 409——助手这一轮可能也在写这份产物。"""
    db = request.app.state.db
    async with db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None:
            raise _missing()
        if row.kind != "html":
            raise AssistantError("NOT_A_PAGE", "只有 HTML 页面里的图卡能改参数", 422)
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with db.session() as s:
            versions = await store.artifact_versions(s, artifact_id)
            latest = max(versions, key=lambda v: v.version)
            try:
                updated, title, changed = set_card_props(latest.content, body.card, body.props)
            except ValueError as error:
                raise AssistantError("INVALID_PROPS", str(error), 422) from error
            already = set(component_problems(latest.content))
            problems = [p for p in component_problems(updated) if p not in already]
            if problems:
                raise AssistantError("INVALID_PROPS", "；".join(problems), 422)
            _reject_new_secrets("INVALID_PROPS", row.kind, updated, latest.content)
            if updated != latest.content:
                await store.add_artifact_version(
                    s,
                    artifact_id,
                    updated,
                    source="props",
                    note=f"调整「{title}」：{'、'.join(changed)}"[:200],
                )
            return await artifact_detail(s, session_id, artifact_id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)


_SOURCE_MARK = "data-sz-src"
EDIT_NOTE = "在编辑模式里修改"


def _page_problems(content: str, sources: list[str]) -> list[str]:

    return [
        *basic_problems("html", content),
        *external_problems(content, sources),
        *component_problems(content),
    ]


@router.put("/{artifact_id}/content", response_model=ArtifactDetail)
async def save_edited_page(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: ArtifactContentRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """编辑模式的自动保存（设计 §4.3）：浏览器把改动套在源码上（只改那一个标签 / 那一段文字），
    停手 1.5 秒存整份。
    不经大模型。

    **同一次编辑只出一个版本**：最新一版正是这个 `edit_id` 存的，就改写它；
    否则在最新一版之后加一版（来由 `edit`）。
    `base_version` 不是最新一版（助手或别处先写了）409 `EDIT_CONFLICT`，浏览器不覆盖别人的。
    照写入时的检查（大小、外部地址、组件）跑一遍，**只拦这次编辑新引入的问题**——基线是这次编辑开始前的那一版，
    改写时不拿自己上一次存的当基线。内容和最新一版一样不加版本（防重复触发，以先到的为准）。
    只认会话所有者（别人、别的租户、被隐藏的会话都是同一个 404）；会话正在生成时 409。"""
    db = request.app.state.db
    if _SOURCE_MARK in body.content:
        raise AssistantError(
            "INVALID_CONTENT", f"页面里带着编辑时才有的 {_SOURCE_MARK} 编号，没有保存", 422
        )
    async with db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None:
            raise _missing()
        if row.kind != "html":
            raise AssistantError("NOT_A_PAGE", "只有 HTML 页面有编辑模式", 422)
        settings = await config_store.tenant_settings(
            s, principal.tenant_id, request.app.state.settings.max_tool_rounds
        )
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with db.session() as s:
            versions = {v.version: v for v in await store.artifact_versions(s, artifact_id)}
            latest = versions[max(versions)]
            if latest.version != body.base_version:
                raise AssistantError(
                    "EDIT_CONFLICT",
                    f"这份页面已经有了第 {latest.version} 版（别处刚写过），这次的修改没有保存",
                    409,
                )

            rewrite = (
                latest.source == "edit" and latest.edit_id == body.edit_id and not latest.marked
            )
            before = versions.get(latest.version - 1) if rewrite else latest
            baseline = (
                set(_page_problems(before.content, settings.page_sources)) if before else set()
            )
            problems = [
                p for p in _page_problems(body.content, settings.page_sources) if p not in baseline
            ]
            if problems:
                raise AssistantError("INVALID_CONTENT", "；".join(problems), 422)
            _reject_new_secrets(
                "INVALID_CONTENT", row.kind, body.content, before.content if before else None
            )
            note = body.note.strip() or EDIT_NOTE
            if rewrite:
                if body.content != latest.content or note != latest.note:
                    await store.rewrite_artifact_version(
                        s, artifact_id, latest.version, body.content, note
                    )
            elif body.content != latest.content:
                await store.add_artifact_version(
                    s, artifact_id, body.content, source="edit", note=note, edit_id=body.edit_id
                )
            return await artifact_detail(s, session_id, artifact_id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)


@router.post("/{artifact_id}/rollback", response_model=ArtifactDetail)
async def rollback_artifact(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: ArtifactRollbackRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """回滚 = 把第 N 版的内容存成**新的一版**（来由 `rollback`，标题不变），不删任何版本；
    助手下一轮读到的就是回滚后的内容。任何种类的产物都能回滚。

    只认会话所有者（别人、别的租户、被隐藏的会话都是同一个 404）。**防重复触发**：最新一版的内容
    已经和第 N 版一样（连点两次、回到最新一版自己）就原样返回、不加版本（以先到的为准）。
    会话正在生成时 409——助手这一轮可能也在写这份产物，两边各加一版会撞号。"""
    db = request.app.state.db
    async with db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)

        if row is None or row.kind == "office":
            raise _missing()
        if not await store.try_acquire_busy(s, session_id):
            raise AssistantError("SESSION_BUSY", "上一条回答还在生成，请稍后再试", 409)
    try:
        async with db.session() as s:
            versions = await store.artifact_versions(s, artifact_id)
            target = next((v for v in versions if v.version == body.version), None)
            if target is None:
                raise AssistantError("NOT_FOUND", f"没有第 {body.version} 版", 404)
            latest = max(versions, key=lambda v: v.version)

            _reject_new_secrets("INVALID_CONTENT", row.kind, target.content, latest.content)
            if latest.content != target.content:
                await store.add_artifact_version(
                    s,
                    artifact_id,
                    target.content,
                    source="rollback",
                    note=f"回滚到第 {body.version} 版",
                )
            return await artifact_detail(s, session_id, artifact_id)
    finally:
        with anyio.CancelScope(shield=True):
            async with db.session() as s:
                await store.release_busy(s, session_id)


@router.put("/{artifact_id}/versions/{version}/mark", response_model=ArtifactDetail)
async def mark_artifact_version(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    version: int,
    body: ArtifactMarkRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """给某一版打 / 取消标记，或另存为版本（带 `name` / `remark`）。只改这几个字段，不加版本，
    所以不占会话的忙碌锁（助手正在生成时也能标；标过的那一版，助手这一轮接着写会另起一版，不改写它）。
    幂等：重复设成同一个值没有副作用。"""
    async with request.app.state.db.session() as s:
        if await store.get_session(s, principal, session_id) is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None or row.kind == "office":
            raise _missing()
        if not await store.set_version_marked(
            s, artifact_id, version, body.marked, name=body.name, remark=body.remark
        ):
            raise AssistantError("NOT_FOUND", f"没有第 {version} 版", 404)
        return await artifact_detail(s, session_id, artifact_id)


@router.get("/{artifact_id}/publish-check", response_model=ArtifactPublishCheck)
async def publish_check(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactPublishCheck:
    """「保存到平台」之前：最新一版里写死了本会话查询结果里的哪些数（和 `propose_edit` 存数据应用时
    同一道检查，副本只算相对第 1 版新增的）。只读，只认会话所有者。"""
    async with request.app.state.db.session() as s:
        session = await store.get_session(s, principal, session_id)
        if session is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None:
            raise _missing()
        if row.kind != "html":
            raise AssistantError("NOT_A_PAGE", "只有 HTML 页面能存成数据应用", 422)
        content = await store.latest_artifact_content(s, row) or ""
        first = await store.artifact_version_content(s, row.id, 1) if row.origin else None
        cells: set[str] = set()
        for text in await store.session_llm_texts(s, session_id):
            cells |= cells_from_llm_text(text)
    found = (
        hardcoded_numbers(content, cells)
        if first is None
        else new_hardcoded_numbers(content, first, cells)
    )
    return ArtifactPublishCheck(hardcoded=found, space_id=session.space_id)


@router.put("/{artifact_id}/saved", response_model=ArtifactDetail)
async def mark_saved(
    session_id: uuid.UUID,
    artifact_id: uuid.UUID,
    body: ArtifactSavedRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """「保存到平台」写成功之后记下存成了哪个数据应用（界面显示“已保存为 X”、再点是“更新到平台”）。

    只是记号：写进平台已经由浏览器用用户自己的令牌做完了，这里不碰平台、不加版本。只认会话所有者；
    对话属于某个空间时只能记成这个空间里的数据应用（存的时候也是存进对话所属空间）。同一份再记一遍
    是覆盖（以最后一次为准）。"""
    async with request.app.state.db.session() as s:
        session = await store.get_session(s, principal, session_id)
        if session is None:
            raise AssistantError("NOT_FOUND", "会话不存在", 404)
        row = await store.get_artifact(s, session_id, artifact_id)
        if row is None:
            raise _missing()
        if row.kind != "html":
            raise AssistantError("NOT_A_PAGE", "只有 HTML 页面能存成数据应用", 422)
        if session.space_id is not None and session.space_id != body.space_id:
            raise AssistantError("SPACE_MISMATCH", "这个对话不属于这个空间", 422)
        if body.version > row.latest_version:
            raise AssistantError("INVALID_VERSION", "没有这一版", 422)
        row.saved_to = {
            **body.model_dump(),
            "kind": "dataapp",
            "saved_at": datetime.now(timezone.utc).isoformat(),
        }
        await s.flush()
        return await artifact_detail(s, session_id, artifact_id)
