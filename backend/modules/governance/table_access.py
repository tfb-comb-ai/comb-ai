from __future__ import annotations

from pathlib import Path

from sqlalchemy.orm import Session

from contracts.errors import AppError, ErrorCode, not_found
from core.settings import get_settings
from db.models import TableAsset
from modules.data_platform import versioning
from modules.data_platform.storage import VersionLayout
from modules.data_platform.table_files import TableColumn, TableFile
from modules.governance import table_usage
from modules.governance.authorization import require_resource
from modules.governance.spaces import reachable_ids
from modules.governance.tokens import Principal


def require_table(session: Session, principal: Principal, table_id: str) -> TableAsset:

    asset = session.get(TableAsset, table_id)
    if (
        asset is None
        or asset.tenant_id != principal.tenant_id
        or asset.deleted_at is not None
        or (asset.space_id is not None and asset.space_id not in reachable_ids(session, principal))
    ):
        raise not_found(ErrorCode.DATASET_NOT_FOUND, f"数据表不存在或无权使用：{table_id}")
    require_resource(session, principal, "table", asset.id, "use")
    return asset


def can_use(session: Session, principal: Principal, table_id: str) -> bool:
    try:
        require_table(session, principal, table_id)
    except AppError:
        return False
    return True


def table_file(session: Session, principal: Principal, table_id: str) -> TableFile:

    asset = require_table(session, principal, table_id)
    version = versioning.current_version(session, asset.id)
    table_usage.touch(session, asset)
    root = Path(get_settings().data_root)
    path = VersionLayout(root, version.source_id, version.version_id).table_path(
        asset.table_name or asset.id
    )
    columns = tuple(
        TableColumn(
            name=str(item.get("column")),
            label=str(item.get("label") or ""),
            type=str(item.get("type") or ""),
        )
        for item in asset.columns or []
        if isinstance(item, dict) and item.get("column")
    )
    return TableFile(
        table_id=asset.id,
        name=asset.name,
        version_id=version.version_id,
        data_root=root,
        path=path,
        columns=columns,
    )


__all__ = ["can_use", "require_table", "table_file"]
