from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from contracts.dataset import DatasetSpec


class AssetFolder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=200)
    description: str = ""
    parent_id: str | None = Field(default=None, max_length=64)


class DatasetAsset(BaseModel):
    dataset: DatasetSpec
    tenant_id: str
    created_by: str
    updated_by: str
    created_at: datetime
    updated_at: datetime
    data_updated_at: datetime | None
    revision: int


class DatasetAssetPage(BaseModel):
    items: list[DatasetAsset]
    total: int
    offset: int
    limit: int


class FactoryReference(BaseModel):
    kind: Literal["collection", "model", "report", "workflow"]
    id: str
    name: str
    stage: Literal["draft", "published"]
    detail: str


class FactoryMetadata(BaseModel):
    """当前可见定义的直接关联；不推断 SQL 文本、动态变量或历史间接依赖。"""

    kind: Literal["table", "collection", "model"]
    id: str
    created_by: str | None = None
    updated_by: str | None = None
    created_by_name: str | None = None
    updated_by_name: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    data_updated_at: datetime | None = None
    references: list[FactoryReference] = Field(default_factory=list)


class DatasetCollectionReference(BaseModel):
    """表资产在可见数据集定义中的直接引用，不代表完整下游影响或删除许可。"""

    collection_id: str
    collection_name: str
    table_id: str
    table_name: str
    reference_kind: Literal["table_asset", "sql_input"]
    stage: Literal["draft", "published", "historical"]
    revision: int


class AssetSourceRecord(BaseModel):
    kind: Literal["collection", "upload", "push"]
    name: str
    detail: str
    resource_id: str | None = None


class AssetUpdateEntry(BaseModel):
    kind: Literal["collection", "workflow"]
    resource_id: str
    name: str
    detail: str


class AssetStoredVersion(BaseModel):
    version_id: str
    created_at: datetime
    is_current: bool
    row_count: int | None
    query_copy_at: datetime | None = None


class AssetStorageOverview(BaseModel):
    """表资产存储概览，只读。原来的「复制到数据库」（存储目标 / 物化任务）2026-11-30 已删除。"""

    sources: list[AssetSourceRecord]
    updates: list[AssetUpdateEntry]
    versions: list[AssetStoredVersion]
