from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from contracts.errors import ConflictError
from core.settings import Settings
from db.models import DataVersion, ExportJobRecord, TableAsset
from modules.data_platform.storage import VersionLayout
from modules.governance.authorization import require_resource
from modules.governance.cube_context import job_principal
from modules.governance.tokens import Principal


def require_table_export(session: Session, principal: Principal, dataset_id: str) -> None:

    require_resource(session, principal, "table", dataset_id, "export")


def build_table_data(session: Session, record: ExportJobRecord, settings: Settings) -> bytes:

    principal = job_principal(session, record)
    session.info["tenant_id"] = record.tenant_id
    request = record.request or {}
    dataset_id, version_id = str(request["dataset_id"]), str(request["version_id"])
    require_table_export(session, principal, dataset_id)
    asset = session.get(TableAsset, dataset_id)
    version = session.scalar(
        select(DataVersion).where(
            DataVersion.source_id == dataset_id, DataVersion.version_id == version_id
        )
    )
    if asset is None or version is None or version.status != "ready":
        raise ConflictError("这个数据版本不存在或已过期")

    return (
        VersionLayout(settings.data_root, dataset_id, version_id)
        .table_path(asset.table_name)
        .read_bytes()
    )


__all__ = ["build_table_data", "require_table_export"]
