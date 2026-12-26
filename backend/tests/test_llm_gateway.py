from __future__ import annotations

import ipaddress
import json
from contextlib import nullcontext

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, update
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.ai_agent import (
    AiGatewaySettingsSave,
    AiModelSave,
    AiProviderSave,
    AiVisibility,
)
from contracts.errors import ForbiddenError, RateLimitedError
from core.settings import get_settings
from db.models import (
    AiModel,
    AiProvider,
    AiTenantPolicy,
    AiUsageDaily,
    AppUser,
    SystemAiProvider,
    SystemOutboundPolicy,
)
from modules.data_platform import guard
from modules.governance import ai_agent, ai_usage, llm_gateway
from modules.governance.tokens import Principal, issue_token

pytestmark = pytest.mark.integration

KEY = "sk-gateway-secret"
ACTOR = "gateway-test-user"

TENANT_PEOPLE = ("gw-a1", "gw-a2", "gw-a3")
PATH = "/api/v1/ai/llm/v1/chat/completions"
SSE = [
    b'data: {"choices":[{"delta":{"content":"\xe4\xbd\xa0"}}]}\n\n',
    b'data: {"choices":[{"delta":{"content":"\xe5\xa5\xbd"}}]}\n\n',
    b'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":7}}\n\n',
    b"data: [DONE]\n\n",
]


class Chunks(httpx.AsyncByteStream):
    def __init__(self, chunks: list[bytes]) -> None:
        self.chunks = chunks

    async def __aiter__(self):
        for chunk in self.chunks:
            yield chunk


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("93.184.215.14")])
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    with Session(engine) as s:
        _clean(s)
        s.add(
            SystemOutboundPolicy(
                id=1,
                site_rules=["llm.example.com", "llm2.example.com"],
                ip_rules=[],
                updated_by="t",
            )
        )
        for person in TENANT_PEOPLE:
            s.add(AppUser(id=person, code=person + "-test", role="viewer", tenant_id="t1"))
        s.commit()

        issue_token(actor_type="user", actor_id=ACTOR, role="viewer", tenant_id="default")
        yield s
        s.rollback()
        _clean(s)
    engine.dispose()
    llm_gateway.UPSTREAM_TRANSPORT = None
    get_settings.cache_clear()


def _clean(s: Session) -> None:
    s.execute(delete(AiUsageDaily).where(AiUsageDaily.actor_id == ACTOR))
    s.execute(delete(AiUsageDaily).where(AiUsageDaily.tenant_id.in_(["t1", "t2"])))
    s.execute(delete(AiTenantPolicy))
    s.execute(delete(AiModel))
    s.execute(delete(AiProvider))
    s.execute(delete(SystemAiProvider))
    s.execute(delete(SystemOutboundPolicy))
    s.execute(delete(AppUser).where(AppUser.id.in_(TENANT_PEOPLE)))
    s.commit()


def _configure(
    s: Session, *, quota: int | None = None, host: str = "llm.example.com", **model_kw
) -> AiModel:

    provider = ai_agent.create_provider(
        s,
        AiProviderSave(name=f"p-{host}", base_url=f"https://{host}/v1", api_key=KEY),
        actor="admin",
    )
    model = ai_agent.add_model(s, provider.id, AiModelSave(model="m", **model_kw), actor="admin")
    ai_agent.save_settings(
        s, AiGatewaySettingsSave(default_model_id=model.id, daily_token_quota=quota), actor="admin"
    )
    s.commit()
    return model


def _upstream(responder, seen: list | None = None) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(
                {
                    "url": str(request.url),
                    "headers": dict(request.headers),
                    "body": json.loads(request.content),
                }
            )
        return responder(request)

    llm_gateway.UPSTREAM_TRANSPORT = httpx.MockTransport(handler)


def _sse_response(_request: httpx.Request, chunks: list[bytes] = SSE) -> httpx.Response:
    return httpx.Response(200, headers={"content-type": "text/event-stream"}, stream=Chunks(chunks))


def _client_and_headers(role: str = "viewer", tenant: str = "default"):
    from apps.api.main import create_app

    token = issue_token(actor_type="user", actor_id=ACTOR, role=role, tenant_id=tenant)
    return TestClient(create_app()), {"Authorization": f"Bearer {token}"}


def _usage(s: Session) -> AiUsageDaily:
    s.expire_all()
    return s.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == ACTOR)).one()


BODY = {
    "model": "default",
    "stream": True,
    "max_tokens": 999_999,
    "messages": [{"role": "user", "content": "你好"}],
}


def test_stream_is_passed_through_and_usage_recorded(db):
    _configure(db)
    _upstream(_sse_response)
    client, headers = _client_and_headers()
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 200
    assert response.content == b"".join(SSE)
    row = _usage(db)
    assert (row.input_tokens, row.output_tokens, row.estimated_requests) == (11, 7, 0)
    assert row.model == "m"


def test_missing_usage_is_estimated_and_flagged(db):
    _configure(db)
    _upstream(lambda r: _sse_response(r, SSE[:2] + SSE[3:]))
    client, headers = _client_and_headers()
    client.post(PATH, json=BODY, headers=headers)
    row = _usage(db)
    assert row.estimated_requests == 1
    assert row.input_tokens > 0 and row.output_tokens > 0


def test_non_stream_json_is_returned_and_usage_recorded(db):
    _configure(db)
    payload = {
        "choices": [{"message": {"role": "assistant", "content": "好"}}],
        "usage": {"prompt_tokens": 5, "completion_tokens": 2},
    }
    _upstream(lambda r: httpx.Response(200, json=payload))
    client, headers = _client_and_headers()
    response = client.post(PATH, json={**BODY, "stream": False}, headers=headers)
    assert response.json() == payload
    assert (_usage(db).input_tokens, _usage(db).output_tokens) == (5, 2)


def test_model_and_max_tokens_are_forced(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json=BODY, headers=headers)
    sent = seen[0]["body"]
    assert sent["model"] == "m"
    assert sent["max_tokens"] == 8192
    assert sent["stream_options"]["include_usage"] is True


