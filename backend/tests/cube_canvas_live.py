from decimal import Decimal

import pyarrow.parquet as pq
from sqlalchemy import delete, text, update
from sqlalchemy.orm import Session

from contracts.query import NativeQueryRequest
from contracts.semantic_model import SemanticModelDraft, SemanticModelSave
from db.models import (
    CubeModelArtifact,
    CubeSnapshotPublication,
    CubeSnapshotSet,
    SemanticModel,
    SemanticModelRelease,
    TableAsset,
)
from modules.cube_gateway import registry
from modules.data_platform import repository, versioning
from modules.data_platform.analytical_snapshot import namespace
from modules.data_platform.cube_snapshot import drop_snapshot, publish_query_snapshot
from modules.data_platform.storage import VersionLayout
from modules.governance.cube_context import bind as bind_cube_context
from modules.governance.tokens import Principal
from modules.semantic_models import service as models


def exercise_canvas(engine, service, api, settings, spec, region, country, reader, versions):
    model_id = spec.id + "_model"
    sources = []
    try:
        bindings = {"Orders": {"dataset_id": spec.id, "version": versions[0]}}
        cube_specs = {"Orders": spec}
        for name, original in [("Regions", region), ("Countries", country)]:
            dataset = original.model_copy(
                update={"id": spec.id + "_" + name.lower(), "relations": [], "hierarchy": None}
            )
            sources.append(dataset.id)
            cube_specs[name] = dataset
            layout = VersionLayout(settings.data_root, dataset.id, versions[0])
            layout.ensure_directory()
            origin = VersionLayout(settings.data_root, spec.id, versions[0]).table_path(
                dataset.table
            )
            pq.write_table(pq.read_table(origin), layout.table_path(dataset.table))
            with Session(engine) as session:
                repository.save_dataset(session, dataset)
                versioning.begin_version(session, source_id=dataset.id, layout=layout)
                versioning.publish_version(
                    session,
                    source_id=dataset.id,
                    version_id=versions[0],
                    row_counts={dataset.table: 2},
                )
                session.commit()
            tables = publish_query_snapshot(
                engine,
                dataset.id,
                versions[0],
                layout.directory,
                reader_role=reader,
            )
            with Session(engine) as session:
                session.add(
                    CubeSnapshotPublication(
                        source_id=dataset.id, version_id=versions[0], tables=tables
                    )
                )
                session.commit()
            bindings[name] = {"dataset_id": dataset.id, "version": versions[0]}
        native = {
            "cubes": [],
            "views": [
                {
                    "name": "report",
                    "cubes": [
                        {"join_path": "Orders", "includes": ["total", "average"]},
                        {"join_path": "Orders.Regions.Countries", "includes": ["country_name"]},
                    ],
                }
            ],
        }
        for name, dataset in cube_specs.items():
            native["cubes"].append(
                {
                    "name": name,
                    "dimensions": [
                        {
                            "name": col.column,
                            "sql": f'"{col.column}"',
                            "type": "number" if col.type == "decimal" else "string",
                            **({"primary_key": True} if col.column in dataset.primary_key else {}),
                        }
                        for col in dataset.columns
                    ],
                }
            )
        native["cubes"][0]["measures"] = [
            {"name": "total", "type": "sum", "sql": '"amount"'},
            {"name": "average", "type": "avg", "sql": '"amount"'},
        ]
        native["cubes"][0]["joins"] = [
            {
                "name": "Regions",
                "relationship": "many_to_one",
                "sql": '{CUBE}."region" = {Regions}."region_id"',
            }
        ]
        native["cubes"][1]["joins"] = [
            {
                "name": "Countries",
                "relationship": "many_to_one",
                "sql": '{CUBE}."country" = {Countries}."country_id"',
            }
        ]

        draft = SemanticModelDraft(
            id=model_id,
            name="多快照模型",
            native=native,
            bindings=bindings,
            row_policy={"unrestricted": True},
        )
        with Session(engine) as session:
            models.save_model(session, SemanticModelSave(draft=draft))
            session.commit()
        with Session(engine) as session:
            publication = models.publish_model(session, model_id, 1, settings)
            session.commit()
            snapshot_set = session.get(CubeSnapshotSet, publication.snapshot_set_id)
            release = session.get(SemanticModelRelease, (model_id, publication.artifact_id))
            assert snapshot_set is not None
            assert snapshot_set.bindings == {
                name: binding.model_dump(mode="json")
                for name, binding in publication.snapshots.items()
            }
            assert release is not None
            assert publication.release_id == release.id
            assert release.model_key == publication.model_key
            assert release.snapshot_set_id == publication.snapshot_set_id
            model = session.get(SemanticModel, model_id)
            assert model is not None
            assert model.published_release_id == publication.release_id
        assert len(publication.snapshots) == 3
        refresh = api.get(
            "/api/v1/internal/cube/refresh-contexts",
            headers={"X-Cube-Model-Secret": settings.cube_api_secret},
        )
        assert refresh.status_code == 200, refresh.text
        assert any(
            item["securityContext"]["model"] == publication.model_key
            and item["securityContext"]["snapshots"]
            == {name: binding.snapshot_id for name, binding in publication.snapshots.items()}
            for item in refresh.json()
        )
        body = {
            "model_id": model_id,
            "release_id": publication.release_id,
            "snapshot_set_id": publication.snapshot_set_id,
            "view": "report",
            "query": {
                "measures": ["report.total"],
                "dimensions": ["report.country_name"],
                "limit": 1,
            },
        }
        metadata_response = api.get(
            "/api/v1/schema",
            params={
                "model_id": model_id,
                "release_id": publication.release_id,
                "snapshot_set_id": publication.snapshot_set_id,
                "view": "report",
            },
        )
        assert metadata_response.status_code == 200, metadata_response.text
        metadata = metadata_response.json()
        assert metadata["release_id"] == publication.release_id
        assert metadata["snapshot_set_id"] == publication.snapshot_set_id
        assert metadata["views"] == ["report"]
        assert "total" in [item["name"] for item in metadata["members"][0]["measures"]]
        response = api.post("/api/v1/query", json=body)
        assert response.status_code == 200, response.text
        first = response.json()
        rows = first["data"][:]
        cursor = first["next_cursor"]
        while cursor:
            response = api.post("/api/v1/query", json={**body, "cursor": cursor})
            assert response.status_code == 200, response.text
            result = response.json()
            assert result["release_id"] == publication.release_id
            assert result["snapshot_set_id"] == publication.snapshot_set_id
            rows.extend(result["data"])
            cursor = result["next_cursor"]
        assert {
            "report.country_name": "America",
            "report.total": "9007199254740993.123456",
        } in rows
        assert {"report.country_name": "Britain", "report.total": "40.000000"} in rows
        refreshed = draft.model_copy(deep=True)
        refreshed.bindings["Orders"].version = versions[1]
        with Session(engine) as session:
            refreshed_artifact = models.bind_model(session, refreshed, settings)
        assert refreshed_artifact.semantic_revision == publication.semantic_revision
        assert refreshed_artifact.compilation_key == publication.model_key
        assert refreshed_artifact.id != publication.artifact_id
        assert refreshed_artifact.snapshot_set_id != publication.snapshot_set_id
        with Session(engine) as session:
            registry.persist(session, refreshed_artifact)
            current_model = session.get(SemanticModel, model_id)
            assert current_model is not None
            current_model.current_snapshot_set_id = refreshed_artifact.snapshot_set_id
            session.commit()

        broken = draft.model_copy(deep=True)
        broken.native["cubes"][0]["measures"][0]["type"] = "not_a_cube_measure"
        with Session(engine) as session:
            models.save_model(session, SemanticModelSave(draft=broken, expected_revision=1))
            session.commit()
        import pytest

        from contracts.errors import AppError, ConflictError

        with Session(engine) as session:
            with pytest.raises(ConflictError):
                models.save_model(session, SemanticModelSave(draft=draft, expected_revision=1))
            with pytest.raises(AppError):
                models.publish_model(session, model_id, 2, settings)
            session.rollback()
        with Session(engine) as session:
            old, _ = models.resolve_publication(session, model_id)
            assert old.id == publication.artifact_id
            bind_cube_context(
                session,
                Principal(actor_type="user", actor_id="dev", role="admin"),
            )
            exact = service.run_native(
                session,
                NativeQueryRequest(
                    model_id=model_id,
                    view="report",
                    query={"measures": ["report.total"]},
                ),
            )
            assert Decimal(exact.data[0]["report.total"]) == Decimal("140.000000")

        layout_only = draft.model_copy(deep=True)
        from contracts.semantic_model import CubeLayout

        layout_only.layout["Orders"] = CubeLayout(x=123, y=234, role="用户定义的角色")
        with Session(engine) as session:
            assert (
                models.bind_model(session, layout_only, settings).semantic_revision
                == publication.semantic_revision
            )
        print(
            "Canvas: multi-source snowflake, exact sums, pinned pages and failed publish verified"
        )
    finally:
        with Session(engine) as session:
            session.execute(
                update(SemanticModel)
                .where(SemanticModel.id == model_id)
                .values(published_release_id=None)
            )
            session.execute(
                delete(SemanticModelRelease).where(SemanticModelRelease.model_id == model_id)
            )
            session.execute(delete(SemanticModel).where(SemanticModel.id == model_id))
            session.execute(
                delete(CubeModelArtifact).where(
                    CubeModelArtifact.definition["semantic_model"].astext == model_id
                )
            )
            session.execute(
                delete(CubeSnapshotPublication).where(
                    CubeSnapshotPublication.source_id.in_(sources)
                )
            )
            session.execute(delete(TableAsset).where(TableAsset.id.in_(sources)))
            session.commit()
        for source in sources:
            drop_snapshot(engine, source, versions[0])
            with engine.begin() as connection:
                connection.execute(text(f'DROP SCHEMA IF EXISTS "{namespace(source)}" CASCADE'))
