from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError
from db.report_models import LibraryEntry
from modules.governance.authorization import require_resource
from modules.governance.spaces import require_space
from modules.governance.tokens import Principal


def validate_factory_folder(
    session: Session, principal: Principal, folder_id: str | None, space_id: str | None = None
) -> bool:

    if not folder_id:
        return False
    folder = session.get(LibraryEntry, folder_id)
    if folder is None:
        return False
    if not space_id or folder.space_id != space_id:
        raise InvalidRequestError("文件夹与资产须属于同一空间，目录移动不会变更所有权")
    require_space(session, principal, space_id, write=True)
    folder = session.scalar(
        select(LibraryEntry)
        .where(LibraryEntry.id == folder_id)
        .execution_options(populate_existing=True)
    )
    if folder is None or folder.kind != "folder" or folder.deleted_at is not None:
        raise InvalidRequestError("目标文件夹不可用")
    require_resource(session, principal, "folder", folder_id, "edit", write=True)
    return True
