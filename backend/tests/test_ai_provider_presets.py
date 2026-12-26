from types import SimpleNamespace

import pytest


def test_mainstream_provider_presets_keep_distinct_api_and_plan_endpoints() -> None:
    from modules.governance.ai_providers import PRESETS

    presets = {p.id: p for p in PRESETS}
    for pid, base in {
        "deepseek": "https://api.deepseek.com/v1",
        "novita": "https://api.novita.ai/openai/v1",
        "moonshot-cn": "https://api.moonshot.cn/v1",
        "kimi-code-cn": "https://api.kimi.com/coding/v1",
        "volcengine": "https://ark.cn-beijing.volces.com/api/v3",
        "volcengine-coding": "https://ark.cn-beijing.volces.com/api/coding/v3",
        "zhipu-cn": "https://open.bigmodel.cn/api/paas/v4",
        "zhipu-code-cn": "https://open.bigmodel.cn/api/coding/paas/v4",
    }.items():
        assert presets[pid].base_url == base


def test_claude_protocol_addresses_come_only_from_checked_presets() -> None:

    from modules.governance.ai_providers import PRESETS, public_presets

    claude = {p.id: p.anthropic_base_url for p in PRESETS if p.anthropic_base_url}
    assert claude == {
        "deepseek": "https://api.deepseek.com/anthropic",
        "moonshot-cn": "https://api.moonshot.cn/anthropic",
        "moonshot-global": "https://api.moonshot.ai/anthropic",
        "kimi-code-cn": "https://api.kimi.com/coding",
        "kimi-code-global": "https://api.kimi.ai/coding",
        "zhipu-cn": "https://open.bigmodel.cn/api/anthropic",
        "zai": "https://api.z.ai/api/anthropic",
        "minimax-cn": "https://api.minimax.cn/anthropic",
        "minimax-global": "https://api.minimax.io/anthropic",
        "volcengine": "https://ark.cn-beijing.volces.com/api/compatible",
        "volcengine-coding": "https://ark.cn-beijing.volces.com/api/coding",
        "volcengine-agent": "https://ark.cn-beijing.volces.com/api/plan",
        "alibaba-cn": "https://dashscope.aliyuncs.com/apps/anthropic",
        "alibaba-code-cn": "https://coding.dashscope.aliyuncs.com/apps/anthropic",
        "alibaba-code-global": "https://coding-intl.dashscope.aliyuncs.com/apps/anthropic",
        "siliconflow-cn": "https://api.siliconflow.cn",
        "siliconflow-global": "https://api.siliconflow.com",
        "openrouter": "https://openrouter.ai/api",
        "novita": "https://api.novita.ai/anthropic",
    }
    official = next(p for p in public_presets() if p.id == "anthropic")
    assert (official.base_url, official.api_format) == ("https://api.anthropic.com", "anthropic")
    deepseek = next(p for p in public_presets() if p.id == "deepseek")
    assert deepseek.api_format == "openai_chat"
    assert deepseek.anthropic_base_url == "https://api.deepseek.com/anthropic"


def test_switching_a_preset_to_claude_protocol_uses_its_claude_address() -> None:

    from contracts.ai_agent import AiProviderSave
    from modules.governance import ai_agent, ai_providers

    payload = AiProviderSave(
        name="DeepSeek",
        base_url="https://api.deepseek.com",
        preset_id="deepseek",
        api_format="anthropic",
    )
    assert ai_agent._base_url(payload) == "https://api.deepseek.com/anthropic"
    openai = payload.model_copy(update={"api_format": "openai_chat"})
    assert ai_agent._base_url(openai) == "https://api.deepseek.com/v1"
    provider = SimpleNamespace(
        kind="openai",
        api_format="anthropic",
        preset_id=None,
        base_url="https://api.deepseek.com/anthropic",
    )
    found = ai_providers.for_provider(provider)
    assert found is not None and found.id == "deepseek"
    provider.api_format = "openai_chat"
    assert ai_providers.for_provider(provider) is None


def test_new_provider_contract_accepts_an_optional_preset() -> None:
    from contracts.ai_agent import AiProviderSave

    result = AiProviderSave(
        name="DeepSeek", base_url="https://api.deepseek.com/v1", preset_id="deepseek"
    )
    assert result.preset_id == "deepseek"


def test_deepseek_discovery_uses_direct_capabilities_and_preserves_currency(monkeypatch) -> None:
    from modules.governance import ai_catalog

    calls = []

    def request(_session, url, headers):
        calls.append((url, headers))
        if url.endswith("/models"):
            return {
                "data": [
                    {
                        "id": "deepseek-flash",
                        "context_window": 1048576,
                        "max_output_tokens": 393216,
                        "input_modalities": ["text"],
                        "temperature": False,
                    }
                ]
            }
        assert url == "https://api.deepseek.com/user/balance"
        return {
            "is_available": True,
            "balance_infos": [{"currency": "CNY", "total_balance": "110.1234567890123456789"}],
        }

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    monkeypatch.setattr(ai_catalog, "_get_json", request)
    provider = SimpleNamespace(
        base_url="https://api.deepseek.com/v1", kind="openai", api_key_enc="", preset_id="deepseek"
    )
    result = ai_catalog.discover(None, provider)
    assert result.models[0].input_modalities == ["text"] and result.models[0].temperature is False
    assert result.balances[0].total_available == "110.1234567890123456789"
    assert result.balances[0].unit == "CNY"
    assert result.balances[0].total_used is None


