import pytest
from pydantic import ValidationError

from contracts.dataset import DatasetSpec
from contracts.errors import InvalidRequestError
from contracts.semantic_model import SemanticModelDraft
from modules.cube_gateway.metadata import published_members


def test_error_keeps_legacy_fields_and_carries_interpolation_parameters():
    error = (
        InvalidRequestError(
            "原有错误", message_key="errors.invalidRequest", params={"field": "amount"}
        )
        .to_envelope("request-1")
        .model_dump(mode="json")["error"]
    )
    assert error == {
        "code": "INVALID_REQUEST",
        "message": "原有错误",
        "request_id": "request-1",
        "message_key": "errors.invalidRequest",
        "params": {"field": "amount"},
    }


def test_localizations_preserve_physical_identifiers_and_decimal_definition():
    spec = DatasetSpec.model_validate(
        {
            "id": "orders",
            "name": "订单",
            "primary_key": ["id"],
            "localizations": {"en": {"name": "Orders", "description": "Order facts"}},
            "columns": [
                {"column": "id", "type": "integer", "nullable": False},
                {
                    "column": "amount",
                    "type": "decimal",
                    "precision": 38,
                    "scale": 6,
                    "localizations": {"en": {"label": "Amount"}},
                },
            ],
        }
    )
    encoded = spec.model_dump(mode="json")
    assert encoded["localizations"]["en"]["name"] == "Orders"
    assert encoded["columns"][1]["localizations"]["en"]["label"] == "Amount"
    assert (spec.table, spec.primary_key, spec.columns[1].precision, spec.columns[1].scale) == (
        "orders",
        ["id"],
        38,
        6,
    )
    encoded["localizations"] = {"xx": {"name": "Unsupported"}}
    with pytest.raises(ValidationError):
        DatasetSpec.model_validate(encoded)
    encoded["localizations"] = {"en": {"sql": "select secret"}}
    with pytest.raises(ValidationError):
        DatasetSpec.model_validate(encoded)


def test_model_draft_accepts_version_owned_display_translations():
    draft = SemanticModelDraft.model_validate(
        {
            "id": "orders",
            "name": "订单",
            "localizations": {"en": {"name": "Orders"}},
            "view_localizations": {"overview": {"en": {"title": "Overview"}}},
            "member_localizations": {"overview.amount": {"en": {"label": "Amount"}}},
        }
    )
    assert (
        draft.model_dump(mode="json")["member_localizations"]["overview.amount"]["en"]["label"]
        == "Amount"
    )
    assert draft.timezone == "UTC"


def test_published_translations_attach_only_to_policy_filtered_members():
    metadata = {
        "cubes": [
            {
                "name": "overview",
                "measures": [
                    {"name": "overview.amount", "type": "number"},
                    {"name": "overview.secret", "type": "number", "public": False},
                ],
                "dimensions": [],
            }
        ]
    }
    translations = {
        "view_localizations": {
            "overview": {"en": {"title": "Overview"}},
            "private_view": {"en": {"title": "PRIVATE"}},
        },
        "member_localizations": {
            "overview.amount": {"en": {"label": "Amount"}},
            "overview.secret": {"en": {"label": "SECRET"}},
        },
    }
    [view] = published_members(metadata, ["overview"], translations)
    assert view.localizations["en"].title == "Overview"
    assert view.measures[0].localizations["en"].label == "Amount"
    assert view.measures[0].name == "amount"
    assert "SECRET" not in str(view) and "PRIVATE" not in str(view)


