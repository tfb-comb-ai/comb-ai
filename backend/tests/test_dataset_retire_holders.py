from __future__ import annotations

import uuid

import pytest

from contracts.errors import ConflictError
from tests.test_collection_snapshots import (  # noqa: F401
    _asset_with_versions,
    _cleanup,
    _drop_asset,
    factory,
)


def test_下线被挡时说出是谁引用着(factory, tmp_path) -> None:  # noqa: F811
    from modules.data_platform import repository, version_references

    cid = "ds_rh_" + uuid.uuid4().hex[:8]
    with factory.begin() as s:
        a = _asset_with_versions(s, tmp_path, cid, "a", ["v1", "v2"], current="v2")
        version_references.acquire(s, [(a, "v1")], kind="collection_job", owner_id="job_" + cid)
        version_references.acquire(s, [(a, "v2")], kind="query", owner_id="q_" + cid)
    try:
        with factory.begin() as s, pytest.raises(ConflictError) as raised:
            repository.delete_internal_assets(s, cid, ignore=("query",))
        assert f"数据集任务 job_{cid}" in str(raised.value)
        assert "查询" not in str(raised.value), "这次不算的引用不列"
    finally:
        _drop_asset(factory, a)
        _cleanup(factory, cid)
