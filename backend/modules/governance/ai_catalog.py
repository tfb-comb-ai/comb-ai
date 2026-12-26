from __future__ import annotations

import json
import re
import threading
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit, urlunsplit

import httpx
from sqlalchemy.orm import Session

from contracts.ai_agent import AiModelMetadata, AiProviderDiscovery, AiProviderUsage
from contracts.errors import AppError, InvalidRequestError, OutboundHostDeniedError
from core.crypto import get_cipher
from db.models import AiProvider
from modules.data_platform import outbound_policy
from modules.data_platform.guard import check_outbound_url, outbound_denial_message
from modules.governance import ai_provider_usage, ai_providers

CATALOG_URL = "https://models.dev/api.json"
SNAPSHOT = Path(__file__).resolve().parents[2] / "resources" / "ai-model-catalog.json"
BODY_LIMIT = 16 * 1024**2
_catalog: dict[str, Any] = json.loads(SNAPSHOT.read_text())
_next_refresh = 0.0
_lock = threading.Lock()
_OFFICIAL_HOSTS = {
    "api.openai.com": "openai",
    "api.anthropic.com": "anthropic",
    "generativelanguage.googleapis.com": "google",
    "api.x.ai": "xai",
}


class ModelsEndpointMissingError(InvalidRequestError): ...


def _positive(value: Any) -> int | None:
    return value if type(value) is int and 0 < value <= 2_147_483_647 else None


def _limits(item: dict[str, Any]) -> tuple[int, int] | None:
    context, output = (
        _positive(item.get("context_window")),
        _positive(item.get("max_output_tokens")),
    )
    return (context, output) if context and output and output <= context else None