def test_provider_key_never_reaches_client(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(PATH, json=BODY, headers=headers)
    assert seen[0]["headers"]["authorization"] == f"Bearer {KEY}"
    visible = response.text + json.dumps(dict(response.headers))
    assert KEY not in visible and "llm.example.com" not in visible


def test_quota_exhausted_returns_429(db):
    _configure(db, quota=10)
    ai_usage.record(
        db,
        tenant_id="default",
        actor_id=ACTOR,
        model="m",
        input_tokens=6,
        cache_read_tokens=0,
        cache_write_tokens=0,
        output_tokens=4,
        estimated=False,
    )
    db.commit()
    _upstream(_sse_response)
    client, headers = _client_and_headers()
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "RATE_LIMITED"

    assert response.json()["error"]["params"]["reason"] == "llm_quota_daily"
    assert response.headers["x-should-retry"] == "false"


def test_unlisted_host_is_denied_by_outbound_policy(db):
    _configure(db)
    db.execute(update(SystemOutboundPolicy).values(site_rules=["other.example.com"]))
    db.commit()
    _upstream(_sse_response)
    client, headers = _client_and_headers()
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "OUTBOUND_HOST_DENIED"


def test_unconfigured_provider_is_a_clear_400(db):
    client, headers = _client_and_headers()
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 400
    assert "AI 服务商" in response.json()["error"]["message"]


def test_upstream_failure_before_first_byte_is_502(db):
    _configure(db)
    _upstream(lambda r: httpx.Response(500, text="boom"))
    client, headers = _client_and_headers()
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 502
    assert "boom" not in response.text


def test_requires_login(db):
    from apps.api.main import create_app

    response = TestClient(create_app()).post(PATH, json=BODY)
    assert response.status_code == 401


async def test_usage_recorded_when_consumer_stops_early(db):
    from db.session import session_scope

    _configure(db)
    _upstream(lambda r: _sse_response(r, [SSE[0], SSE[1], SSE[2], SSE[3]]))
    principal = Principal(actor_type="user", actor_id=ACTOR, role="viewer", tenant_id="default")
    gen = llm_gateway.stream_chat(principal, BODY, session_factory=session_scope)
    await gen.__anext__()
    await gen.aclose()
    row = _usage(db)
    assert row.requests == 1 and row.estimated_requests == 1


def test_info_gives_any_signed_in_user_the_model_and_context_window(db):

    _configure(db, context_window=64_000)
    client, headers = _client_and_headers()
    response = client.get("/api/v1/ai/llm/info", headers=headers)
    assert response.status_code == 200
    assert response.json() == {"model": "m", "context_window": 64_000, "max_output_tokens": 8192}
    assert KEY not in response.text and "llm.example.com" not in response.text


def test_info_without_a_provider_is_404_and_needs_a_token(db):
    client, headers = _client_and_headers()
    assert client.get("/api/v1/ai/llm/info", headers=headers).status_code == 404
    assert client.get("/api/v1/ai/llm/info").status_code == 401


def _second_provider(s: Session, **model_kw) -> AiModel:
    provider = ai_agent.create_provider(
        s,
        AiProviderSave(name="第二家", base_url="https://llm2.example.com/v1", api_key="sk-second"),
        actor="admin",
    )
    model = ai_agent.add_model(
        s, provider.id, AiModelSave(model="other", label="另一个", **model_kw), actor="admin"
    )
    s.commit()
    return model


def test_gateway_routes_by_model_id_with_each_providers_own_key(db):
    first = _configure(db)
    second = _second_provider(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json={**BODY, "model": str(second.id)}, headers=headers)
    client.post(PATH, json={**BODY, "model": str(first.id)}, headers=headers)
    assert seen[0]["url"].startswith("https://llm2.example.com/v1/chat/completions")
    assert seen[0]["headers"]["authorization"] == "Bearer sk-second"
    assert seen[0]["body"]["model"] == "other"
    assert seen[1]["url"].startswith("https://llm.example.com/v1/chat/completions")
    assert seen[1]["headers"]["authorization"] == f"Bearer {KEY}"


def test_gateway_default_alias_uses_the_default_model(db):
    _configure(db)
    second = _second_provider(db)
    ai_agent.save_settings(db, AiGatewaySettingsSave(default_model_id=second.id), actor="a")
    db.commit()
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json=BODY, headers=headers)
    assert seen[0]["body"]["model"] == "other"


@pytest.mark.parametrize("requested", ["999999", "gpt-4o", "0"])
def test_gateway_unknown_model_is_400_not_a_silent_fallback(db, requested):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(PATH, json={**BODY, "model": requested}, headers=headers)
    assert response.status_code == 400 and seen == []


def test_gateway_rejects_a_model_the_user_may_not_use_but_admin_may(db):
    _configure(db)
    hidden = _second_provider(db, visibility=AiVisibility(roles=["admin"]))
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    denied = client.post(PATH, json={**BODY, "model": str(hidden.id)}, headers=headers)
    assert denied.status_code == 403 and seen == []
    client, headers = _client_and_headers(role="admin")
    allowed = client.post(PATH, json={**BODY, "model": str(hidden.id)}, headers=headers)
    assert allowed.status_code == 200 and seen[0]["body"]["model"] == "other"


def test_gateway_rejects_disabled_model_and_disabled_provider(db):
    _configure(db)
    off = _second_provider(db, enabled=False)
    client, headers = _client_and_headers()
    _upstream(_sse_response)
    assert (
        client.post(PATH, json={**BODY, "model": str(off.id)}, headers=headers).status_code == 400
    )
    ai_agent.update_model(db, off.id, AiModelSave(model="other", enabled=True), actor="a")
    provider = db.get(AiProvider, off.provider_id)
    ai_agent.update_provider(
        db,
        provider.id,
        AiProviderSave(name=provider.name, base_url=provider.base_url, enabled=False),
        actor="a",
    )
    db.commit()
    assert (
        client.post(PATH, json={**BODY, "model": str(off.id)}, headers=headers).status_code == 400
    )


def test_gateway_caps_output_tokens_by_the_models_own_limit(db):
    _configure(db, max_output_tokens=2048)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json=BODY, headers=headers)
    client.post(PATH, json={**BODY, "max_tokens": 100}, headers=headers)
    no_cap = {k: v for k, v in BODY.items() if k != "max_tokens"}
    client.post(PATH, json=no_cap, headers=headers)
    client.post(PATH, json={**no_cap, "max_completion_tokens": 5000}, headers=headers)
    assert [s["body"].get("max_tokens") for s in seen] == [2048, 100, 2048, None]
    assert seen[3]["body"]["max_completion_tokens"] == 2048


def test_gateway_applies_model_temperature_only_when_set(db):
    model = _configure(db, temperature=0.3)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json={**BODY, "temperature": 0.9}, headers=headers)
    ai_agent.update_model(db, model.id, AiModelSave(model="m", temperature=None), actor="a")
    db.commit()
    client.post(PATH, json={**BODY, "temperature": 0.9}, headers=headers)
    client.post(PATH, json=BODY, headers=headers)
    assert seen[0]["body"]["temperature"] == 0.3
    assert seen[1]["body"]["temperature"] == 0.9
    assert "temperature" not in seen[2]["body"]


