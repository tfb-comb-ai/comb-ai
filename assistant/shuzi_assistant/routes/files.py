from __future__ import annotations

import json
import uuid
from typing import TypeVar
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import UploadFile

from shuzi_assistant import (
    attachment_store,
    config_store,
    file_store,
    office_store,
    store,
)
from shuzi_assistant.auth import Principal, current_principal
from shuzi_assistant.contracts import (
    OFFICE_MAX_BYTES,
    ArtifactDetail,
    ArtifactMarkRequest,
    ArtifactRollbackRequest,
    FileCreateMeta,
    FilePatch,
    FileSummary,
    OfficeContent,
    OfficeSaveMeta,
)
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.models import ArtifactRow
from shuzi_assistant.routes.artifacts import _summary, detail_of

router = APIRouter(prefix="/api/v1/assistant/files", tags=["assistant"])

EDIT_NOTE = "在线编辑"
_ZIP = b"PK\x03\x04"
_META_BYTES = 256 * 1024
M = TypeVar("M", bound=BaseModel)


def missing() -> AssistantError:
    return AssistantError("NOT_FOUND", "Office 文件不存在", 404)


def conflict(latest: int) -> AssistantError:
    return AssistantError(
        "EDIT_CONFLICT", f"这份文件已经有了第 {latest} 版（别处刚写过），这次的修改没有保存", 409
    )


def check_bytes(fmt: str, data: bytes) -> None:

    if fmt == "md":
        try:
            data.decode("utf-8")
        except UnicodeDecodeError as error:
            raise AssistantError("INVALID_REQUEST", "Markdown 文件要是 UTF-8 文本", 422) from error
    elif not data.startswith(_ZIP):
        raise AssistantError("INVALID_REQUEST", "不是 xlsx / docx / pptx 文件", 422)


async def read_form(request: Request, model: type[M], *, text_ok: bool = False) -> tuple[bytes, M]:

    if int(request.headers.get("content-length") or 0) > OFFICE_MAX_BYTES + 2 * _META_BYTES:
        raise AssistantError("PAYLOAD_TOO_LARGE", "文件超过 50MB", 413)
    async with request.form(max_files=1, max_fields=2, max_part_size=_META_BYTES) as form:
        upload, raw = form.get("file"), form.get("meta")
        if not isinstance(upload, UploadFile) or not isinstance(raw, str):
            raise AssistantError("INVALID_REQUEST", "缺少文件或 meta", 422)
        data = await upload.read(OFFICE_MAX_BYTES + 1)
    if len(data) > OFFICE_MAX_BYTES:
        raise AssistantError("PAYLOAD_TOO_LARGE", "文件超过 50MB", 413)
    if not text_ok and not data.startswith(_ZIP):
        raise AssistantError("INVALID_REQUEST", "不是 xlsx / docx / pptx 文件", 422)
    try:
        meta = model.model_validate_json(raw)
    except ValidationError as error:
        message = f"meta 不对：{error.errors()[0]['msg']}"
        raise AssistantError("INVALID_REQUEST", message, 422) from error
    return data, meta


async def check_cap(
    request: Request, s: AsyncSession, owner: Principal, space_id: str | None, more: int, name: str
) -> None:

    cap = request.app.state.settings.office_owner_bytes
    if await file_store.owner_bytes(s, owner, space_id) + more > cap:
        raise AssistantError(
            "FILES_FULL",
            f"「{name}」存不下了：你在这个空间的 Office 文件合计不能超过 {cap // 1024 // 1024}MB，"
            "请先删掉不用的文件",
            413,
        )


async def file_detail(s: AsyncSession, p: Principal, row: ArtifactRow) -> ArtifactDetail:
    versions = await store.artifact_versions(s, row.id)
    said = await file_store.said(s, p, {v.message_id for v in versions if v.message_id})
    return detail_of(row, versions, said)