def test_unsupported_model_endpoint_can_use_labelled_provider_catalog_but_auth_failure_cannot(
    monkeypatch,
) -> None:
    from contracts.errors import InvalidRequestError
    from modules.governance import ai_catalog

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")

    def missing(*_):
        raise ai_catalog.ModelsEndpointMissingError("HTTP 404")

    monkeypatch.setattr(ai_catalog, "_get_json", missing)
    provider = SimpleNamespace(
        base_url="https://open.bigmodel.cn/api/coding/paas/v4",
        kind="openai",
        api_key_enc="",
        preset_id="zhipu-code-cn",
    )
    result = ai_catalog.discover(None, provider, details=False)
    assert result.models and result.models_source == "catalog" and result.warnings
    assert all(m.provider == "zhipuai-coding-plan" for m in result.models)

    def denied(*_):
        raise InvalidRequestError("HTTP 401")

    monkeypatch.setattr(ai_catalog, "_get_json", denied)
    with pytest.raises(InvalidRequestError, match="401"):
        ai_catalog.discover(None, provider, details=False)


def test_provider_presets_never_send_usage_credentials_to_a_different_origin(monkeypatch) -> None:
    from modules.governance import ai_catalog

    calls = []

    def request(_session, url, headers):
        calls.append(url)
        return {"data": [{"id": "deepseek-flash"}]}

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    monkeypatch.setattr(ai_catalog, "_get_json", request)
    provider = SimpleNamespace(
        base_url="https://private-gateway.example/v1",
        kind="openai",
        api_key_enc="",
        preset_id="deepseek",
    )
    ai_catalog.discover(None, provider)
    assert calls == ["https://private-gateway.example/v1/models"]


def test_usage_parsers_keep_currencies_and_plan_windows_separate() -> None:
    from contracts.ai_agent import AiProviderDiscovery
    from modules.governance.ai_provider_usage import parse_usage

    result = AiProviderDiscovery(models=[], catalog_updated_at="test")
    parse_usage(
        "openrouter",
        {"data": {"total_credits": "1.000000000000000001", "total_usage": "0.1"}},
        result,
    )
    assert result.balances[0].total_available == "0.900000000000000001"
    assert result.balances[0].unit == "USD"
    result = AiProviderDiscovery(models=[], catalog_updated_at="test")
    parse_usage(
        "zhipu",
        {
            "success": True,
            "data": {
                "limits": [
                    {
                        "type": "TOKENS_LIMIT",
                        "unit": 6,
                        "percentage": "30",
                        "nextResetTime": 1800000000000,
                    },
                    {
                        "type": "TOKENS_LIMIT",
                        "unit": 3,
                        "percentage": "20",
                        "nextResetTime": 1900000000000,
                    },
                ]
            },
        },
        result,
    )
    assert [(q.label, q.remaining) for q in result.quotas] == [
        ("weekly", "70"),
        ("five_hour", "80"),
    ]
    assert all(q.reset_at and q.reset_at.tzinfo for q in result.quotas)
    result = AiProviderDiscovery(models=[], catalog_updated_at="test")
    parse_usage(
        "kimi",
        {
            "limits": [{"detail": {"limit": "100", "remaining": "75"}}],
            "usage": {"limit": "1000", "remaining": "900", "resetTime": "2026-10-21T00:00:00Z"},
        },
        result,
    )
    assert [(q.label, q.used, q.remaining) for q in result.quotas] == [
        ("short_window", "25", "75"),
        ("total", "100", "900"),
    ]
    result = AiProviderDiscovery(models=[], catalog_updated_at="test")
    parse_usage(
        "minimax",
        {
            "base_resp": {"status_code": 0},
            "model_remains": [
                {
                    "model_name": "general",
                    "current_interval_remaining_percent": "75",
                    "current_weekly_status": 0,
                    "current_weekly_remaining_percent": "0",
                }
            ],
        },
        result,
    )
    assert len(result.quotas) == 1 and result.quotas[0].used == "25"


@pytest.mark.parametrize("value", [True, 0.1, "NaN", "Infinity", "1e999999", None])
def test_invalid_balances_are_not_silently_displayed_as_zero(value) -> None:
    from decimal import InvalidOperation

    from modules.governance.ai_provider_usage import amount

    with pytest.raises((ValueError, InvalidOperation)):
        amount(value)