def test_models_list_filters_by_visibility_and_hides_secrets(db):
    first = _configure(db)
    _second_provider(db, visibility=AiVisibility(roles=["admin"]))
    client, headers = _client_and_headers()
    got = client.get("/api/v1/ai/llm/models", headers=headers)
    assert got.status_code == 200
    assert got.json() == [
        {
            "id": str(first.id),
            "label": "m",
            "provider": "p-llm.example.com",
            "context_window": 128000,
            "max_output_tokens": 8192,
            "is_default": True,
            "price": None,
            "thinking": [],
            "thinking_default": None,
            "input_modalities": ["text"],
        }
    ]
    assert KEY not in got.text and "llm.example.com/v1" not in got.text
    client, headers = _client_and_headers(role="admin")
    assert [m["label"] for m in client.get("/api/v1/ai/llm/models", headers=headers).json()] == [
        "m",
        "另一个",
    ]
    assert client.get("/api/v1/ai/llm/models").status_code == 401


def test_models_list_is_empty_not_an_error_when_unconfigured(db):
    client, headers = _client_and_headers()
    assert client.get("/api/v1/ai/llm/models", headers=headers).json() == []


def test_info_is_per_model(db):
    _configure(db, context_window=64_000)
    second = _second_provider(db, context_window=200_000, max_output_tokens=4096)
    client, headers = _client_and_headers()
    got = client.get(f"/api/v1/ai/llm/info?model={second.id}", headers=headers).json()
    assert got == {"model": "另一个", "context_window": 200_000, "max_output_tokens": 4096}
    assert client.get("/api/v1/ai/llm/info?model=nope", headers=headers).status_code == 400


def test_model_test_endpoint_reports_ok_and_failures_without_the_upstream_body(db):
    model = _configure(db)
    seen: list = []
    _upstream(lambda r: httpx.Response(200, json={"choices": []}), seen)
    client, headers = _client_and_headers(role="admin")
    url = f"/api/v1/admin/ai-models/{model.id}/test"
    ok = client.post(url, headers=headers).json()
    assert ok["ok"] is True and ok["latency_ms"] >= 0
    assert seen[0]["body"]["model"] == "m" and seen[0]["body"]["max_tokens"] == 16
    _upstream(lambda r: httpx.Response(401, text="invalid key sk-LEAK"))
    bad = client.post(url, headers=headers).json()
    assert bad["ok"] is False and "401" in bad["message"] and "LEAK" not in bad["message"]
    db.expire_all()
    assert db.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == ACTOR)).first() is None


def test_model_test_endpoint_is_admin_only_and_goes_through_outbound_policy(db):
    model = _configure(db)
    _upstream(_sse_response)
    client, headers = _client_and_headers()
    assert (
        client.post(f"/api/v1/admin/ai-models/{model.id}/test", headers=headers).status_code == 403
    )
    db.execute(update(SystemOutboundPolicy).values(site_rules=["other.example.com"]))
    db.commit()
    client, headers = _client_and_headers(role="admin")
    denied = client.post(f"/api/v1/admin/ai-models/{model.id}/test", headers=headers)
    assert denied.status_code == 400 and denied.json()["error"]["code"] == "OUTBOUND_HOST_DENIED"
    assert client.post("/api/v1/admin/ai-models/987654/test", headers=headers).status_code == 404


def _tenant_who(actor: str, tenant: str = "t1") -> Principal:
    return Principal(actor_type="user", actor_id=actor, role="viewer", tenant_id=tenant)


def _tenant_policy(s: Session, tenant: str, model: AiModel, *, quota: int | None) -> None:
    s.add(
        AiTenantPolicy(
            tenant_id=tenant, enabled=True, model_ids=[model.id], daily_token_quota=quota
        )
    )
    s.commit()


def _used(s: Session, tenant: str, actor: str, tokens: int) -> None:
    ai_usage.record(
        s,
        tenant_id=tenant,
        actor_id=actor,
        model="m",
        input_tokens=tokens,
        cache_read_tokens=0,
        cache_write_tokens=0,
        output_tokens=0,
        estimated=False,
    )
    s.commit()


def _prepare(s: Session, who: Principal) -> llm_gateway._Plan:
    return llm_gateway._prepare(who, {"messages": []}, lambda: nullcontext(s))


def test_tenant_cap_counts_everyone_in_the_tenant(db):
    model = _configure(db)
    _tenant_policy(db, "t1", model, quota=100)
    _tenant_policy(db, "t2", model, quota=100)
    _used(db, "t1", "gw-a1", 60)
    _used(db, "t1", "gw-a2", 40)
    with pytest.raises(RateLimitedError, match="本租户"):
        _prepare(db, _tenant_who("gw-a3"))
    assert _prepare(db, _tenant_who("gw-a3", "t2"))


def test_just_under_the_tenant_cap_still_passes(db):
    model = _configure(db)
    _tenant_policy(db, "t1", model, quota=100)
    _used(db, "t1", "gw-a1", 99)
    assert _prepare(db, _tenant_who("gw-a2"))


def test_default_tenant_has_no_tenant_cap(db):
    model = _configure(db)

    _tenant_policy(db, "default", model, quota=1)
    _used(db, "default", ACTOR, 10**9)
    assert _prepare(db, _tenant_who(ACTOR, "default"))


def test_null_cap_means_unlimited(db):
    model = _configure(db)
    _tenant_policy(db, "t1", model, quota=None)
    _used(db, "t1", "gw-a1", 10**9)
    assert _prepare(db, _tenant_who("gw-a2"))


def test_person_quota_still_applies_inside_a_tenant(db):
    model = _configure(db, quota=10)
    _tenant_policy(db, "t1", model, quota=10**6)
    _used(db, "t1", "gw-a1", 10)
    with pytest.raises(RateLimitedError, match="今日额度"):
        _prepare(db, _tenant_who("gw-a1"))
    assert _prepare(db, _tenant_who("gw-a2"))


def test_not_enabled_tenant_is_refused_before_anything_else(db):
    _configure(db)
    with pytest.raises(ForbiddenError):
        _prepare(db, _tenant_who("gw-a1", "t9"))


GATEWAY_ROUTES = (
    ("GET", "/api/v1/ai/llm/models", None),
    ("GET", "/api/v1/ai/llm/info", None),
    ("POST", PATH, BODY),
)


