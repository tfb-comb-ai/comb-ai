from __future__ import annotations

import json
from pathlib import Path

import pytest

from modules.codebase import lineage

CASES = json.loads(
    (Path(__file__).resolve().parents[2] / "frontend/lib/lineage.cases.json").read_text("utf-8")
)


@pytest.mark.parametrize("case", CASES["model"], ids=lambda c: c["name"])
def test_model_cases(case):
    assert lineage.model_ids(case["native"], case["lineage"]) == case["ids"]
    once = lineage.normalize_model(case["native"], case["lineage"])
    assert once == case["normalized"]

    assert lineage.normalize_model(case["native"], once) == once


@pytest.mark.parametrize("case", CASES["dataset"], ids=lambda c: c["name"])
def test_dataset_cases(case):
    assert lineage.dataset_ids(case["tables"], case["output_columns"]) == case["ids"]
    once = lineage.normalize_dataset(case["tables"], case["output_columns"])
    assert once == case["normalized"]
    again = [t | {"lineage": once[t["id"]]} for t in case["tables"]]
    assert lineage.normalize_dataset(again, case["output_columns"]) == once


def test_lineage_is_not_part_of_table_calculation():
    from contracts.dataset_collection import DatasetTableEntry
    from modules.data_platform.collection_revisions import calculation

    entry = DatasetTableEntry.model_validate(
        {
            "id": "t",
            "name": "t",
            "source": {"kind": "sql", "sql": "select 1 as a", "inputs": []},
        }
    )
    renamed = entry.model_copy(update={"lineage": {"columns": {"a": "t.b"}}})
    assert calculation(renamed) == calculation(entry)


def test_lineage_is_not_part_of_semantic_hash(monkeypatch, tmp_path):

    from types import SimpleNamespace
    from unittest.mock import Mock

    from contracts.semantic_model import SemanticModelDraft
    from modules.semantic_models import service
    from tests.test_semantic_models import dataset, draft

    model = draft()
    monkeypatch.setattr(service, "_resolve_binding", lambda _s, binding, *_: (dataset(), binding))
    monkeypatch.setattr(service, "resolve_version", lambda *_: SimpleNamespace(version_id="v1"))
    monkeypatch.setattr(service.registry, "validate_parquet", lambda *_: None)
    monkeypatch.setattr(
        service.pq, "read_schema", lambda *_: SimpleNamespace(names=["id", "amount"])
    )
    session = SimpleNamespace(
        info={},
        get=Mock(
            return_value=SimpleNamespace(
                tables={
                    "source": {
                        "columns": ["id", "amount"],
                        "schema": "snapshot",
                        "table": "orders",
                        "snapshot_id": "a" * 64,
                    }
                }
            )
        ),
    )
    settings = SimpleNamespace(data_root=tmp_path)
    original = service.bind_model(session, model, settings)
    cube = model.native["cubes"][0]["name"]
    tagged = SemanticModelDraft.model_validate(
        {**model.model_dump(mode="json"), "lineage": {cube: "renamed_from"}}
    )
    again = service.bind_model(session, tagged, settings)
    assert again.semantic_revision == original.semantic_revision
    assert again.id == original.id
    assert again.model == original.model


MODEL_WITH_LINEAGE = {
    "model.yaml": "name: 财务模型\n",
    "cubes/sales.yml": (
        "name: sales\nsql_table: sales.orders\nmeta:\n  lineage: orders\n"
        "dimensions:\n- name: order_id\n  sql: order_id\n  type: string\n  primary_key: true\n"
        "measures:\n- name: total\n  sql: amount\n  type: sum\n"
        "  meta:\n    decimals: 2\n    lineage: orders.amount\n"
    ),
    "views/revenue.yml": (
        "name: revenue\nmeta:\n  lineage: income\ncubes:\n- join_path: sales\n  includes: '*'\n"
    ),
}


def _model(files):
    from modules.codebase.codecs import Resource
    from modules.codebase.codecs import model as model_codec
    from tests.test_code_codecs import ctx

    return model_codec.decode(Resource("model", "finance", "finance"), files, ctx())


def test_round_trip_is_byte_identical_without_renames():

    from modules.codebase.codecs import Resource
    from modules.codebase.codecs import dataset as dataset_codec
    from modules.codebase.codecs import model as model_codec
    from tests.test_code_codecs import DATASET_FILES, MODEL_FILES, ctx

    model, issues = model_codec.decode(
        Resource("model", "finance", "finance"), MODEL_FILES, ctx(revision=lambda d: 7)
    )
    assert model is not None and model.lineage == {}, issues
    written = model_codec.encode(model, MODEL_FILES, ctx())

    for name, text in written.items():
        if name.startswith(("cubes/", "views/")):
            assert text == MODEL_FILES[name], name

    dataset, issues = dataset_codec.decode(
        Resource("dataset", "sales", "sales"), DATASET_FILES, ctx(upload=lambda d, t: "up-1")
    )
    assert dataset is not None and all(t.lineage is None for t in dataset.tables), issues
    again = dataset_codec.encode(dataset, DATASET_FILES, ctx())
    assert "lineage" not in "".join(t for t in again.values() if t)


