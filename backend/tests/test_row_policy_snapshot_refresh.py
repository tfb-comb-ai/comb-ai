from decimal import Decimal
from types import SimpleNamespace

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from contracts.semantic_model import SemanticModelDraft
from core.settings import Settings
from modules.data_platform.storage import VersionLayout
from modules.semantic_models import service
from tests.test_semantic_models import dataset, draft


@pytest.mark.parametrize(
    "unpublished_choice",
    [
        {"unrestricted": True},
        {"policy_id": "rp_unpublished", "member": "Orders.amount"},
    ],
)
def test_刷新受限模型推进新快照但保留发布权限而非草稿(tmp_path, monkeypatch, unpublished_choice):

    monkeypatch.setattr("modules.semantic_models.service._binding_spaces", lambda *_a: set())
    monkeypatch.setattr("modules.semantic_models.service._hold_publication", lambda *_a: None)
    monkeypatch.setattr("modules.semantic_models.service._structure_change", lambda *_a: None)
    spec = dataset()
    published_choice = {"policy_id": "rp_published", "member": "Orders.id"}
    model = SemanticModelDraft.model_validate(
        {**draft().model_dump(), "row_policy": published_choice}
    )
    settings = Settings(_env_file=None, data_root=tmp_path, jwt_signing_keys="k" * 40)
    state = {"version": "v1", "snapshot": "a" * 64}
    for version, amount in (("v1", "10.000000"), ("v2", "20.000000")):
        layout = VersionLayout(tmp_path, spec.id, version)
        layout.ensure_directory()
        pq.write_table(
            pa.table({"id": [1], "amount": pa.array([Decimal(amount)], pa.decimal128(38, 6))}),
            layout.table_path(spec.table),
        )

    row = SimpleNamespace(
        id=model.id,
        tenant_id="default",
        draft={"name": "未发布草稿", "row_policy": unpublished_choice},
        published_release_id="release",
        space_id=None,
        current_snapshot_set_id=None,
    )
    session = SimpleNamespace(
        info={"tenant_id": "default"},
        get=lambda *_: SimpleNamespace(
            tables={
                spec.table: {
                    "schema": "analytics_source",
                    "table": "fact",
                    "columns": ["id", "amount"],
                    "snapshot_id": state["snapshot"],
                }
            }
        ),
        scalar=lambda *_: SimpleNamespace(artifact_id="published"),
        scalars=lambda *_: [row],
    )
    monkeypatch.setattr(service, "_resolve_binding", lambda _, binding, *__: (spec, binding))
    monkeypatch.setattr(
        service, "resolve_version", lambda *_: SimpleNamespace(version_id=state["version"])
    )
    published = service.bind_model(session, model, settings)
    row.current_snapshot_set_id = published.snapshot_set_id
    monkeypatch.setattr(service.registry, "fetch", lambda *_: published)
    persisted = {}
    monkeypatch.setattr(
        service.registry, "persist", lambda _, artifact: persisted.update({artifact.id: artifact})
    )
    state.update(version="v2", snapshot="b" * 64)

    assert service.refresh_current_snapshots(session, settings) == 1
    assert row.current_snapshot_set_id != published.snapshot_set_id
    refreshed = next(iter(persisted.values()))
    assert refreshed.snapshot_set_id == row.current_snapshot_set_id
    assert refreshed.compilation_key == published.compilation_key
    assert refreshed.definition["snapshots"]["Orders"]["version"] == "v2"
    assert refreshed.definition["row_policy"] == published_choice
    assert row.draft["row_policy"] == unpublished_choice