def _capabilities(item: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {
        key: item[key]
        for key in ("reasoning", "tool_call", "temperature")
        if type(item.get(key)) is bool
    }
    modalities = item.get("modalities")
    for direction in ("input", "output"):
        key = f"{direction}_modalities"
        values = item.get(key, modalities.get(direction) if isinstance(modalities, dict) else None)
        if isinstance(values, list):
            result[key] = list(dict.fromkeys(v for v in values if isinstance(v, str)))
    return result


def _endpoint(url: str) -> tuple[str, str, str]:
    parsed = urlsplit(url)
    path = re.sub(r"/(chat/completions|responses|messages)/?$", "", parsed.path.rstrip("/"))
    path = re.sub(r"/v\d+(?:(?:alpha|beta)\d*)?$", "", path)
    return parsed.scheme.lower(), parsed.netloc.lower(), path


def _get_json(
    session: Session, url: str, headers: dict[str, str], *, hops: int = 2
) -> dict[str, Any]:
    check_outbound_url(url, outbound_policy.rules(session))

    with (
        httpx.Client(timeout=10, follow_redirects=False) as client,
        client.stream("GET", url, headers=headers) as response,
    ):
        if response.is_redirect and hops > 0:
            target = urljoin(url, response.headers.get("Location", ""))
            if urlsplit(target)[:2] == urlsplit(url)[:2]:
                return _get_json(session, target, headers, hops=hops - 1)
        if response.status_code != 200:
            reason = _snippet(response)
            if response.status_code in {404, 405}:
                raise ModelsEndpointMissingError(
                    f"上游接口返回 HTTP {response.status_code}{reason}"
                )
            raise InvalidRequestError(f"上游接口返回 HTTP {response.status_code}{reason}")
        body = bytearray()
        for chunk in response.iter_bytes():
            body.extend(chunk)
            if len(body) > BODY_LIMIT:
                raise InvalidRequestError("上游目录超过大小限制")
    try:
        result = json.loads(body, parse_float=Decimal)
    except (ValueError, UnicodeDecodeError) as exc:
        raise InvalidRequestError("上游接口没有返回有效的 JSON") from exc
    if not isinstance(result, dict):
        raise InvalidRequestError("上游接口没有返回有效的 JSON 对象")
    return result


def _snippet(response: httpx.Response) -> str:
    try:
        text = next(response.iter_text(), "")[:300].strip()
    except (httpx.HTTPError, UnicodeDecodeError, StopIteration):
        return ""
    text = re.sub(r"(Bearer\s+|sk-)[A-Za-z0-9._-]+", r"\1***", " ".join(text.split()))
    return f"：{text}" if text else ""


_COMPAT_SUFFIXES = (
    "/api/claudecode",
    "/api/anthropic",
    "/apps/anthropic",
    "/api/coding",
    "/claudecode",
    "/anthropic",
    "/step_plan",
    "/coding",
    "/claude",
)


def _model_urls(base_url: str, *, anthropic: bool = False) -> list[str]:

    base = base_url.rstrip("/")
    urls = [f"{base}/models"] + ([] if base.endswith("/v1") else [f"{base}/v1/models"])
    if anthropic:
        urls.reverse()
    if suffix := next((s for s in _COMPAT_SUFFIXES if base.endswith(s)), None):
        root = base.removesuffix(suffix)
        if urlsplit(root).netloc:
            urls += [f"{root}/v1/models", f"{root}/models"]
            if suffix == "/apps/anthropic":
                urls.append(f"{root}/compatible-mode/v1/models")
    return list(dict.fromkeys(urls))


def _list_models(
    session: Session, base_url: str, key: str, *, anthropic: bool = False
) -> tuple[dict[str, Any], str, list[str]]:

    urls = _model_urls(base_url, anthropic=anthropic)
    header_sets: list[tuple[str, dict[str, str]]] = (
        [
            ("Bearer", {"Authorization": f"Bearer {key}"}),
            ("x-api-key", {"x-api-key": key, "anthropic-version": "2023-06-01"}),
        ]
        if key
        else [("无密钥", {})]
    )
    if anthropic:
        header_sets.reverse()
    attempts: list[str] = []
    only_missing = True
    for url in urls:
        for label, headers in header_sets:
            try:
                return _get_json(session, url, headers), url, attempts
            except ModelsEndpointMissingError as exc:
                attempts.append(f"{url}：{exc}")
                break
            except InvalidRequestError as exc:
                only_missing = False
                attempts.append(f"{url}（{label}）：{exc}")
    message = "取不到模型列表——" + "；".join(attempts)
    if only_missing:
        raise ModelsEndpointMissingError(message)
    raise InvalidRequestError(message)


def refresh(session: Session) -> str:

    global _catalog, _next_refresh
    with _lock:
        if time.monotonic() < _next_refresh:
            return ""
        _next_refresh = time.monotonic() + 300
        try:
            raw = _get_json(session, CATALOG_URL, {})
            providers = {}
            for key, value in raw.items():
                if not isinstance(value, dict) or not isinstance(value.get("models"), dict):
                    continue
                models = {}
                for mid, model in value["models"].items():
                    if not isinstance(model, dict):
                        continue
                    limit = model.get("limit")
                    if not isinstance(limit, dict):
                        continue
                    item = {
                        "context_window": limit.get("context"),
                        "max_output_tokens": limit.get("output"),
                    }
                    if _limits(item):
                        models[mid] = {
                            **item,
                            **_capabilities(model),
                            "label": str(model.get("name") or mid),
                            "canonical": str(model.get("canonical_model_id") or ""),
                        }
                if models:
                    api = value.get("api")
                    providers[key] = {"api": api if isinstance(api, str) else "", "models": models}
            if not providers:
                raise InvalidRequestError("模型目录没有有效规格")
            _catalog = {
                "providers": providers,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            }
            _next_refresh = time.monotonic() + 86400
        except (AppError, httpx.HTTPError, ValueError, TypeError) as exc:
            detail = (
                outbound_denial_message(CATALOG_URL, exc)
                if isinstance(exc, OutboundHostDeniedError)
                else "网络或目录格式不可用"
            )
            return f"规格目录未更新，使用已有快照（{detail}）"
    return ""


def lookup(
    base_url: str, model: str, *, catalog_provider: str | None = None
) -> AiModelMetadata | None:
    providers = _catalog["providers"]
    host = urlsplit(base_url).hostname
    endpoint = _endpoint(base_url)
    provider_ids = [
        key
        for key, value in providers.items()
        if value.get("api") and _endpoint(value["api"]) == endpoint
    ]
    if catalog_provider:
        provider_ids = [catalog_provider]
    if not provider_ids and endpoint[2] == "" and host in _OFFICIAL_HOSTS:
        provider_ids = [_OFFICIAL_HOSTS[host]]
    name = model.casefold()
    if provider_ids:
        candidates = [
            (pid, key, item)
            for pid in provider_ids
            if pid in providers
            for key, item in providers[pid]["models"].items()
            if key.casefold() == name or f"{pid}/{key}".casefold() == name
        ]
    else:
        prefix, _, short = model.partition("/")
        if prefix in providers and short in providers[prefix]["models"]:
            candidates = [(prefix, short, providers[prefix]["models"][short])]
        else:
            candidates = [
                (pid, key, item)
                for pid, value in providers.items()
                for key, item in value["models"].items()
                if key.casefold() == name
            ]

            origins = {item.get("canonical", "").partition("/")[0] for _, _, item in candidates}
            original = [entry for entry in candidates if entry[0] in origins]
            if original:
                candidates = original
    if not candidates or len({_limits(item) for _, _, item in candidates}) != 1:
        return None
    pid, _, item = candidates[0]
    return AiModelMetadata(
        model=model,
        label=item["label"],
        provider=pid,
        context_window=item["context_window"],
        max_output_tokens=item["max_output_tokens"],
        source=f"models.dev / {pid}",
        **_capabilities(item),
    )


def metadata(
    base_url: str, item: dict[str, Any], *, catalog_provider: str | None = None
) -> AiModelMetadata:
    model = str(item.get("id", ""))
    known = lookup(base_url, model, catalog_provider=catalog_provider) or AiModelMetadata(
        model=model, label=model
    )
    known = known.model_copy(update=_capabilities(item))
    if isinstance(item.get("owned_by"), str) and not known.provider:
        known.provider = item["owned_by"]
    raw_limits, raw_top = item.get("limit"), item.get("top_provider")
    limits: dict[str, Any] = raw_limits if isinstance(raw_limits, dict) else {}
    top: dict[str, Any] = raw_top if isinstance(raw_top, dict) else {}
    candidate = {
        "context_window": item.get(
            "context_length",
            item.get("context_window", item.get("max_input_tokens", limits.get("context"))),
        ),
        "max_output_tokens": item.get(
            "max_output_tokens", top.get("max_completion_tokens", limits.get("output"))
        ),
    }
    if matched := _limits(candidate):
        return known.model_copy(
            update={
                "label": str(item.get("name") or known.label),
                "source": "provider",
                "context_window": matched[0],
                "max_output_tokens": matched[1],
            }
        )
    context = _positive(candidate["context_window"])
    output = _positive(candidate["max_output_tokens"])
    if context and output and output > context:
        output = None
    if context or output:
        return known.model_copy(
            update={
                "context_window": context,
                "max_output_tokens": output,
                "source": "provider",
            }
        )
    return known


def newapi_root(base_url: str) -> str:
    base = base_url.rstrip("/")
    return base[:-3] if base.endswith("/v1") else base


def discover(
    session: Session, provider: AiProvider, *, details: bool = True
) -> AiProviderDiscovery:
    warnings = [message] if (message := refresh(session)) else []
    key = get_cipher().decrypt(provider.api_key_enc) if provider.api_key_enc else ""
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    preset = ai_providers.for_provider(provider)
    from_catalog = False
    try:
        anthropic = getattr(provider, "api_format", "openai_chat") == "anthropic"
        body, found_at, _ = _list_models(session, provider.base_url, key, anthropic=anthropic)
        base = provider.base_url.rstrip("/")
        if found_at == f"{base}/v1/models" and not anthropic:
            warnings.append(
                f"模型列表在 {base}/v1/models 取到的；对话按「接口地址 + /chat/completions」调用，"
                f"接口地址请改成 {base}/v1，否则对话会 404。"
            )
    except InvalidRequestError as exc:
        builtin = [m.id for m in preset.models] if preset else []
        if not isinstance(exc, ModelsEndpointMissingError) and not builtin:
            raise
        catalog = _catalog["providers"].get(preset.catalog_provider if preset else "", {})
        ids = list(dict.fromkeys([*builtin, *catalog.get("models", {})]))
        if not ids:
            raise
        body = {"data": [{"id": mid} for mid in ids]}
        from_catalog = True
        warnings.append(
            "服务商未开放型号列表接口；以下为目录候选，当前密钥是否已开通请通过测试确认。"
        )
    except httpx.HTTPError as exc:
        raise InvalidRequestError(
            f"无法连接服务商的模型列表接口：{type(exc).__name__} {str(exc)[:200]}"
        ) from exc
    items = body.get("data")
    if not isinstance(items, list) and isinstance(body.get("models"), list):
        items = [
            {**item, "id": item.get("slug") or item.get("id")}
            for item in body["models"]
            if isinstance(item, dict)
        ]
    if not isinstance(items, list):
        raise InvalidRequestError("服务商模型列表格式不正确")
    models = {
        item["id"]: metadata(
            provider.base_url, item, catalog_provider=preset.catalog_provider if preset else None
        )
        for item in items
        if isinstance(item, dict) and isinstance(item.get("id"), str) and 0 < len(item["id"]) <= 200
    }
    for spec in preset.models if preset else ():
        if spec.id in models and models[spec.id].source != "provider":
            models[spec.id] = models[spec.id].model_copy(
                update={
                    "label": spec.label or spec.id,
                    "context_window": spec.context_window,
                    "max_output_tokens": spec.max_output_tokens,
                    "source": "preset",
                }
            )
    result = AiProviderDiscovery(
        models=sorted(models.values(), key=lambda m: m.model),
        warnings=warnings,
        catalog_updated_at=_catalog["updated_at"],
        models_source="catalog" if from_catalog else "provider",
    )
    if not details:
        return result
    if provider.kind != "newapi":
        if preset and preset.usage and preset.usage_path:
            origin = urlsplit(provider.base_url)
            url = urlunsplit((origin.scheme, origin.netloc, preset.usage_path, "", ""))
            usage_headers = dict(headers)
            if preset.usage == "zhipu" and "Authorization" in usage_headers:
                usage_headers["Authorization"] = usage_headers["Authorization"].removeprefix(
                    "Bearer "
                )
            try:
                data = _get_json(session, url, usage_headers)
                ai_provider_usage.parse_usage(
                    preset.usage, data, result, international=preset.id.endswith("global")
                )
            except (
                AppError,
                httpx.HTTPError,
                ValueError,
                TypeError,
                KeyError,
                InvalidOperation,
                AttributeError,
            ):
                result.balances.clear()
                result.quotas.clear()
                result.warnings.append("服务商余额或套餐额度暂不可用；型号与大模型调用不受影响。")
        elif preset and preset.id.startswith("volcengine"):
            result.warnings.append(
                "火山账户额度查询需要单独配置 AK/SK，目前未配置；不影响型号与大模型调用。"
            )
        return result
    root = newapi_root(provider.base_url)
    for endpoint in ("pricing", "usage/token/"):
        try:
            data = _get_json(
                session, f"{root}/api/{endpoint}", {} if endpoint == "pricing" else headers
            )
            if endpoint == "pricing":
                vendors = {
                    str(v["id"]): str(v["name"])
                    for v in data.get("vendors", [])
                    if isinstance(v, dict) and "id" in v and "name" in v
                }
                for item in data.get("data", []):
                    if isinstance(item, dict) and item.get("model_name") in models:
                        models[item["model_name"]].provider = vendors.get(
                            str(item.get("vendor_id")), ""
                        )
            else:
                usage = data.get("data")
                if (
                    not isinstance(usage, dict)
                    or data.get("success") is False
                    or data.get("code") is False
                ):
                    raise ValueError("Invalid usage response")
                amounts = {
                    key: str(Decimal(str(usage[key])))
                    for key in ("total_granted", "total_used", "total_available")
                }
                if not all(Decimal(value).is_finite() for value in amounts.values()):
                    raise ValueError("Non-finite quota")
                result.usage = AiProviderUsage(
                    total_granted=amounts["total_granted"],
                    total_used=amounts["total_used"],
                    total_available=amounts["total_available"],
                    unlimited=usage.get("unlimited_quota") is True,
                )
        except (AppError, httpx.HTTPError, ValueError, TypeError, KeyError, InvalidOperation):
            result.warnings.append(f"New API {endpoint} 暂不可用，模型列表仍可使用")
    return result