def test_model_lineage_is_taken_out_of_native_and_written_back():
    from modules.codebase.codecs import model as model_codec
    from tests.test_code_codecs import ctx

    model, issues = _model(MODEL_WITH_LINEAGE)
    assert model is not None, issues
    assert model.lineage == {
        "sales": "orders",
        "sales.total": "orders.amount",
        "revenue": "income",
    }

    assert "lineage" not in str(model.native)
    cube = model.native["cubes"][0]
    assert "meta" not in cube
    assert cube["measures"][0]["meta"] == {"decimals": 2}
    written = model_codec.encode(model, MODEL_WITH_LINEAGE, ctx())
    for name in MODEL_WITH_LINEAGE:
        assert written[name] == MODEL_WITH_LINEAGE[name], name
    again, _ = _model({k: v for k, v in written.items() if v})
    assert again == model


def test_non_string_model_lineage_is_ignored_with_a_warning():
    files = {
        **MODEL_WITH_LINEAGE,
        "cubes/sales.yml": "name: sales\nsql_table: sales.orders\nmeta:\n  lineage: [1]\n",
    }
    model, issues = _model(files)
    assert model is not None
    assert "sales" not in model.lineage
    assert [i.severity for i in issues if "meta.lineage" in i.message] == ["warning"]


def test_dataset_lineage_round_trip():
    from modules.codebase.codecs import Resource
    from modules.codebase.codecs import dataset as dataset_codec
    from tests.test_code_codecs import ctx

    files = {
        "dataset.yaml": "name: 销售\n",
        "orders.sql": "select 1 as amount\n",
        "orders.yaml": "lineage:\n  columns:\n    amount: orders.amt\n",
    }
    resource = Resource("dataset", "sales", "sales")
    draft, issues = dataset_codec.decode(resource, files, ctx())
    assert draft is not None, issues
    [table] = draft.tables
    assert table.lineage is not None
    assert table.lineage.columns == {"amount": "orders.amt"}
    written = dataset_codec.encode(draft, files, ctx())
    assert written["orders.yaml"] == files["orders.yaml"]


def test_save_normalizes_model_collisions_and_drops_dangling_entries():
    from contracts.semantic_model import SemanticModelDraft
    from modules.codebase import resources

    draft = SemanticModelDraft(
        id="m",
        name="m",
        native={"cubes": [{"name": "orders", "measures": [{"name": "a"}, {"name": "b"}]}]},
        lineage={"orders.b": "orders.a", "orders.gone": "orders.x"},
    )
    tidy = resources._with_lineage(None, None, "m", draft)  # type: ignore[arg-type]
    assert tidy.lineage["orders.b"] == "orders.a"
    assert tidy.lineage["orders.a"] == "orders.a~2"
    assert "orders.gone" not in tidy.lineage


def test_save_normalizes_dataset_lineage_with_built_columns(monkeypatch):
    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.codebase import resources
    from modules.codebase.codecs import Context

    draft = DatasetCollectionDraft.model_validate(
        {
            "id": "sales",
            "name": "销售",
            "tables": [
                {
                    "id": "orders",
                    "name": "orders",
                    "source": {"kind": "sql", "sql": "select 1 as b, 2 as a", "inputs": []},
                    "lineage": {"columns": {"b": "orders.a", "gone": "orders.z"}},
                }
            ],
        }
    )

    monkeypatch.setattr(resources, "_output_columns", lambda *_: {"orders": ["b", "a"]})
    tidy = resources._with_lineage(None, Context(space_id="s"), "sales", draft)  # type: ignore[arg-type]
    [table] = tidy.tables
    assert table.lineage is not None
    assert table.lineage.columns["b"] == "orders.a"
    assert table.lineage.columns["a"] == "orders.a~2"
    assert "gone" not in table.lineage.columns


def test_dataset_deploy_fingerprint_is_the_same_as_before_lineage_existed():

    import hashlib
    import json

    from contracts.dataset_collection import DatasetCollectionDraft
    from modules.codebase import deploy

    raw = {
        "id": "sales",
        "name": "销售",
        "tables": [
            {
                "id": "orders",
                "name": "订单",
                "source": {"kind": "sql", "sql": "select 1 as id", "inputs": []},
            }
        ],
    }
    draft = DatasetCollectionDraft.model_validate(raw)
    before = draft.model_dump(mode="json")
    for table in before["tables"]:
        table.pop("lineage")

    before["domain_id"] = "valuation"
    expected = hashlib.sha256(json.dumps(before, sort_keys=True, default=str).encode()).hexdigest()

    assert expected == "f80e51527fe232def1c83f805f9dc4f0c2be96695cf732cb62f0cfab5d2e1a9f"
    assert deploy._dataset_fingerprint(draft) == expected
    renamed = draft.model_copy(
        update={
            "tables": [
                draft.tables[0].model_copy(update={"lineage": {"columns": {"id": "orders.x"}}})
            ]
        }
    )
    assert deploy._dataset_fingerprint(renamed) == expected
