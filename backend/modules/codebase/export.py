from __future__ import annotations

import io
import zipfile
from typing import Literal

from dulwich.object_format import SHA1
from dulwich.objects import ObjectID
from dulwich.pack import write_pack_data
from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import ForbiddenError, NotFoundError
from db.code_models import CodeRef
from modules.codebase import service, visibility
from modules.governance.audit import record
from modules.governance.tokens import Principal
from modules.repository import engine

ExportFormat = Literal["bundle", "zip"]
HEADS = "refs/heads/"


def _heads(session: Session, repo_id: str) -> dict[str, str]:
    return {
        name: sha
        for name, sha in session.execute(
            select(CodeRef.name, CodeRef.commit_sha).where(
                CodeRef.repo_id == repo_id, CodeRef.name.startswith(HEADS)
            )
        )
    }


def export(
    session: Session, principal: Principal, space_id: str, fmt: ExportFormat, branch: str
) -> tuple[bytes, str, str]:

    space, repo, _level = service._access(session, principal, space_id, "view")
    store = service._store(repo)
    heads = _heads(session, repo.id)
    buffer = io.BytesIO()
    if fmt == "zip":
        sha = heads.get(f"refs/heads/{branch}")
        if sha is None:
            raise NotFoundError("分支不存在")
        files = engine.files_at(store, sha)

        hidden = visibility.hidden(session, principal, space, files)
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for path, blob in sorted(files.items()):
                if not hidden.path(path):
                    archive.writestr(path, engine.get_blob(store, blob))
        name, media = f"{repo.space_id}-{branch.replace('/', '_')}.zip", "application/zip"
    else:
        if visibility.closed_kinds(session, principal, space):
            raise ForbiddenError("仓库里有你没有权限查看的内容，不能整仓导出；可以导出 zip")

        buffer.write(b"# v2 git bundle\n")
        for ref, sha in sorted(heads.items()):
            buffer.write(f"{sha} {ref}\n".encode())
        buffer.write(b"\n")
        count, records = store.generate_pack_data(
            have=[], want=[ObjectID(sha.encode()) for sha in set(heads.values())]
        )
        write_pack_data(buffer.write, records, SHA1, num_records=count)
        name, media = f"{repo.space_id}.bundle", "application/x-git-bundle"
    record(
        session,
        actor=principal,
        action="code.export",
        resource=repo.id,
        detail={"format": fmt, "branch": branch if fmt == "zip" else None, "bytes": buffer.tell()},
    )
    return buffer.getvalue(), name, media