def test_tenant_not_enabled_is_403_on_every_gateway_route(db):
    _configure(db)
    _upstream(_sse_response)
    client, headers = _client_and_headers(tenant="t1")
    for method, path, body in GATEWAY_ROUTES:
        response = client.request(method, path, json=body, headers=headers)
        assert response.status_code == 403, (path, response.text)
        assert ai_agent.TENANT_NOT_ENABLED in response.text, (path, response.text)

    assert db.scalars(select(AiUsageDaily).where(AiUsageDaily.tenant_id == "t1")).all() == []

    client, headers = _client_and_headers()
    assert client.get("/api/v1/ai/llm/models", headers=headers).status_code == 200


def test_tenant_cannot_use_a_model_outside_its_list(db):
    first = _configure(db)
    second = _second_provider(db)
    _tenant_policy(db, "t1", first, quota=None)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers(tenant="t1")
    outside = client.post(PATH, json={**BODY, "model": str(second.id)}, headers=headers)
    assert outside.status_code == 403
    assert seen == []

    inside = client.post(PATH, json={**BODY, "model": "default"}, headers=headers)
    assert inside.status_code == 200
    assert seen[0]["body"]["model"] == "m" and seen[0]["url"].startswith("https://llm.example.com")
    listed = client.get("/api/v1/ai/llm/models", headers=headers).json()
    assert [m["id"] for m in listed] == [str(first.id)]


def test_tenant_usage_is_recorded_under_its_tenant_and_counts_toward_its_cap(db):
    model = _configure(db)
    _tenant_policy(db, "t1", model, quota=18)
    _tenant_policy(db, "t2", model, quota=None)
    _upstream(_sse_response)
    client, headers = _client_and_headers(tenant="t1")
    assert client.post(PATH, json=BODY, headers=headers).status_code == 200
    db.expire_all()
    row = db.scalars(select(AiUsageDaily).where(AiUsageDaily.tenant_id == "t1")).one()
    assert (row.actor_id, row.input_tokens, row.output_tokens) == (ACTOR, 11, 7)
    again = client.post(PATH, json=BODY, headers=headers)
    assert again.status_code == 429 and again.json()["error"]["code"] == "RATE_LIMITED"
    assert "本租户" in again.text
    assert again.json()["error"]["params"]["reason"] == "llm_quota_tenant"
    assert again.headers["x-should-retry"] == "false"

    other, other_headers = _client_and_headers(tenant="t2")
    assert other.post(PATH, json=BODY, headers=other_headers).status_code == 200
    default, default_headers = _client_and_headers()
    assert default.post(PATH, json=BODY, headers=default_headers).status_code == 200


UPSTREAM_400 = (
    '{"error": {"message": "Invalid schema for function code_example: strict mode requires '
    "all properties to be required; key sk-" + "a" * 30 + '"}}'
)


def test_upstream_4xx_is_a_4xx_with_the_reason_logged_but_not_returned(db, caplog):
    _configure(db)
    _upstream(lambda r: httpx.Response(400, text=UPSTREAM_400))
    client, headers = _client_and_headers()
    with caplog.at_level("WARNING"):
        response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 400, response.text
    assert response.json()["error"]["code"] == "UPSTREAM_REJECTED"
    assert "strict" not in response.text, "上游正文不外传"
    logged = "\n".join(r.getMessage() for r in caplog.records)
    assert "400" in logged and "strict mode requires" in logged, "原因进平台日志，运维看得到"
    assert "sk-aaaa" not in logged, "日志里的原因先脱敏"


def test_upstream_rate_limit_stays_429_and_5xx_stays_502(db):
    _configure(db)
    client, headers = _client_and_headers()
    _upstream(lambda r: httpx.Response(429, text="slow down"))
    limited = client.post(PATH, json=BODY, headers=headers)
    assert limited.status_code == 429 and "x-should-retry" not in limited.headers
    _upstream(lambda r: httpx.Response(503, text="overloaded"))
    assert client.post(PATH, json=BODY, headers=headers).status_code == 502


def test_upstream_context_overflow_is_a_413_so_the_assistant_can_compact_and_retry(db):
    _configure(db)
    client, headers = _client_and_headers()
    for body in (
        '{"error": {"code": "context_length_exceeded", '
        '"message": "This model maximum context length is 65536 tokens"}}',
        '{"error": {"message": "Input is too long for requested model."}}',
    ):
        _upstream(lambda r, body=body: httpx.Response(400, text=body))
        response = client.post(PATH, json=BODY, headers=headers)
        assert response.status_code == 413, response.text
        assert response.json()["error"]["code"] == "CONTEXT_TOO_LONG"


def test_gateway_applies_the_models_compat_settings(db):
    from contracts.ai_agent import AiModelCompat

    _configure(
        db,
        compat=AiModelCompat(
            strict=False,
            parallel_tool_calls=False,
            tool_choice_required=False,
            max_tokens_field="max_completion_tokens",
        ),
    )
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    body = {
        **BODY,
        "tools": [
            {"type": "function", "function": {"name": "f", "parameters": {}, "strict": True}}
        ],
        "tool_choice": "required",
        "parallel_tool_calls": True,
        "max_tokens": 100,
    }
    assert client.post(PATH, json=body, headers=headers).status_code == 200
    sent = seen[0]["body"]
    assert "strict" not in sent["tools"][0]["function"]
    assert "parallel_tool_calls" not in sent and sent["tool_choice"] == "auto"
    assert sent["max_completion_tokens"] == 100 and "max_tokens" not in sent


