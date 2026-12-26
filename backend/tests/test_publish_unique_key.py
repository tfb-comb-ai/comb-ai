from contracts.dataset import DatasetSpec
from modules.codebase.codecs import Context, Resource
from modules.codebase.codecs import dataset as dataset_codec

SQL = "select 1 as id"
KEYED = "grain: [id]\ncolumns:\n  id: {type: integer, nullable: false}\n"


def _decode(**tables: str):

    files = {"dataset.yaml": ""}
    for code, meta in tables.items():
        files |= {f"{code}.sql": SQL, f"{code}.yaml": meta}
    return dataset_codec.decode(Resource("dataset", "ds", "ds"), files, Context(space_id="s"))


def test_不选结果唯一键也能编译():
    draft, issues = _decode(dim="storage: materialized\n", c="storage: query_ref\n")
    assert issues == [] and draft is not None
    assert sorted((t.id, t.grain) for t in draft.tables) == [("c", []), ("dim", [])]


def test_选了就照常解码():
    draft, issues = _decode(a=f"storage: materialized\n{KEYED}")
    assert issues == [] and draft is not None
    assert [t.grain for t in draft.tables] == [["id"]]


def _asset(**over) -> DatasetSpec:
    return DatasetSpec(
        id="ta_x",
        name="x",
        columns=[{"column": "id", "type": "integer", "nullable": True}],
        **over,
    )


def test_内部表和共享表都可以没有主键():

    assert _asset().primary_key == []
    assert _asset(origin="dataset_internal").primary_key == []


def test_没有主键的内部表也能转为共享表资产(monkeypatch):

    from types import SimpleNamespace
    from unittest.mock import MagicMock

    from modules.data_platform import repository

    record = SimpleNamespace(primary_key=[], origin="dataset_internal", owner_dataset_id="ds")
    monkeypatch.setattr(repository, "_require_dataset", lambda *_a: record)
    assert repository.share_dataset(MagicMock(), "ta_x") is record
    assert record.origin == "shared" and record.owner_dataset_id is None