@router.get("", response_model=list[FileSummary])
async def list_files(
    request: Request,
    space_id: str | None = None,
    principal: Principal = Depends(current_principal),
) -> list[FileSummary]:
    """我在这个空间的 Office 文件（新改的在前）。没有空间的老文件在哪个空间都列出。"""
    async with request.app.state.db.session() as s:
        rows = await file_store.list_files(s, principal, space_id)
        contents = await file_store.latest_contents(s, rows)
    out: list[FileSummary] = []
    for row in rows:
        content = office_store.content_of(contents.get(row.id, ""))
        if content is None:
            continue
        out.append(
            FileSummary(
                **_summary(row),
                format=content.format,
                name=content.name,
                size=content.size,
                pinned=row.pinned_at is not None,
            )
        )
    return out


@router.post("", response_model=ArtifactDetail)
async def create_file(
    request: Request, principal: Principal = Depends(current_principal)
) -> ArtifactDetail:
    """新建一份 Office 文件，字节存成第 1 版（来由 `import`）：上传 / 导入的文件、新建的空白文件、
    取自对话里的附件。在对话里建的随对话的空间，并被这个对话引用。"""
    db = request.app.state.db
    data, meta = await read_form(request, FileCreateMeta, text_ok=True)
    check_bytes(meta.format, data)
    async with db.session() as s:
        space_id = meta.space_id
        if meta.session_id is not None:
            session = await store.get_session(s, principal, meta.session_id)
            if session is None:
                raise AssistantError("NOT_FOUND", "会话不存在", 404)
            space_id = session.space_id
            if meta.attachment_id is not None:
                found = await attachment_store.get_meta(
                    s, principal, meta.session_id, meta.attachment_id
                )
                if found is None:
                    raise AssistantError("NOT_FOUND", "附件不存在", 404)
                existing = await file_store.copy_of_attachment(s, principal, meta.attachment_id)
                if existing is not None:
                    await file_store.link(s, meta.session_id, existing.id)
                    return await file_detail(s, principal, existing)
        if meta.session_id is None and space_id is not None:
            await request.app.state.platform.require_space(principal, space_id)
        name = store.scrub(meta.name)[:255]
        await check_cap(request, s, principal, space_id, len(data), name)
        content = OfficeContent(
            format=meta.format,
            name=name,
            sha256="0" * 64,
            size=len(data),
            lossy=meta.lossy,
            report=meta.report,
            saved_as=meta.saved_as,
            from_attachment=meta.attachment_id,
        )
        row = await file_store.create_file(
            s,
            principal,
            space_id,
            store.scrub(meta.title)[:200],
            office_store.dump(content),
            source="import",
            note=meta.note,
        )
        sha = await office_store.put_blob(s, principal.tenant_id, row.id, data)
        version = (await store.artifact_versions(s, row.id))[0]
        version.content = office_store.dump(content.model_copy(update={"sha256": sha}))
        if meta.session_id is not None:
            await file_store.link(s, meta.session_id, row.id)
        await s.flush()
        return await file_detail(s, principal, row)


