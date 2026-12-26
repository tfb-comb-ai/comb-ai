from pathlib import Path

import pytest

from contracts.errors import AppError
from core.settings import Settings


def test_runtime_factory_builds_cube_query_service() -> None:
    from modules.cube_gateway.factory import create_query_service

    service = create_query_service(
        settings=Settings(DEV_SKIP_AUTH=True, CUBEJS_API_SECRET="x" * 32)
    )
    assert type(service).__name__ == "CubeQueryService"


def test_missing_cube_secret_fails_instead_of_starting_unconfigured() -> None:
    from modules.cube_gateway.factory import create_query_service

    with pytest.raises(AppError):
        create_query_service(settings=Settings(DEV_SKIP_AUTH=True, CUBEJS_API_SECRET=""))


def test_internal_model_endpoint_never_uses_dev_skip_auth(monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi.testclient import TestClient

    from apps.api.main import create_app
    from core.settings import get_settings

    monkeypatch.setenv("DEV_SKIP_AUTH", "true")
    monkeypatch.setenv("CUBEJS_API_SECRET", "x" * 32)
    get_settings.cache_clear()
    try:
        response = TestClient(create_app()).get("/api/v1/internal/cube/model/" + "a" * 64)
        assert response.status_code == 401
        assert (
            TestClient(create_app()).get("/api/v1/internal/cube/refresh-contexts").status_code
            == 401
        )
    finally:
        get_settings.cache_clear()


def test_export_writer_preserves_decimal_and_cleans_partial(tmp_path: Path) -> None:
    from decimal import Decimal

    import pyarrow.parquet as pq

    from contracts.query import Column, QueryResult
    from modules.cube_gateway.export_writer import write_pages

    page = QueryResult(
        columns=[Column(name="amount", type="decimal", role="metric")],
        rows=[[Decimal("9007199254740993.123456")]],
        version="v1",
        execution_time_ms=0,
    )
    filename, count = write_pages(
        iter([page]), export_root=tmp_path, job_id="exp_test", fmt="parquet"
    )
    assert count == 1
    assert pq.read_table(tmp_path / filename).to_pylist() == [
        {"amount": Decimal("9007199254740993.123456")}
    ]
    assert not list(tmp_path.glob("*.partial"))


def test_csv_localized_headers_preserve_exact_values_and_default_raw_headers(tmp_path):
    import csv

    from contracts.query import QueryResult
    from modules.cube_gateway.export_writer import write_pages

    page = QueryResult(
        columns=[{"name": "report.amount", "label": "金额", "type": "string", "role": "metric"}],
        rows=[["9007199254740993.123456"]],
        version="snapshot",
        semantic_revision="release",
        execution_time_ms=0,
    )
    filename, _ = write_pages(
        iter([page]),
        export_root=tmp_path,
        job_id="localized",
        fmt="csv",
        headers={"report.amount": "Amount"},
    )

    assert (tmp_path / filename).read_bytes().startswith(b"\xef\xbb\xbfAmount")
    with (tmp_path / filename).open(encoding="utf-8-sig", newline="") as stream:
        assert list(csv.reader(stream)) == [["Amount"], ["9007199254740993.123456"]]
    filename, _ = write_pages(iter([page]), export_root=tmp_path, job_id="raw", fmt="csv")
    with (tmp_path / filename).open(encoding="utf-8-sig", newline="") as stream:
        assert list(csv.reader(stream))[0] == ["report.amount"]


def test_export_header_labels_use_authorized_pinned_metadata_and_short_raw_keys(monkeypatch):
    from contracts.errors import InvalidQueryError
    from contracts.query import NativeQueryRequest
    from contracts.semantic_model import SemanticModelMetadata
    from modules.cube_gateway.service import CubeQueryService

    service = CubeQueryService(settings=Settings(CUBEJS_API_SECRET="x" * 32))
    metadata = SemanticModelMetadata.model_validate(
        {
            "id": "valuation",
            "name": "估值",
            "semantic_revision": "rev",
            "views": ["report"],
            "release_id": "published-release",
            "artifact_id": "artifact",
            "snapshot_set_id": "a" * 64,
            "members": [
                {
                    "name": "report",
                    "measures": [
                        {
                            "name": "amount",
                            "label": "金额",
                            "type": "number",
                            "localizations": {"en": {"label": "Amount"}},
                        }
                    ],
                    "dimensions": [],
                }
            ],
        }
    )
    calls = []

    def native_metadata(session, model_id, **kwargs):
        calls.append(kwargs)
        return metadata

    monkeypatch.setattr(service, "native_metadata", native_metadata)
    request = NativeQueryRequest(
        model_id="valuation",
        view="report",
        release_id="published-release",
        snapshot_set_id="a" * 64,
        query={"measures": ["report.amount"]},
    )
    assert service.freeze_export_headers(None, request, "en") == {"amount": "Amount"}
    assert calls[0]["release_id"] == "published-release"
    assert service.freeze_export_headers(None, request, "zh-CN") == {"amount": "金额"}
    forbidden = request.model_copy(
        update={"query": request.query.model_copy(update={"measures": ["report.secret"]})}
    )
    with pytest.raises(InvalidQueryError):
        service.freeze_export_headers(None, forbidden, "en")
