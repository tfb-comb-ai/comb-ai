from __future__ import annotations

import hashlib
import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from shuzi_assistant import store
from shuzi_assistant.contracts import OfficeContent
from shuzi_assistant.models import OfficeBlobRow

MEDIA_TYPES = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "md": "text/markdown; charset=utf-8",
}


def content_of(text: str) -> OfficeContent | None:

    try:
        return OfficeContent.model_validate_json(text)
    except ValueError:
        return None


def dump(content: OfficeContent) -> str:
    return content.model_dump_json()


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


async def has_blob(s: AsyncSession, tenant_id: str, artifact_id: uuid.UUID, sha256: str) -> bool:
    found = await s.scalar(
        select(OfficeBlobRow.sha256).where(
            OfficeBlobRow.artifact_id == artifact_id,
            OfficeBlobRow.sha256 == sha256,
            OfficeBlobRow.tenant_id == tenant_id,
        )
    )
    return found is not None


async def put_blob(s: AsyncSession, tenant_id: str, artifact_id: uuid.UUID, data: bytes) -> str:

    sha = digest(data)
    if not await has_blob(s, tenant_id, artifact_id, sha):
        s.add(
            OfficeBlobRow(
                artifact_id=artifact_id,
                sha256=sha,
                tenant_id=tenant_id,
                size=len(data),
                data=data,
            )
        )
        await s.flush()
    return sha


async def read_blob(
    s: AsyncSession, tenant_id: str, artifact_id: uuid.UUID, sha256: str
) -> bytes | None:
    data: bytes | None = await s.scalar(
        select(OfficeBlobRow.data).where(
            OfficeBlobRow.artifact_id == artifact_id,
            OfficeBlobRow.sha256 == sha256,
            OfficeBlobRow.tenant_id == tenant_id,
        )
    )
    return data


async def drop_if_unused(s: AsyncSession, artifact_id: uuid.UUID, sha256: str) -> None:

    for version in await store.artifact_versions(s, artifact_id):
        content = content_of(version.content)
        if content is not None and content.sha256 == sha256:
            return
    await s.execute(
        delete(OfficeBlobRow).where(
            OfficeBlobRow.artifact_id == artifact_id, OfficeBlobRow.sha256 == sha256
        )
    )
