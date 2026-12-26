import pytest
from pydantic import ValidationError

from contracts.ai_agent import AiModelOut, AiModelSave


def test_large_output_limits_are_valid() -> None:
    model = AiModelSave(model="deepseek-flash", context_window=1_048_576, max_output_tokens=393_216)
    assert model.max_output_tokens == 393_216


@pytest.mark.parametrize("value", [True, 1.5, 0, -1, 2_147_483_648])
def test_token_limits_are_positive_database_integers(value) -> None:
    with pytest.raises(ValidationError):
        AiModelSave(model="x", max_output_tokens=value)


def test_output_cannot_exceed_context_in_manual_mode() -> None:
    with pytest.raises(ValidationError):
        AiModelSave(model="x", context_window=4096, max_output_tokens=8192)


def test_historical_model_limits_remain_readable_so_an_admin_can_fix_them() -> None:
    model = AiModelOut(
        id=1, provider_id=1, model="old", context_window=4000, max_output_tokens=8192
    )
    assert model.context_window == 4000


def test_conflicting_upstream_limits_are_not_confirmed() -> None:
    from modules.governance import ai_catalog

    result = ai_catalog.metadata(
        "https://gateway.example/v1", {"id": "x", "context_window": 4096, "max_output_tokens": 8192}
    )
    assert result.max_output_tokens is None


def test_catalog_matches_deepseek_flash_and_qualified_gateway_name() -> None:
    from modules.governance import ai_catalog

    for model in ["deepseek-flash", "deepseek/deepseek-flash"]:
        match = ai_catalog.lookup("https://gateway.example/v1", model)
        assert match is not None
        assert (match.context_window, match.max_output_tokens) == (1_048_576, 393_216)
        assert "deepseek" in match.source
    assert ai_catalog.lookup("https://gateway.example/v1", "my-deepseek-flash-custom") is None


def test_provider_limits_override_original_model_limits() -> None:
    from modules.governance import ai_catalog

    match = ai_catalog.metadata(
        "https://gateway.example/v1",
        {"id": "deepseek-flash", "context_length": 128000, "max_output_tokens": 32000},
    )
    assert (match.context_window, match.max_output_tokens) == (128000, 32000)
    assert match.source == "provider"


def test_partial_upstream_limit_does_not_get_replaced_by_a_larger_catalog_limit() -> None:
    from modules.governance import ai_catalog

    match = ai_catalog.metadata(
        "https://gateway.example/v1", {"id": "deepseek-flash", "context_length": 128000}
    )
    assert match.context_window == 128000
    assert match.max_output_tokens is None


def test_incomplete_or_invalid_upstream_limits_do_not_become_confirmed_specs() -> None:
    from modules.governance import ai_catalog

    match = ai_catalog.metadata(
        "https://gateway.example/v1", {"id": "unknown", "context_length": True}
    )
    assert match.context_window is None and match.max_output_tokens is None
    assert not match.source


def test_an_actual_provider_does_not_borrow_another_providers_limits() -> None:
    from modules.governance import ai_catalog

    assert ai_catalog.lookup("https://api.openai.com/v1", "deepseek-flash") is None


def test_newapi_api_urls_preserve_a_deployment_prefix() -> None:
    from modules.governance import ai_catalog

    assert (
        ai_catalog.newapi_root("https://gateway.example/newapi/v1/")
        == "https://gateway.example/newapi"
    )


def test_same_host_different_plans_use_their_own_model_limits(monkeypatch) -> None:
    from modules.governance import ai_catalog

    monkeypatch.setattr(
        ai_catalog,
        "_catalog",
        {
            "providers": {
                "standard": {
                    "api": "https://api.example/v1",
                    "models": {
                        "shared": {
                            "label": "Shared",
                            "context_window": 4000,
                            "max_output_tokens": 1000,
                        }
                    },
                },
                "coding": {
                    "api": "https://api.example/coding/v1",
                    "models": {
                        "shared": {
                            "label": "Shared Coding",
                            "context_window": 16000,
                            "max_output_tokens": 2000,
                        }
                    },
                },
            }
        },
    )
    match = ai_catalog.lookup("https://api.example/coding/v1/", "shared")
    assert match is not None and match.context_window == 16000
    assert ai_catalog.lookup("https://api.example/other/v1", "shared") is None


def test_catalog_exposes_capabilities_without_guessing_temperature(monkeypatch) -> None:
    from modules.governance import ai_catalog

    monkeypatch.setattr(
        ai_catalog,
        "_catalog",
        {
            "providers": {
                "lab": {
                    "api": "https://api.example/v1",
                    "models": {
                        "x": {
                            "label": "X",
                            "context_window": 4000,
                            "max_output_tokens": 1000,
                            "reasoning": True,
                            "tool_call": True,
                            "temperature": False,
                            "input_modalities": ["text", "image"],
                            "output_modalities": ["text"],
                        }
                    },
                },
            }
        },
    )
    result = ai_catalog.metadata("https://api.example/v1", {"id": "x"})
    assert (
        result.model_dump().items()
        >= {
            "reasoning": True,
            "tool_call": True,
            "temperature": False,
            "input_modalities": ["text", "image"],
            "output_modalities": ["text"],
        }.items()
    )


def test_refresh_keeps_capabilities_in_the_cached_catalog(monkeypatch) -> None:
    from modules.governance import ai_catalog

    monkeypatch.setattr(ai_catalog, "_catalog", {"providers": {}, "updated_at": "old"})
    monkeypatch.setattr(ai_catalog, "_next_refresh", 0)
    monkeypatch.setattr(
        ai_catalog,
        "_get_json",
        lambda *_: {
            "lab": {
                "api": "https://api.example/v1",
                "models": {
                    "x": {
                        "limit": {"context": 4000, "output": 1000},
                        "tool_call": True,
                        "temperature": False,
                        "modalities": {"input": ["text", "image"]},
                    }
                },
            },
        },
    )
    assert ai_catalog.refresh(None) == ""
    result = ai_catalog.lookup("https://api.example/v1", "x")
    assert result is not None
    assert result.tool_call is True and result.temperature is False
    assert result.input_modalities == ["text", "image"]


def test_shared_endpoint_resolves_all_catalogs_and_does_not_guess_a_plan(monkeypatch) -> None:
    from modules.governance import ai_catalog

    monkeypatch.setattr(
        ai_catalog,
        "_catalog",
        {
            "providers": {
                "plan-a": {
                    "api": "https://api.example/v1",
                    "models": {
                        "shared": {
                            "label": "Shared",
                            "context_window": 4000,
                            "max_output_tokens": 1000,
                        }
                    },
                },
                "plan-b": {
                    "api": "https://api.example/v1",
                    "models": {
                        "shared": {
                            "label": "Shared",
                            "context_window": 4000,
                            "max_output_tokens": 2000,
                        },
                        "vendor/unique": {
                            "label": "Unique",
                            "context_window": 8000,
                            "max_output_tokens": 2000,
                        },
                    },
                },
            }
        },
    )
    assert ai_catalog.lookup("https://api.example/v1", "shared") is None
    result = ai_catalog.lookup("https://api.example/v1", "vendor/unique")
    assert result is not None and result.context_window == 8000