def test_default_compat_keeps_requests_as_they_were_except_strict(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    body = {
        **BODY,
        "tools": [
            {"type": "function", "function": {"name": "f", "parameters": {}, "strict": True}}
        ],
        "tool_choice": "required",
        "parallel_tool_calls": False,
    }
    client.post(PATH, json=body, headers=headers)
    sent = seen[0]["body"]

    assert "strict" not in sent["tools"][0]["function"]
    assert sent["tool_choice"] == "required" and sent["parallel_tool_calls"] is False
    assert "max_tokens" in sent


def test_model_checkup_reports_each_item(db):
    model = _configure(db)

    def upstream(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if body.get("tools"):
            return httpx.Response(400, text="tools are not supported")
        if body.get("stream"):
            return httpx.Response(
                200, headers={"content-type": "text/event-stream"}, text="data: [DONE]\n\n"
            )
        return httpx.Response(200, json={"choices": []})

    _upstream(upstream)
    client, headers = _client_and_headers(role="admin")
    result = client.post(f"/api/v1/admin/ai-models/{model.id}/test", headers=headers).json()
    assert result["ok"] is False
    checks = {c["name"]: c for c in result["checks"]}
    assert set(checks) == {"basic", "tools", "stream"}
    assert checks["basic"]["ok"] and checks["stream"]["ok"] and not checks["tools"]["ok"]
    assert "400" in checks["tools"]["message"] and "not supported" not in checks["tools"]["message"]


def test_price_round_trips_as_decimal_strings_and_reaches_the_choices(db):
    from contracts.ai_agent import AiModelPrice

    model = _configure(db, price=AiModelPrice(input="2.50", output="10.000001", currency="CNY"))
    out = ai_agent.to_model_out(db.get(AiModel, model.id)).model_dump(mode="json")
    assert out["price"] == {"input": "2.50", "output": "10.000001", "currency": "CNY"}
    client, headers = _client_and_headers()
    [choice] = client.get("/api/v1/ai/llm/models", headers=headers).json()
    assert choice["price"] == {"input": "2.50", "output": "10.000001", "currency": "CNY"}


def test_models_without_a_price_say_so(db):
    _configure(db)
    client, headers = _client_and_headers()
    [choice] = client.get("/api/v1/ai/llm/models", headers=headers).json()
    assert choice["price"] is None


def _thinking():
    from contracts.ai_agent import AiModelThinking

    return AiModelThinking(
        levels=[
            {"id": "low", "label": "低", "params": {"reasoning_effort": "low"}},
            {"id": "high", "label": "高", "params": {"reasoning_effort": "high"}},
        ],
        default="low",
    )


def test_thinking_level_params_are_merged(db):
    _configure(db, thinking=_thinking())
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    assert client.post(PATH, json={**BODY, "thinking": "high"}, headers=headers).status_code == 200
    sent = seen[0]["body"]
    assert sent["reasoning_effort"] == "high" and "thinking" not in sent


def test_default_level_applies_when_none_requested(db):
    _configure(db, thinking=_thinking())
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json=BODY, headers=headers)
    assert seen[0]["body"]["reasoning_effort"] == "low"


def test_unknown_thinking_level_is_400(db):
    _configure(db, thinking=_thinking())
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(PATH, json={**BODY, "thinking": "max"}, headers=headers)
    assert response.status_code == 400 and seen == []


def test_thinking_is_dropped_for_models_without_levels(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json={**BODY, "thinking": "high"}, headers=headers)
    assert "thinking" not in seen[0]["body"] and "reasoning_effort" not in seen[0]["body"]


def test_thinking_levels_reach_the_choices_and_bad_configs_are_rejected(db):
    import pydantic

    from contracts.ai_agent import AiModelThinking

    _configure(db, thinking=_thinking())
    client, headers = _client_and_headers()
    [choice] = client.get("/api/v1/ai/llm/models", headers=headers).json()
    assert choice["thinking"] == [{"id": "low", "label": "低"}, {"id": "high", "label": "高"}]
    assert choice["thinking_default"] == "low"
    for bad in (
        {"levels": [{"id": "a", "label": "A", "params": {}}], "default": "b"},
        {
            "levels": [
                {"id": "a", "label": "A", "params": {}},
                {"id": "a", "label": "B", "params": {}},
            ]
        },
        {"levels": [{"id": "a", "label": "A", "params": {"model": "gpt-other"}}]},
    ):
        with pytest.raises(pydantic.ValidationError):
            AiModelThinking(**bad)


def _image_body(url: str = "data:image/png;base64,AAAA") -> dict:
    return {
        **BODY,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "这张图里是什么"},
                    {"type": "image_url", "image_url": {"url": url}},
                ],
            }
        ],
    }


def test_input_modalities_round_trip_and_reach_the_choices(db):
    model = _configure(db, input_modalities=["text", "image"])
    out = ai_agent.to_model_out(db.get(AiModel, model.id)).model_dump(mode="json")
    assert out["input_modalities"] == ["text", "image"]
    client, headers = _client_and_headers()
    [choice] = client.get("/api/v1/ai/llm/models", headers=headers).json()
    assert choice["input_modalities"] == ["text", "image"]


def test_input_modalities_default_to_text_only(db):
    _configure(db)
    client, headers = _client_and_headers()
    [choice] = client.get("/api/v1/ai/llm/models", headers=headers).json()
    assert choice["input_modalities"] == ["text"]