@router.post("/convert")
async def convert_file(
    request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    """导入的老格式 → 能在线编辑的格式（官方 `<app>-cli convert`，在没网的执行器里跑），
    **只转、不存**：multipart `file` + `from`（扩展名）。回转好的字节；
    命令行说没读进来的东西（每条一行，英文原文）
    放在 `X-Shuzi-Convert-Notes` 头里（JSON 数组，百分号编码）。浏览器拿去照常新建文件。
    执行器不可用 503 `OFFICE_EXEC_UNAVAILABLE`；转不了 422 `CONVERT_FAILED`。"""
    from shuzi_assistant.office_craft import CONVERT, ExecFailedError, ExecUnavailableError
    from shuzi_assistant.routes.office_ai import craft_of

    del principal
    if int(request.headers.get("content-length") or 0) > OFFICE_MAX_BYTES + _META_BYTES:
        raise AssistantError("PAYLOAD_TOO_LARGE", "文件超过 50MB", 413)
    async with request.form(max_files=1, max_fields=1, max_part_size=_META_BYTES) as form:
        upload, source = form.get("file"), form.get("from")
        if not isinstance(upload, UploadFile) or not isinstance(source, str):
            raise AssistantError("INVALID_REQUEST", "缺少文件或 from", 422)
        data = await upload.read(OFFICE_MAX_BYTES + 1)
    if len(data) > OFFICE_MAX_BYTES:
        raise AssistantError("PAYLOAD_TOO_LARGE", "文件超过 50MB", 413)
    extension = source.strip().lower()
    if extension not in CONVERT:
        raise AssistantError("INVALID_REQUEST", f"不能转换 .{extension[:10]} 文件", 422)
    try:
        out, notes = await craft_of(request).convert(extension, data)
    except ExecUnavailableError:
        raise AssistantError("OFFICE_EXEC_UNAVAILABLE", "服务端执行器不可用", 503) from None
    except ExecFailedError as error:
        raise AssistantError("CONVERT_FAILED", str(error), 422) from None
    return Response(
        content=out,
        media_type="application/octet-stream",
        headers={"X-Shuzi-Convert-Notes": quote(json.dumps(notes, ensure_ascii=False))},
    )


@router.get("/{file_id}", response_model=ArtifactDetail)
async def get_file(
    file_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> ArtifactDetail:
    async with request.app.state.db.session() as s:
        row = await file_store.get_file(s, principal, file_id)
        if row is None:
            raise missing()
        return await file_detail(s, principal, row)


@router.put("/{file_id}", response_model=ArtifactDetail)
async def save_file(
    file_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> ArtifactDetail:
    """保存一版（自动保存和手动保存都走这里）。来由 `edit`；
    同一个 `edit_id` 再存改写它上一次存出来的那一版。"""
    db = request.app.state.db
    async with db.session() as s:
        if await file_store.get_file(s, principal, file_id) is None:
            raise missing()
    data, meta = await read_form(request, OfficeSaveMeta, text_ok=True)
    async with db.session() as s:
        row = await file_store.get_file(s, principal, file_id, lock=True)
        if row is None:
            raise missing()
        versions = {v.version: v for v in await store.artifact_versions(s, file_id)}
        latest = versions[max(versions)]
        if latest.version != meta.base_version:
            raise conflict(latest.version)
        current = office_store.content_of(latest.content)
        if current is None:
            raise AssistantError("INVALID_CONTENT", "这份文件的版本记录坏了", 422)
        if meta.base_sha256 is not None and meta.base_sha256 != current.sha256:
            raise conflict(latest.version)
        check_bytes(current.format, data)
        name = store.scrub(meta.name)[:255] if meta.name else current.name
        if not await office_store.has_blob(
            s, principal.tenant_id, file_id, office_store.digest(data)
        ):
            await check_cap(request, s, principal, row.space_id, len(data), name)
        sha = await office_store.put_blob(s, principal.tenant_id, file_id, data)
        content = current.model_copy(
            update={
                "name": name,
                "sha256": sha,
                "size": len(data),
                "lossy": meta.lossy,
                "report": meta.report,
                "saved_as": meta.saved_as,
                "from_attachment": None,
            }
        )
        note = meta.note.strip() or EDIT_NOTE

        rewrite = latest.source == "edit" and latest.edit_id == meta.edit_id and not latest.marked
        present = request.app.state.office_hub.snapshot(
            principal.tenant_id, file_id, principal.actor_id
        )
        if rewrite:
            if sha != current.sha256 or note != latest.note:
                await store.rewrite_artifact_version(
                    s, file_id, latest.version, office_store.dump(content), note, present=present
                )
                if sha != current.sha256:
                    await office_store.drop_if_unused(s, file_id, current.sha256)
        elif sha != current.sha256:
            await store.add_artifact_version(
                s,
                file_id,
                office_store.dump(content),
                source="edit",
                note=note,
                edit_id=meta.edit_id,
                actor_id=principal.actor_id,
                actor_name=principal.display_name,
                present=present,
            )
        return await file_detail(s, principal, row)


@router.get("/{file_id}/versions/{version}/file")
async def file_bytes(
    file_id: uuid.UUID,
    version: int,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> Response:
    """某一版的文件字节（打开编辑器、下载都从这里取）。"""
    async with request.app.state.db.session() as s:
        if await file_store.get_file(s, principal, file_id) is None:
            raise missing()
        text = await store.artifact_version_content(s, file_id, version)
        content = office_store.content_of(text) if text is not None else None
        if content is None:
            raise AssistantError("NOT_FOUND", f"没有第 {version} 版", 404)
        data = await office_store.read_blob(s, principal.tenant_id, file_id, content.sha256)
        if data is None:
            raise missing()
        return Response(
            data,
            media_type=office_store.MEDIA_TYPES[content.format],
            headers={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(content.name)}",
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "private, no-store",
            },
        )


@router.post("/{file_id}/rollback", response_model=ArtifactDetail)
async def rollback_file(
    file_id: uuid.UUID,
    body: ArtifactRollbackRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """回滚 = 把第 N 版的记录存成**新的一版**（来由 `rollback`，共用那一版的字节），不删任何版本。
    **防重复触发**：最新一版已经和第 N 版一样（连点两次）就原样返回、不加版本。"""
    async with request.app.state.db.session() as s:
        row = await file_store.get_file(s, principal, file_id, lock=True)
        if row is None:
            raise missing()
        versions = await store.artifact_versions(s, file_id)
        target = next((v for v in versions if v.version == body.version), None)
        if target is None:
            raise AssistantError("NOT_FOUND", f"没有第 {body.version} 版", 404)
        latest = max(versions, key=lambda v: v.version)
        if latest.content != target.content:
            await store.add_artifact_version(
                s,
                file_id,
                target.content,
                source="rollback",
                note=f"回滚到第 {body.version} 版",
                actor_id=principal.actor_id,
                actor_name=principal.display_name,
                present=request.app.state.office_hub.snapshot(
                    principal.tenant_id, file_id, principal.actor_id
                ),
            )
        return await file_detail(s, principal, row)


@router.put("/{file_id}/versions/{version}/mark", response_model=ArtifactDetail)
async def mark_file_version(
    file_id: uuid.UUID,
    version: int,
    body: ArtifactMarkRequest,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """给某一版打 / 取消标记，或另存为版本（带 `name` / `remark`）。不加版本。幂等。"""
    async with request.app.state.db.session() as s:
        row = await file_store.get_file(s, principal, file_id)
        if row is None:
            raise missing()
        if not await store.set_version_marked(
            s, file_id, version, body.marked, name=body.name, remark=body.remark
        ):
            raise AssistantError("NOT_FOUND", f"没有第 {version} 版", 404)
        return await file_detail(s, principal, row)


@router.patch("/{file_id}", response_model=ArtifactDetail)
async def patch_file(
    file_id: uuid.UUID,
    body: FilePatch,
    request: Request,
    principal: Principal = Depends(current_principal),
) -> ArtifactDetail:
    """资产库的「重命名」「置顶 / 取消置顶」：不加版本、不改 `updated_at`（不是新的一版，
    也就不推送给开着它的页签）。名字去掉首尾空白，空了 422。"""
    title = None if body.title is None else store.scrub(body.title).strip()[:200]
    if title == "":
        raise AssistantError("INVALID_REQUEST", "名字不能为空", 422)
    async with request.app.state.db.session() as s:
        if not await file_store.patch_file(s, principal, file_id, title=title, pinned=body.pinned):
            raise missing()
        await s.flush()
        row = await file_store.get_file(s, principal, file_id)
        assert row is not None
        await s.refresh(row)
        return await file_detail(s, principal, row)


@router.delete("/{file_id}", status_code=204)
async def delete_file(
    file_id: uuid.UUID, request: Request, principal: Principal = Depends(current_principal)
) -> Response:
    """删掉我的一份文件，连同它的全部版本（没有回收站）。引用它的对话还在，只是不再引用它。
    合规保留打开时只是对本人隐藏（管理员审阅照旧看得到版本记录），过了保留期由清理任务真删。
    已经删掉的再删是 404。"""
    async with request.app.state.db.session() as s:
        config = await config_store.tenant_settings(
            s, principal.tenant_id, request.app.state.settings.max_tool_rounds
        )
        if not await file_store.delete_file(s, principal, file_id, hold=config.compliance_hold):
            raise missing()
    return Response(status_code=204)