def test_zhipu_usage_uses_raw_key_and_failure_does_not_hide_models(monkeypatch) -> None:
    from core.crypto import get_cipher
    from modules.governance import ai_catalog

    calls = []

    def request(_session, url, headers):
        calls.append((url, headers))
        if url.endswith("/models"):
            assert headers["Authorization"] == "Bearer provider-test-key"
            return {"models": [{"slug": "glm-5"}]}
        assert headers["Authorization"] == "provider-test-key"
        return {"success": False, "data": {"limits": []}}

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    monkeypatch.setattr(ai_catalog, "_get_json", request)
    result = ai_catalog.discover(
        None,
        SimpleNamespace(
            base_url="https://open.bigmodel.cn/api/coding/paas/v4",
            kind="openai",
            api_key_enc=get_cipher().encrypt("provider-test-key"),
            preset_id="zhipu-code-cn",
        ),
    )
    assert result.models[0].model == "glm-5"
    assert not result.quotas and result.warnings
    assert calls[-1][0] == "https://open.bigmodel.cn/api/monitor/usage/quota/limit"


@pytest.mark.parametrize(
    "mode,body,international,unit",
    [
        ("moonshot", {"data": {"available_balance": "12.34"}}, False, "balance"),
        ("siliconflow", {"data": {"totalBalance": "12.34"}}, False, "CNY"),
        ("siliconflow", {"data": {"totalBalance": "12.34"}}, True, "USD"),
        ("stepfun", {"balance": "12.34"}, False, "CNY"),
    ],
)
def test_balance_units_are_provider_specific(mode, body, international, unit) -> None:
    from contracts.ai_agent import AiProviderDiscovery
    from modules.governance.ai_provider_usage import parse_usage

    result = AiProviderDiscovery(models=[], catalog_updated_at="test")
    parse_usage(mode, body, result, international=international)
    assert result.balances[0].unit == unit
    assert result.balances[0].total_available == "12.34"
    assert result.balances[0].total_used is None


@pytest.mark.parametrize(
    "url",
    [
        "https://api.deepseek.com:invalid/v1",
        "https://api.deepseek.com:99999/v1",
        "https://[invalid/v1",
    ],
)
def test_invalid_endpoint_ports_fail_validation_before_key_origin_comparison(url) -> None:
    from contracts.ai_agent import AiProviderSave
    from contracts.errors import InvalidRequestError
    from modules.governance.ai_agent import _base_url

    with pytest.raises(InvalidRequestError, match="地址或端口"):
        _base_url(AiProviderSave(name="invalid", base_url=url))


def test_model_list_candidates_also_try_below_the_claude_protocol_subpath() -> None:

    from modules.governance.ai_catalog import _model_urls

    assert _model_urls("https://api.deepseek.com/anthropic", anthropic=True) == [
        "https://api.deepseek.com/anthropic/v1/models",
        "https://api.deepseek.com/anthropic/models",
        "https://api.deepseek.com/v1/models",
        "https://api.deepseek.com/models",
    ]

    assert "https://open.bigmodel.cn/v1/models" in _model_urls(
        "https://open.bigmodel.cn/api/anthropic", anthropic=True
    )
    assert _model_urls("https://dashscope.aliyuncs.com/apps/anthropic", anthropic=True)[-1] == (
        "https://dashscope.aliyuncs.com/compatible-mode/v1/models"
    )

    assert _model_urls("https://api.deepseek.com/v1") == ["https://api.deepseek.com/v1/models"]
    assert _model_urls("https://gw.example") == [
        "https://gw.example/models",
        "https://gw.example/v1/models",
    ]


def test_plan_key_that_cannot_list_models_falls_back_to_preset_and_catalog(monkeypatch) -> None:

    from contracts.errors import InvalidRequestError
    from modules.governance import ai_catalog

    def denied(*_):
        raise InvalidRequestError("HTTP 401")

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    monkeypatch.setattr(ai_catalog, "_get_json", denied)
    for api_format, base in (
        ("openai_chat", "https://ark.cn-beijing.volces.com/api/plan/v3"),
        ("anthropic", "https://ark.cn-beijing.volces.com/api/plan"),
    ):
        provider = SimpleNamespace(
            base_url=base, kind="openai", api_key_enc="", preset_id=None, api_format=api_format
        )
        result = ai_catalog.discover(None, provider, details=False)
        assert result.models_source == "catalog" and result.warnings
        models = {m.model: m for m in result.models}
        alias = models["ark-code-latest"]
        assert (alias.context_window, alias.max_output_tokens, alias.source) == (
            256_000,
            256_000,
            "preset",
        )

        assert len(models) > 1
        assert all(
            m.source == "models.dev / volcengine-coding-plan"
            for m in result.models
            if m.model != "ark-code-latest"
        )


def test_provider_reported_limits_win_over_the_preset(monkeypatch) -> None:
    from modules.governance import ai_catalog

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    monkeypatch.setattr(
        ai_catalog,
        "_get_json",
        lambda *_: {
            "data": [{"id": "ark-code-latest", "context_length": 500_000, "max_output_tokens": 64}]
        },
    )
    provider = SimpleNamespace(
        base_url="https://ark.cn-beijing.volces.com/api/plan/v3",
        kind="openai",
        api_key_enc="",
        preset_id="volcengine-agent",
    )
    only = ai_catalog.discover(None, provider, details=False).models[0]
    assert (only.context_window, only.max_output_tokens, only.source) == (500_000, 64, "provider")