def test_image_block_to_a_text_only_model_is_400_and_not_forwarded(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(PATH, json=_image_body(), headers=headers)
    assert response.status_code == 400 and "不能识图" in response.text
    assert seen == []


def test_image_block_is_forwarded_verbatim_to_a_vision_model(db):
    _configure(db, input_modalities=["text", "image"])
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    assert client.post(PATH, json=_image_body(), headers=headers).status_code == 200
    assert seen[0]["body"]["messages"] == _image_body()["messages"]


def test_text_only_requests_still_reach_a_text_only_model(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    assert client.post(PATH, json=BODY, headers=headers).status_code == 200
    assert len(seen) == 1


def test_estimated_input_chars_do_not_count_base64_image_bytes(db):
    _configure(db, input_modalities=["text", "image"])
    big = "data:image/png;base64," + "A" * 1_000_000
    plan = llm_gateway._prepare(
        Principal(actor_type="user", actor_id=ACTOR, role="viewer", tenant_id="default"),
        _image_body(big),
        lambda: nullcontext(db),
    )
    assert plan.input_chars < 10_000

    assert plan.body["messages"][0]["content"][1]["image_url"]["url"] == big


CLAUDE = "/api/v1/ai/llm/v1/messages"
CLAUDE_COUNT = "/api/v1/ai/llm/v1/messages/count_tokens"
CLAUDE_BODY = {
    "model": "default",
    "max_tokens": 100,
    "stream": True,
    "system": "你是助手",
    "messages": [{"role": "user", "content": "你好"}],
}


def _events(text: str) -> list[tuple[str, dict]]:
    out = []
    for frame in text.strip().split("\n\n"):
        event, data = frame.split("\n", 1)
        out.append((event.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return out


def _claude_error(response, status: int, kind: str) -> None:
    assert response.status_code == status, response.text
    body = response.json()
    assert body["type"] == "error" and body["error"]["type"] == kind, body
    assert body["error"]["message"]


def test_claude_stream_round_trip_records_usage(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(CLAUDE, json=CLAUDE_BODY, headers=headers)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert response.headers["cache-control"] == "no-cache, no-transform"
    assert response.headers["x-accel-buffering"] == "no"
    events = _events(response.text)
    assert [n for n, _ in events] == [
        "message_start",
        "ping",
        "content_block_start",
        "content_block_delta",
        "content_block_delta",
        "content_block_stop",
        "message_delta",
        "message_stop",
    ]
    assert "".join(d["delta"]["text"] for n, d in events if n == "content_block_delta") == "你好"
    assert events[0][1]["message"]["model"] == "default"
    assert events[-2][1]["usage"]["input_tokens"] == 11
    assert events[-2][1]["usage"]["output_tokens"] == 7

    sent = seen[0]["body"]
    assert seen[0]["url"].endswith("/chat/completions")
    assert sent["model"] == "m" and sent["stream_options"]["include_usage"] is True
    assert sent["messages"] == [
        {"role": "system", "content": "你是助手"},
        {"role": "user", "content": "你好"},
    ]
    row = _usage(db)
    assert (row.requests, row.input_tokens, row.output_tokens, row.estimated_requests) == (
        1,
        11,
        7,
        0,
    )


def test_claude_non_stream_round_trip_records_usage(db):
    _configure(db)
    payload = {
        "id": "x1",
        "choices": [
            {
                "finish_reason": "tool_calls",
                "message": {
                    "role": "assistant",
                    "content": "查一下",
                    "tool_calls": [
                        {"id": "c1", "function": {"name": "q", "arguments": '{"a": 1}'}}
                    ],
                },
            }
        ],
        "usage": {"prompt_tokens": 5, "completion_tokens": 2},
    }
    _upstream(lambda r: httpx.Response(200, json=payload))
    client, headers = _client_and_headers()
    response = client.post(CLAUDE, json={**CLAUDE_BODY, "stream": False}, headers=headers)
    assert response.status_code == 200
    got = response.json()
    assert got["type"] == "message" and got["model"] == "default"
    assert got["content"] == [
        {"type": "text", "text": "查一下"},
        {"type": "tool_use", "id": "c1", "name": "q", "input": {"a": 1}},
    ]
    assert got["stop_reason"] == "tool_use"
    assert got["usage"]["input_tokens"] == 5 and got["usage"]["output_tokens"] == 2
    assert (_usage(db).input_tokens, _usage(db).output_tokens) == (5, 2)


def test_claude_accepts_x_api_key(db):
    _configure(db)
    _upstream(_sse_response)
    client, headers = _client_and_headers()
    token = headers["Authorization"].removeprefix("Bearer ")
    response = client.post(CLAUDE, json=CLAUDE_BODY, headers={"x-api-key": token})
    assert response.status_code == 200
    assert _usage(db).requests == 1


def test_claude_without_login_is_401_in_anthropic_shape(db):
    from apps.api.main import create_app

    client = TestClient(create_app())
    for path in (CLAUDE, CLAUDE_COUNT):
        _claude_error(client.post(path, json=CLAUDE_BODY), 401, "authentication_error")
        _claude_error(
            client.post(path, json=CLAUDE_BODY, headers={"x-api-key": "not-a-token"}),
            401,
            "authentication_error",
        )


def test_claude_unknown_model_is_400_in_anthropic_shape_and_not_forwarded(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(
        CLAUDE, json={**CLAUDE_BODY, "model": "claude-haiku-4-5"}, headers=headers
    )
    _claude_error(response, 400, "invalid_request_error")
    assert seen == []


def test_claude_malformed_request_is_400_in_anthropic_shape(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(CLAUDE, json={**CLAUDE_BODY, "messages": "hi"}, headers=headers)
    _claude_error(response, 400, "invalid_request_error")
    response = client.post(CLAUDE, content=b"not json", headers=headers)
    _claude_error(response, 400, "invalid_request_error")
    assert seen == []


def test_claude_upstream_failures_keep_their_status_in_anthropic_shape(db):
    _configure(db)
    client, headers = _client_and_headers()
    _upstream(lambda r: httpx.Response(503, text="boom"))
    response = client.post(CLAUDE, json=CLAUDE_BODY, headers=headers)
    _claude_error(response, 502, "api_error")
    assert "boom" not in response.text
    _upstream(lambda r: httpx.Response(429, text="slow down"))
    _claude_error(client.post(CLAUDE, json=CLAUDE_BODY, headers=headers), 429, "rate_limit_error")


class _BreaksMidway(httpx.AsyncByteStream):
    async def __aiter__(self):
        yield SSE[0]
        raise httpx.ReadError("connection reset")


def test_claude_stream_failure_after_output_ends_with_an_error_event(db):
    _configure(db)
    _upstream(
        lambda r: httpx.Response(
            200, headers={"content-type": "text/event-stream"}, stream=_BreaksMidway()
        )
    )
    client, headers = _client_and_headers()
    response = client.post(CLAUDE, json=CLAUDE_BODY, headers=headers)
    assert response.status_code == 200
    events = _events(response.text)
    assert events[0][0] == "message_start"
    assert events[-1] == (
        "error",
        {"type": "error", "error": {"type": "api_error", "message": "AI 服务调用失败"}},
    )
    assert _usage(db).requests == 1


async def test_claude_usage_recorded_when_consumer_stops_early(db):
    from db.session import session_scope

    _configure(db)
    _upstream(_sse_response)
    principal = Principal(actor_type="user", actor_id=ACTOR, role="viewer", tenant_id="default")
    gen = llm_gateway.stream_messages(principal, CLAUDE_BODY, session_factory=session_scope)
    await gen.__anext__()
    await gen.aclose()
    assert _usage(db).requests == 1


def test_claude_count_tokens_does_not_call_upstream_or_record_usage(db):
    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers()
    response = client.post(CLAUDE_COUNT, json=CLAUDE_BODY, headers=headers)
    assert response.status_code == 200
    assert response.json()["input_tokens"] > 0
    assert seen == []
    db.expire_all()
    assert db.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == ACTOR)).first() is None


def test_claude_routes_refuse_a_tenant_that_is_not_enabled(db):

    _configure(db)
    seen: list = []
    _upstream(_sse_response, seen)
    client, headers = _client_and_headers(tenant="t1")
    for path in (CLAUDE, CLAUDE_COUNT):
        response = client.post(path, json=CLAUDE_BODY, headers=headers)
        _claude_error(response, 403, "permission_error")
        assert ai_agent.TENANT_NOT_ENABLED in response.text, (path, response.text)
    assert seen == []
    assert db.scalars(select(AiUsageDaily).where(AiUsageDaily.tenant_id == "t1")).all() == []


def _configure_claude(
    s: Session,
    *,
    base_url: str = "https://llm.example.com/anthropic",
    quota: int | None = None,
    **model_kw,
) -> AiModel:

    provider = ai_agent.create_provider(
        s,
        AiProviderSave(name="claude-p", base_url=base_url, api_key=KEY, api_format="anthropic"),
        actor="admin",
    )
    model = ai_agent.add_model(s, provider.id, AiModelSave(model="m", **model_kw), actor="admin")
    ai_agent.save_settings(
        s, AiGatewaySettingsSave(default_model_id=model.id, daily_token_quota=quota), actor="admin"
    )
    s.commit()
    return model


def _a(event: str, data: dict) -> bytes:
    payload = json.dumps({"type": event, **data}, ensure_ascii=False)
    return f"event: {event}\ndata: {payload}\n\n".encode()


ANTHROPIC_SSE = [
    _a(
        "message_start",
        {
            "message": {
                "id": "msg_1",
                "type": "message",
                "role": "assistant",
                "model": "m",
                "content": [],
                "usage": {
                    "input_tokens": 10,
                    "cache_read_input_tokens": 4,
                    "cache_creation_input_tokens": 2,
                    "output_tokens": 1,
                },
            }
        },
    ),
    _a("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
    _a("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "你"}}),
    _a("content_block_delta", {"index": 0, "delta": {"type": "text_delta", "text": "好"}}),
    _a("content_block_stop", {"index": 0}),
    _a("message_delta", {"delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 9}}),
    _a("message_stop", {}),
]
ANTHROPIC_MESSAGE = {
    "id": "msg_2",
    "type": "message",
    "role": "assistant",
    "model": "m",
    "content": [{"type": "text", "text": "好"}],
    "stop_reason": "end_turn",
    "usage": {"input_tokens": 5, "cache_read_input_tokens": 3, "output_tokens": 2},
}


def _claude_sse(_request: httpx.Request) -> httpx.Response:
    return httpx.Response(
        200, headers={"content-type": "text/event-stream"}, stream=Chunks(ANTHROPIC_SSE)
    )


def _row_tokens(row: AiUsageDaily) -> tuple:
    return (
        row.input_tokens,
        row.cache_read_tokens,
        row.cache_write_tokens,
        row.output_tokens,
        row.estimated_requests,
    )


def test_chat_entry_to_claude_upstream_stream_converts_both_ways_and_records_usage(db):
    _configure_claude(db)
    seen: list = []
    _upstream(_claude_sse, seen)
    client, headers = _client_and_headers()
    body = {
        **BODY,
        "messages": [
            {"role": "system", "content": "你是助手"},
            {"role": "user", "content": "你好"},
            {"role": "assistant", "content": "嗯", "reasoning_content": "想过了"},
            {"role": "user", "content": "再说"},
        ],
    }
    response = client.post(PATH, json=body, headers=headers)
    assert response.status_code == 200, response.text

    assert seen[0]["url"] == "https://llm.example.com/anthropic/v1/messages"
    sent_headers = seen[0]["headers"]
    assert sent_headers["x-api-key"] == KEY
    assert sent_headers["anthropic-version"] == "2023-06-01"
    assert sent_headers["authorization"] == f"Bearer {KEY}"
    sent = seen[0]["body"]
    assert sent["model"] == "m" and sent["max_tokens"] == 8192 and sent["stream"] is True
    assert sent["system"] == "你是助手"
    assert "stream_options" not in sent
    assert "想过了" not in json.dumps(sent, ensure_ascii=False)

    chunks = [
        json.loads(line.removeprefix("data: "))
        for line in response.text.split("\n")
        if line.startswith("data: ") and line != "data: [DONE]"
    ]
    text = "".join(c["choices"][0]["delta"].get("content") or "" for c in chunks if c["choices"])
    assert text == "你好"
    assert response.text.rstrip().endswith("data: [DONE]")
    assert chunks[-1]["usage"]["prompt_tokens"] == 16
    assert KEY not in response.text

    assert _row_tokens(_usage(db)) == (16, 4, 2, 9, 0)


def test_chat_entry_to_claude_upstream_non_stream(db):
    _configure_claude(db)
    seen: list = []
    _upstream(lambda r: httpx.Response(200, json=ANTHROPIC_MESSAGE), seen)
    client, headers = _client_and_headers()
    response = client.post(PATH, json={**BODY, "stream": False}, headers=headers)
    assert response.status_code == 200, response.text
    got = response.json()
    assert got["object"] == "chat.completion"
    assert got["choices"][0]["message"]["content"] == "好"
    assert got["choices"][0]["finish_reason"] == "stop"
    assert "stream" not in seen[0]["body"] or seen[0]["body"]["stream"] is False
    assert _row_tokens(_usage(db)) == (8, 3, 0, 2, 0)


def test_chat_entry_to_claude_upstream_without_usage_is_estimated(db):
    _configure_claude(db)
    no_usage = [ANTHROPIC_SSE[0].replace(b'"usage"', b'"x_usage"'), *ANTHROPIC_SSE[1:5]]
    _upstream(
        lambda r: httpx.Response(
            200, headers={"content-type": "text/event-stream"}, stream=Chunks(no_usage)
        )
    )
    client, headers = _client_and_headers()
    assert client.post(PATH, json=BODY, headers=headers).status_code == 200
    row = _usage(db)
    assert row.estimated_requests == 1 and row.output_tokens == 1


def test_official_anthropic_address_gets_no_bearer_and_v1_is_not_doubled(db):
    _configure_claude(db, base_url="https://llm.example.com/v1")
    seen: list = []
    _upstream(_claude_sse, seen)
    client, headers = _client_and_headers()
    client.post(PATH, json=BODY, headers=headers)
    assert seen[0]["url"] == "https://llm.example.com/v1/messages"
    url, sent_headers = llm_gateway._anthropic_endpoint("https://api.anthropic.com", "k")
    assert url == "https://api.anthropic.com/v1/messages"
    assert "Authorization" not in sent_headers and sent_headers["x-api-key"] == "k"


def test_chat_entry_to_claude_upstream_errors_keep_the_platform_envelope(db):
    _configure_claude(db)
    client, headers = _client_and_headers()
    _upstream(lambda r: httpx.Response(400, text='{"error":{"message":"bad sk-LEAKLEAK"}}'))
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 400 and response.json()["error"]["code"] == "UPSTREAM_REJECTED"
    assert "LEAK" not in response.text
    _upstream(lambda r: httpx.Response(529, text="overloaded"))
    response = client.post(PATH, json=BODY, headers=headers)
    assert response.status_code == 502 and "error" in response.json()


CLAUDE_PASSTHROUGH = {
    "model": "default",
    "max_tokens": 999_999,
    "stream": True,
    "temperature": 0.9,
    "system": [{"type": "text", "text": "你是助手", "cache_control": {"type": "ephemeral"}}],
    "thinking": {"type": "enabled", "budget_tokens": 2048},
    "messages": [
        {"role": "user", "content": "你好"},
        {
            "role": "assistant",
            "content": [{"type": "thinking", "thinking": "想", "signature": "SIG-原样"}],
        },
        {"role": "user", "content": "再说"},
    ],
    "tools": [{"type": "web_search_20250305", "name": "web_search"}],
}


def test_claude_entry_to_claude_upstream_is_passed_through(db):
    _configure_claude(db, temperature=0.2)
    seen: list = []
    _upstream(_claude_sse, seen)
    client, headers = _client_and_headers()
    response = client.post(
        CLAUDE,
        json=CLAUDE_PASSTHROUGH,
        headers={**headers, "anthropic-beta": "context-management-2025-06-27"},
    )
    assert response.status_code == 200, response.text
    assert response.content == b"".join(ANTHROPIC_SSE)
    assert KEY not in response.text
    assert seen[0]["url"] == "https://llm.example.com/anthropic/v1/messages"
    assert seen[0]["headers"]["x-api-key"] == KEY
    assert seen[0]["headers"]["anthropic-beta"] == "context-management-2025-06-27"

    expected = {**CLAUDE_PASSTHROUGH, "model": "m", "max_tokens": 8192, "temperature": 0.2}
    assert seen[0]["body"] == expected
    assert _row_tokens(_usage(db)) == (16, 4, 2, 9, 0)


def test_claude_entry_to_claude_upstream_non_stream_and_default_max_tokens(db):
    _configure_claude(db)
    seen: list = []
    _upstream(lambda r: httpx.Response(200, json=ANTHROPIC_MESSAGE), seen)
    client, headers = _client_and_headers()
    body = {k: v for k, v in CLAUDE_BODY.items() if k not in ("max_tokens", "stream")}
    response = client.post(CLAUDE, json=body, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == ANTHROPIC_MESSAGE
    assert seen[0]["body"]["max_tokens"] == 8192
    assert "temperature" not in seen[0]["body"]
    assert _row_tokens(_usage(db)) == (8, 3, 0, 2, 0)


def test_claude_entry_to_claude_upstream_refusals_happen_before_the_upstream(db):
    model = _configure_claude(db, quota=10, visibility=AiVisibility(roles=["admin"]))
    seen: list = []
    _upstream(_claude_sse, seen)
    client, headers = _client_and_headers()

    response = client.post(CLAUDE, json={**CLAUDE_BODY, "model": str(model.id)}, headers=headers)
    _claude_error(response, 403, "permission_error")

    db.execute(update(AiModel).values(visibility={"roles": [], "user_ids": []}))
    db.commit()
    _used(db, "default", ACTOR, 10)
    _claude_error(client.post(CLAUDE, json=CLAUDE_BODY, headers=headers), 429, "rate_limit_error")
    assert client.post(PATH, json=BODY, headers=headers).status_code == 429

    client, headers = _client_and_headers(tenant="t1")
    _claude_error(client.post(CLAUDE, json=CLAUDE_BODY, headers=headers), 403, "permission_error")

    client, headers = _client_and_headers()
    db.execute(delete(AiUsageDaily).where(AiUsageDaily.actor_id == ACTOR))
    db.commit()
    image = {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AA"}}
    body = {**CLAUDE_BODY, "messages": [{"role": "user", "content": [image]}]}
    _claude_error(client.post(CLAUDE, json=body, headers=headers), 400, "invalid_request_error")
    assert seen == []


def test_claude_entry_to_claude_upstream_failures_in_anthropic_shape(db):
    _configure_claude(db)
    client, headers = _client_and_headers()
    _upstream(lambda r: httpx.Response(500, text="boom sk-LEAKLEAK"))
    response = client.post(CLAUDE, json=CLAUDE_BODY, headers=headers)
    _claude_error(response, 502, "api_error")
    assert "LEAK" not in response.text
    _upstream(lambda r: httpx.Response(401, text="bad key"))
    _claude_error(
        client.post(CLAUDE, json=CLAUDE_BODY, headers=headers), 400, "invalid_request_error"
    )
    _upstream(lambda r: httpx.Response(429, text="slow"))
    _claude_error(client.post(CLAUDE, json=CLAUDE_BODY, headers=headers), 429, "rate_limit_error")


async def test_claude_passthrough_usage_recorded_when_consumer_stops_early(db):
    from db.session import session_scope

    _configure_claude(db)
    _upstream(_claude_sse)
    principal = Principal(actor_type="user", actor_id=ACTOR, role="viewer", tenant_id="default")
    gen = llm_gateway.stream_messages(principal, CLAUDE_BODY, session_factory=session_scope)
    first = await gen.__anext__()
    assert first == ANTHROPIC_SSE[0]
    await gen.aclose()
    row = _usage(db)
    assert row.requests == 1 and row.input_tokens == 16


def test_model_checkup_for_a_claude_provider_goes_through_the_same_conversion(db):
    model = _configure_claude(db)
    seen: list = []

    def upstream(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content).get("stream"):
            return _claude_sse(request)
        return httpx.Response(200, json=ANTHROPIC_MESSAGE)

    _upstream(upstream, seen)
    client, headers = _client_and_headers(role="admin")
    result = client.post(f"/api/v1/admin/ai-models/{model.id}/test", headers=headers).json()
    assert result["ok"] is True, result
    assert {s["url"] for s in seen} == {"https://llm.example.com/anthropic/v1/messages"}
    assert all(s["headers"]["x-api-key"] == KEY for s in seen)
    tools = next(s["body"] for s in seen if "tools" in s["body"])
    assert tools["tools"][0]["name"] == "ping" and "input_schema" in tools["tools"][0]
    assert tools["tool_choice"] == {"type": "auto"}
    db.expire_all()
    assert db.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == ACTOR)).first() is None


def test_provider_api_format_round_trips_and_defaults_to_openai_chat(db):
    model = _configure(db)
    provider = db.get(AiProvider, model.provider_id)
    assert provider is not None and provider.api_format == "openai_chat"
    out = ai_agent.to_provider_out(provider)
    assert out.api_format == "openai_chat"
    payload = AiProviderSave(name=provider.name, base_url=provider.base_url, api_format="anthropic")
    ai_agent.update_provider(db, provider.id, payload, actor="admin")
    db.commit()
    db.expire_all()
    assert ai_agent.to_provider_out(db.get(AiProvider, provider.id)).api_format == "anthropic"
    client, headers = _client_and_headers(role="admin")
    listed = client.get("/api/v1/admin/ai-providers", headers=headers).json()
    assert [p["api_format"] for p in listed] == ["anthropic"]
    presets = client.get("/api/v1/admin/ai-providers/presets", headers=headers).json()
    deepseek = next(p for p in presets if p["id"] == "deepseek")
    assert deepseek["anthropic_base_url"] == "https://api.deepseek.com/anthropic"