def test_translation_revision_changes_without_changing_cube_or_snapshot(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from unittest.mock import Mock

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
    translated = SemanticModelDraft.model_validate(
        {
            **model.model_dump(mode="json"),
            "localizations": {"en": {"name": "Orders"}},
            "member_localizations": {"analysis.total": {"en": {"label": "Total"}}},
        }
    )
    localized = service.bind_model(session, translated, settings)
    assert localized.id != original.id
    assert localized.semantic_revision != original.semantic_revision
    assert localized.model == original.model
    assert localized.snapshot_set_id == original.snapshot_set_id
    assert localized.definition["localizations"]["en"]["name"] == "Orders"
    assert localized.definition["name"] == "订单"


def test_http_errors_keep_keys_and_internal_errors_do_not_expose_exception_details():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from apps.api.errors import register_error_handlers

    app = FastAPI()
    register_error_handlers(app)

    @app.get("/business")
    def business():
        raise InvalidRequestError(
            "原有错误", message_key="errors.invalidRequest", params={"field": "amount"}
        )

    @app.get("/internal")
    def internal():
        raise RuntimeError("database-password-must-never-leak")

    with TestClient(app, raise_server_exceptions=False) as client:
        error = client.get("/business").json()["error"]
        assert error["message"] == "原有错误"
        assert error["message_key"] == "errors.invalidRequest"
        assert error["params"] == {"field": "amount"}
        internal_response = client.get("/internal")
        internal_error = internal_response.json()["error"]
        assert internal_error["code"] == "INTERNAL"
        assert internal_error["message_key"] == "errors.internal"
        assert internal_error["params"] is None
        assert "database-password" not in internal_response.text


@pytest.mark.integration
def test_dataset_translations_persist_with_column_definition_and_tenant_isolation():
    import uuid

    from sqlalchemy import delete

    from contracts.errors import NotFoundError
    from db.models import TableAsset
    from db.session import session_scope
    from modules.data_platform import repository

    ident = "i18n_" + uuid.uuid4().hex[:8]
    spec = DatasetSpec.model_validate(
        {
            "id": ident,
            "name": "订单",
            "localizations": {"en": {"name": "Orders"}},
            "primary_key": ["id"],
            "columns": [
                {
                    "column": "id",
                    "type": "integer",
                    "nullable": False,
                    "localizations": {"en": {"label": "Order ID"}},
                },
            ],
        }
    )
    try:
        with session_scope() as session:
            repository.save_dataset(session, spec)
        with session_scope() as session:
            stored = repository.get_dataset(session, ident)
            assert stored.localizations["en"].name == "Orders"
            assert stored.columns[0].localizations["en"].label == "Order ID"
            session.info["tenant_id"] = "another-tenant"
            with pytest.raises(NotFoundError):
                repository.get_dataset(session, ident)
    finally:
        with session_scope() as session:
            session.execute(delete(TableAsset).where(TableAsset.id == ident))


def test_sql_catalog_preserves_column_translations_without_changing_column_names():
    from modules.data_catalog.schema import ConfigLogicalSchema

    spec = DatasetSpec.model_validate(
        {
            "id": "orders",
            "name": "订单",
            "localizations": {"en": {"name": "Orders"}},
            "primary_key": ["id"],
            "columns": [
                {
                    "column": "id",
                    "type": "integer",
                    "nullable": False,
                    "localizations": {"en": {"label": "Order ID"}},
                },
            ],
        }
    )
    [schema] = ConfigLogicalSchema([spec]).datasets()
    assert schema.localizations["en"].name == "Orders"
    assert schema.columns[0].name == "id"
    assert schema.columns[0].localizations["en"].label == "Order ID"


@pytest.mark.parametrize(
    ("includes", "prefix", "published_name"),
    [
        (["amount"], False, "overview.amount"),
        ([{"name": "amount", "alias": "balance"}], False, "overview.balance"),
        (["amount"], True, "overview.Orders_amount"),
        ([{"name": "amount", "alias": "balance"}], True, "overview.Orders_balance"),
        ("*", False, "overview.amount"),
    ],
)
def test_cube_member_translation_reaches_view_aliases_and_prefixes(
    includes, prefix, published_name
):
    metadata = {
        "cubes": [
            {
                "name": "overview",
                "measures": [{"name": published_name, "type": "number"}],
                "dimensions": [],
            }
        ]
    }
    definition = {
        "native": {
            "cubes": [{"name": "Orders", "measures": [{"name": "amount"}]}],
            "views": [
                {
                    "name": "overview",
                    "cubes": [{"join_path": "Root.Orders", "includes": includes, "prefix": prefix}],
                }
            ],
        },
        "member_localizations": {"Orders.amount": {"en": {"label": "Amount"}}},
    }
    [view] = published_members(metadata, ["overview"], definition)
    assert view.measures[0].localizations["en"].label == "Amount"
    definition["member_localizations"][published_name] = {"en": {"label": "View override"}}
    [view] = published_members(metadata, ["overview"], definition)
    assert view.measures[0].localizations["en"].label == "View override"


@pytest.mark.parametrize("locale", ["ja", "ko", "fr", "de", "es", "pt-BR"])
def test_extended_locales_share_preference_translation_and_export_contract(locale):
    from contracts.common import LocalizedText
    from contracts.query import ExportRequest
    from contracts.user import UserPreferences

    assert UserPreferences(locale=locale).locale == locale
    spec = DatasetSpec.model_validate(
        {
            "id": "orders",
            "name": "订单",
            "primary_key": ["id"],
            "columns": [{"column": "id", "type": "integer", "nullable": False}],
            "localizations": {locale: {"name": "Localized orders"}},
        }
    )
    assert spec.localizations[locale] == LocalizedText(name="Localized orders")
    assert spec.table == "orders"
    request = ExportRequest.model_validate(
        {
            "query": {"model_id": "m", "view": "v", "query": {"measures": ["v.amount"]}},
            "locale": locale,
            "header_mode": "localized",
            "format": "csv",
        }
    )
    assert request.locale == locale
