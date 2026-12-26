from __future__ import annotations

from types import SimpleNamespace

import pytest

from db.models import DatasetCollection, TableAsset
from modules.codebase import deploy
from modules.data_platform import collection_snapshots
from modules.data_platform.materialize import internal_asset_id


def test_没有可用数据的报错写出数据集和表的名字_和怎么修(monkeypatch) -> None:
    collection, table = "collection_05e3864925414c56a97701dade1774b6", "t_825b14d7"
    names = {
        (DatasetCollection, collection): SimpleNamespace(draft={"name": "维度构建"}),
        (TableAsset, internal_asset_id(collection, table)): SimpleNamespace(name="building_ops_ds"),
    }
    session = SimpleNamespace(get=lambda model, key: names.get((model, key)))
    row = SimpleNamespace(state={"datasets": {collection: {"job": None, "revision": 3}}})
    monkeypatch.setattr(collection_snapshots, "resolve_table", lambda *_a, **_k: None)
    with pytest.raises(deploy.DeploymentFailedError) as raised:
        deploy._pinned_version(session, row, collection, table)  # type: ignore[arg-type]
    message = raised.value.message
    assert "维度构建" in message and "building_ops_ds" in message
    assert "构建" in message and "第 3 版定义" in message
