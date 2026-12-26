from __future__ import annotations

import copy
from types import SimpleNamespace
from unittest.mock import Mock

from contracts.semantic_model import SemanticModelDraft
from modules.cube_gateway.metadata import published_members, without_synonyms
from modules.semantic_models import service
from tests.test_semantic_models import dataset, draft


def _bind(monkeypatch, tmp_path, model: SemanticModelDraft):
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
    return service.bind_model(session, model, SimpleNamespace(data_root=tmp_path))


def _with_synonyms(model: SemanticModelDraft, *words: str) -> SemanticModelDraft:
    native = copy.deepcopy(model.native)
    native["cubes"][0]["measures"][0]["meta"] = {"synonyms": list(words)}

    native["cubes"][0]["measures"][1]["meta"]["synonyms"] = ["平均"]
    native["views"][0]["meta"] = {"synonyms": ["订单视图"]}
    return model.model_copy(update={"native": native})


def test_synonyms_do_not_change_revision_or_compile_key_but_do_change_the_artifact(
    monkeypatch, tmp_path
):
    model = draft()
    original = _bind(monkeypatch, tmp_path, model)
    tagged = _bind(monkeypatch, tmp_path, _with_synonyms(model, "营收", "revenue"))

    assert tagged.model == original.model
    assert "synonyms" not in str(tagged.model)
    assert tagged.semantic_revision == original.semantic_revision
    assert tagged.compilation_key == original.compilation_key

    assert tagged.id != original.id
    assert tagged.definition["native"]["cubes"][0]["measures"][0]["meta"] == {
        "synonyms": ["营收", "revenue"]
    }
    renamed = _bind(monkeypatch, tmp_path, _with_synonyms(model, "营收", "销售额"))
    assert renamed.id not in (tagged.id, original.id)
    assert renamed.compilation_key == original.compilation_key


def test_models_without_synonyms_keep_every_hash(monkeypatch, tmp_path):

    model = draft()
    assert without_synonyms(model.native) is model.native
    first = _bind(monkeypatch, tmp_path, model)
    assert first.definition["native"] == model.native

    again = _bind(monkeypatch, tmp_path, draft())
    assert (again.id, again.semantic_revision, again.compilation_key) == (
        first.id,
        first.semantic_revision,
        first.compilation_key,
    )


def test_synonyms_reach_published_members_through_the_artifact_definition(monkeypatch, tmp_path):
    model = _with_synonyms(draft(), "营收")
    artifact = _bind(monkeypatch, tmp_path, model)
    view = model.native["views"][0]["name"]
    metadata = {
        "cubes": [
            {
                "name": view,
                "measures": [
                    {"name": f"{view}.total", "type": "number"},
                    {"name": f"{view}.average", "type": "number"},
                ],
                "dimensions": [],
            }
        ]
    }
    [published] = published_members(metadata, [view], artifact.definition)
    assert published.synonyms == ["订单视图"]

    assert {m.name: m.synonyms for m in published.measures} == {"total": ["营收"], "average": None}


def test_synonyms_round_trip_through_the_repository_codec():

    from modules.codebase.codecs import Resource
    from modules.codebase.codecs import model as model_codec
    from tests.test_code_codecs import ctx

    files = {
        "model.yaml": "name: 财务模型\n",
        "cubes/sales.yml": (
            "name: sales\nsql_table: sales.orders\n"
            "dimensions:\n- name: order_id\n  sql: order_id\n  type: string\n  primary_key: true\n"
            "measures:\n- name: total\n  sql: amount\n  type: sum\n"
            "  meta:\n    decimals: 2\n    synonyms:\n    - 营收\n    - revenue\n"
        ),
        "views/revenue.yml": (
            "name: revenue\nmeta:\n  synonyms:\n  - 收入\ncubes:\n- join_path: sales\n"
            "  includes: '*'\n"
        ),
    }
    resource = Resource("model", "finance", "finance")
    model, issues = model_codec.decode(resource, files, ctx())
    assert model is not None, issues
    assert model.native["cubes"][0]["measures"][0]["meta"] == {
        "decimals": 2,
        "synonyms": ["营收", "revenue"],
    }
    assert model.native["views"][0]["meta"] == {"synonyms": ["收入"]}
    written = model_codec.encode(model, files, ctx())
    for name in ("cubes/sales.yml", "views/revenue.yml"):
        assert written[name] == files[name], name
