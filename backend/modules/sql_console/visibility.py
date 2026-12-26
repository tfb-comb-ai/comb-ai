from __future__ import annotations

from pathlib import Path

from sqlalchemy.orm import Session

from contracts.errors import ForbiddenError, InvalidRequestError
from modules.data_catalog.schema import ConfigLogicalSchema
from modules.data_platform import versioning
from modules.data_platform.storage import VersionLayout
from modules.sql_console.service import VisibleDataset


def visible_datasets(
    session: Session,
    *,
    schema: ConfigLogicalSchema,
    data_root: Path,
    allowed: bool,
    version_spec: str | None = None,
) -> list[VisibleDataset]:

    if not allowed:
        return []

    resolved: list[VisibleDataset] = []
    for dataset in schema.datasets():
        try:
            version = versioning.resolve_version(session, dataset.source_id, version_spec)
        except InvalidRequestError:
            raise
        except Exception:
            continue
        layout = VersionLayout(data_root, version.source_id, version.version_id)
        resolved.append(
            VisibleDataset(
                schema=dataset,
                version=version,
                parquet=layout.table_path(dataset.table),
            )
        )
    return resolved


def require_console_access(allowed: bool) -> None:

    if not allowed:
        raise ForbiddenError(
            "SQL 控制台要在某个空间里有「预览数据集」权限（数据分析师、数仓开发角色都有），"
            "请空间管理员给你分配角色"
        )


__all__ = ["require_console_access", "visible_datasets"]
