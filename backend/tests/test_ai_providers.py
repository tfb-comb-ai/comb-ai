from __future__ import annotations

import ipaddress
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.ai_agent import (
    AiGatewaySettingsSave,
    AiModelSave,
    AiProviderSave,
    AiVisibility,
)
from contracts.errors import AppError, InvalidRequestError, NotFoundError
from core.crypto import get_cipher
from core.settings import get_settings
from db.models import AiModel, AiProvider, AuditLog, SystemAiProvider, SystemOutboundPolicy
from modules.data_platform import guard
from modules.governance import ai_agent
from modules.governance.tokens import Principal, issue_token
from tests.downgrades import downgrade

pytestmark = pytest.mark.integration
KEY = "sk-secret-key-value"


def _who(actor_id: str = "u1", role: str = "viewer", tenant: str = "default") -> Principal:
    return Principal(actor_type="user", actor_id=actor_id, role=role, tenant_id=tenant)


def _wipe(s: Session) -> None:
    from db.models import AiTenantPolicy

    s.execute(delete(AiTenantPolicy))
    s.execute(delete(AiModel))
    s.execute(delete(AiProvider))
    s.execute(delete(SystemAiProvider))
    s.execute(delete(SystemOutboundPolicy))


@pytest.fixture
def session(monkeypatch):

    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("93.184.215.14")])
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    with Session(engine) as s:
        _wipe(s)
        s.add(
            SystemOutboundPolicy(
                id=1,
                site_rules=["llm.example.com", "llm2.example.com"],
                ip_rules=[],
                updated_by="t",
            )
        )
        s.commit()
        yield s
        s.rollback()
        _wipe(s)
        s.commit()
    engine.dispose()


def _provider(session, name="主服务商", host="llm.example.com", **kw) -> AiProvider:
    row = ai_agent.create_provider(
        session,
        AiProviderSave(name=name, base_url=f"https://{host}/v1", api_key=KEY, **kw),
        actor="admin",
    )
    session.commit()
    return row


def _model(session, provider, model="m", **kw) -> AiModel:
    row = ai_agent.add_model(session, provider.id, AiModelSave(model=model, **kw), actor="admin")
    session.commit()
    return row


def _client() -> tuple[TestClient, dict[str, str]]:
    from apps.api.main import create_app

    token = issue_token(
        actor_type="user", actor_id="provider-admin", role="admin", tenant_id="default"
    )
    return TestClient(create_app()), {"Authorization": f"Bearer {token}"}


def test_服务商地址要过出站策略(session) -> None:
    with pytest.raises(AppError):
        ai_agent.create_provider(
            session,
            AiProviderSave(name="x", base_url="https://evil.example.org/v1", api_key=KEY),
            actor="admin",
        )
    provider = _provider(session)
    with pytest.raises(AppError):
        ai_agent.update_provider(
            session,
            provider.id,
            AiProviderSave(name="x", base_url="https://evil.example.org/v1"),
            actor="admin",
        )


def test_密钥加密存储_读接口不返回_留空保持原密钥(session) -> None:
    provider = _provider(session)
    assert KEY not in provider.api_key_enc and provider.api_key_enc
    out = ai_agent.to_provider_out(provider)
    assert out.has_key and KEY not in out.model_dump_json()
    before = provider.api_key_enc
    ai_agent.update_provider(
        session,
        provider.id,
        AiProviderSave(name="改了名", base_url="https://llm.example.com/v1"),
        actor="a",
    )
    session.commit()
    session.refresh(provider)
    assert provider.name == "改了名" and provider.api_key_enc == before


def test_换接入地址后自动模型必须重新确认_手动配置保留(session) -> None:
    provider = _provider(session)
    automatic = _model(session, provider, model="automatic")
    automatic.limits_mode, automatic.limits_source = "auto", "models.dev / old-plan"
    manual = _model(session, provider, model="manual")
    ai_agent.update_provider(
        session,
        provider.id,
        AiProviderSave(
            name=provider.name,
            base_url="https://llm.example.com/coding/v1",
        ),
        actor="admin",
    )
    assert not automatic.enabled and automatic.limits_source == ""
    assert manual.enabled and manual.limits_mode == "manual"
    assert not ai_agent.visible_models(session, _who()) or all(
        r.model.id != automatic.id for r in ai_agent.visible_models(session, _who())
    )


def test_服务商名字不能重复(session) -> None:
    _provider(session, name="A")
    with pytest.raises(InvalidRequestError):
        _provider(session, name="A", host="llm2.example.com")


def test_换服务商域名不能将原密钥发送给另一个服务商(session) -> None:
    provider = _provider(session)
    before = provider.api_key_enc
    with pytest.raises(InvalidRequestError, match="重新填写 API Key"):
        ai_agent.update_provider(
            session,
            provider.id,
            AiProviderSave(name="新服务商", base_url="https://llm2.example.com/v1"),
            actor="admin",
        )
    assert provider.base_url == "https://llm.example.com/v1" and provider.api_key_enc == before
    ai_agent.update_provider(
        session,
        provider.id,
        AiProviderSave(name="新服务商", base_url="https://llm2.example.com/v1", api_key="new-key"),
        actor="admin",
    )
    from core.crypto import get_cipher

    assert get_cipher().decrypt(provider.api_key_enc) == "new-key"


def test_同一服务商下上游模型名不能重复(session) -> None:
    provider = _provider(session)
    _model(session, provider, model="gpt")
    with pytest.raises(InvalidRequestError):
        _model(session, provider, model="gpt")
    other = _provider(session, name="B", host="llm2.example.com")
    _model(session, other, model="gpt")


def test_模型显示名缺省取上游模型名(session) -> None:
    provider = _provider(session)
    assert _model(session, provider, model="gpt-x").label == "gpt-x"
    assert _model(session, provider, model="gpt-y", label="快").label == "快"


def test_newapi_发现型号供应商与原始额度_自动匹配大模型规格(session, monkeypatch) -> None:
    from modules.governance import ai_catalog

    provider = ai_agent.create_provider(
        session,
        AiProviderSave(
            name="New API", base_url="https://llm.example.com", api_key=KEY, kind="newapi"
        ),
        actor="a",
    )
    session.commit()
    assert provider.base_url == "https://llm.example.com/v1"
    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    calls = []

    def fetch(s, url, headers):
        calls.append((url, headers))
        if url.endswith("/models"):
            return {"data": [{"id": "deepseek-flash"}, {"id": "private-unknown"}]}
        if url.endswith("/pricing"):
            assert not headers
            return {
                "vendors": [{"id": 7, "name": "DeepSeek"}],
                "data": [{"model_name": "deepseek-flash", "vendor_id": 7}],
            }
        return {
            "code": True,
            "data": {
                "total_granted": 9007199254740993,
                "total_used": 1,
                "total_available": 9007199254740992,
                "unlimited_quota": False,
            },
        }

    monkeypatch.setattr(ai_catalog, "_get_json", fetch)
    result = ai_agent.discover_provider(session, provider.id)
    assert result.models[0].provider == "DeepSeek"
    assert result.models[0].max_output_tokens == 393216
    assert result.models[1].context_window is None
    assert result.usage.total_granted == "9007199254740993"
    assert KEY not in result.model_dump_json()
    row = ai_agent.add_model(
        session, provider.id, AiModelSave(model="deepseek-flash", limits_mode="auto"), actor="a"
    )
    assert (row.context_window, row.max_output_tokens) == (1048576, 393216)
    assert row.limits_mode == "auto" and "deepseek" in row.limits_source
    with pytest.raises(InvalidRequestError, match="规格未确认"):
        ai_agent.add_model(
            session,
            provider.id,
            AiModelSave(model="private-unknown", limits_mode="auto"),
            actor="a",
        )


def test_newapi_可选用量失败不影响型号发现(session, monkeypatch) -> None:
    from modules.governance import ai_catalog

    provider = _provider(session, kind="newapi")
    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")

    def fetch(s, url, headers):
        if url.endswith("/models"):
            return {"data": [{"id": "deepseek-flash"}]}
        raise InvalidRequestError("unavailable")

    monkeypatch.setattr(ai_catalog, "_get_json", fetch)
    result = ai_agent.discover_provider(session, provider.id)
    assert len(result.models) == 1 and result.usage is None and len(result.warnings) == 2


def test_同步规格只更新自动模式_保留手动覆盖与可见范围(session, monkeypatch) -> None:
    from modules.governance import ai_catalog

    provider = _provider(session)
    automatic = _model(
        session, provider, model="deepseek-flash", visibility=AiVisibility(user_ids=["u1"])
    )
    automatic.limits_mode = "auto"
    manual = _model(session, provider, model="custom", context_window=64000, max_output_tokens=4096)
    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    monkeypatch.setattr(
        ai_catalog,
        "_get_json",
        lambda *args: {
            "data": [
                {"id": "deepseek-flash", "context_window": 128000, "max_output_tokens": 32000},
                {"id": "custom", "context_window": 128000, "max_output_tokens": 32000},
            ]
        },
    )
    ai_agent.sync_provider(session, provider.id, details=False)
    assert (automatic.context_window, automatic.max_output_tokens) == (128000, 32000)
    assert automatic.visibility == {"roles": [], "user_ids": ["u1"]}
    assert (manual.context_window, manual.max_output_tokens) == (64000, 4096)


def test_服务商离线仍能停用已有自动型号并收窄权限(session, monkeypatch) -> None:
    from modules.governance import ai_catalog

    provider = _provider(session)
    row = _model(session, provider, model="known", context_window=64000, max_output_tokens=4096)
    row.limits_mode, row.limits_source = "auto", "models.dev / lab"
    session.commit()

    def offline(*args, **kwargs):
        raise InvalidRequestError("offline")

    monkeypatch.setattr(ai_catalog, "discover", offline)
    updated = ai_agent.update_model(
        session,
        row.id,
        AiModelSave(
            model="known",
            limits_mode="auto",
            enabled=False,
            visibility=AiVisibility(roles=["admin"]),
            context_window=1_000_000,
            max_output_tokens=500_000,
        ),
        actor="admin",
    )
    assert not updated.enabled and updated.visibility == {"roles": ["admin"], "user_ids": []}
    assert (updated.context_window, updated.max_output_tokens) == (64000, 4096)
    with pytest.raises(InvalidRequestError, match="offline"):
        ai_agent.update_model(
            session, row.id, AiModelSave(model="other", limits_mode="auto"), actor="admin"
        )


def test_发现接口不跟随携带密钥的重定向(session, respx_mock) -> None:
    import httpx

    from modules.governance import ai_catalog

    route = respx_mock.get("https://llm.example.com/v1/models").mock(
        return_value=httpx.Response(302, headers={"Location": "https://evil.example/models"})
    )
    with pytest.raises(InvalidRequestError, match="HTTP 302"):
        ai_catalog._get_json(
            session, "https://llm.example.com/v1/models", {"Authorization": "Bearer " + KEY}
        )
    assert route.called and len(respx_mock.calls) == 1


def test_发现接口不能绕过出站规则(session) -> None:
    from modules.governance import ai_catalog

    with pytest.raises(AppError):
        ai_catalog._get_json(session, "https://evil.example/models", {})


def test_默认模型必须存在且已启用(session) -> None:
    provider = _provider(session)
    off = _model(session, provider, model="off", enabled=False)
    with pytest.raises(InvalidRequestError):
        ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=off.id), actor="a")
    with pytest.raises(NotFoundError):
        ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=999999), actor="a")
    on = _model(session, provider, model="on")
    out = ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=on.id), actor="a")
    assert out.default_model_id == on.id


def test_设置只改给出的字段(session) -> None:
    provider = _provider(session)
    m = _model(session, provider)
    ai_agent.save_settings(
        session,
        AiGatewaySettingsSave(default_model_id=m.id, daily_token_quota=5000),
        actor="a",
    )
    out = ai_agent.save_settings(session, AiGatewaySettingsSave(daily_token_quota=None), actor="a")
    assert out.default_model_id == m.id and out.daily_token_quota is None
    out = ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=None), actor="a")
    assert out.default_model_id is None


def test_删掉默认模型_默认被清掉(session) -> None:
    provider = _provider(session)
    m = _model(session, provider)
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=m.id), actor="a")
    ai_agent.delete_model(session, m.id)
    session.commit()
    assert ai_agent.get_settings(session).default_model_id is None


def test_删掉服务商_模型一起删_默认也清掉(session) -> None:
    provider = _provider(session)
    m = _model(session, provider)
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=m.id), actor="a")
    ai_agent.delete_provider(session, provider.id)
    session.commit()
    assert session.query(AiModel).count() == 0
    assert ai_agent.get_settings(session).default_model_id is None


def test_停用默认模型_默认被清掉(session) -> None:

    provider = _provider(session)
    m = _model(session, provider)
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=m.id), actor="a")
    ai_agent.update_model(session, m.id, AiModelSave(model="m", enabled=False), actor="a")
    session.commit()
    assert ai_agent.get_settings(session).default_model_id is None


def test_可见范围_角色或用户命中即可见_管理员永远可见(session) -> None:
    provider = _provider(session)
    everyone = _model(session, provider, model="all")
    only_admin = _model(session, provider, model="adm", visibility=AiVisibility(roles=["admin"]))
    only_alice = _model(
        session, provider, model="alice", visibility=AiVisibility(user_ids=["alice"])
    )
    both = _model(
        session,
        provider,
        model="both",
        visibility=AiVisibility(roles=["admin"], user_ids=["alice"]),
    )
    assert ai_agent.is_visible(everyone, _who("zed"))
    assert not ai_agent.is_visible(only_admin, _who("zed"))
    assert ai_agent.is_visible(only_alice, _who("alice"))
    assert not ai_agent.is_visible(only_alice, _who("zed"))
    assert ai_agent.is_visible(both, _who("alice"))
    assert not ai_agent.is_visible(both, _who("zed"))
    for m in (only_admin, only_alice, both):
        assert ai_agent.is_visible(m, _who("root", role="admin"))


def test_可见模型只含已启用的服务商和模型_按排序(session) -> None:
    on = _provider(session, name="开", sort_order=2)
    off = _provider(session, name="关", host="llm2.example.com", enabled=False)
    b = _model(session, on, model="b", sort_order=2)
    a = _model(session, on, model="a", sort_order=1)
    _model(session, on, model="停用", enabled=False)
    _model(session, off, model="服务商停用")
    got = [r.model.id for r in ai_agent.visible_models(session, _who())]
    assert got == [a.id, b.id]


def test_解析_缺省走默认模型(session) -> None:
    provider = _provider(session)
    first = _model(session, provider, model="first", sort_order=1)
    second = _model(session, provider, model="second", sort_order=2)

    for requested in (None, "", "default"):
        assert ai_agent.resolve(session, _who(), requested).model.id == first.id
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=second.id), actor="a")
    assert ai_agent.resolve(session, _who(), "default").model.id == second.id
    assert ai_agent.resolve(session, _who(), str(first.id)).model.id == first.id


def test_解析_默认模型对该用户不可见时落到第一个可见的(session) -> None:
    provider = _provider(session)
    hidden = _model(
        session, provider, model="h", sort_order=1, visibility=AiVisibility(roles=["admin"])
    )
    shown = _model(session, provider, model="s", sort_order=2)
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=hidden.id), actor="a")
    assert ai_agent.resolve(session, _who(), None).model.id == shown.id
    assert ai_agent.resolve(session, _who(role="admin"), None).model.id == hidden.id


def test_解析_未知_停用_不可见的id都是错误_不静默回退(session) -> None:
    provider = _provider(session)
    ok = _model(session, provider, model="ok")
    off = _model(session, provider, model="off", enabled=False)
    hidden = _model(session, provider, model="hid", visibility=AiVisibility(roles=["admin"]))
    for requested in ("999999", "abc", str(off.id)):
        with pytest.raises(InvalidRequestError):
            ai_agent.resolve(session, _who(), requested)
    with pytest.raises(AppError) as err:
        ai_agent.resolve(session, _who(), str(hidden.id))
    assert err.value.http_status == 403
    assert ai_agent.resolve(session, _who(), str(ok.id)).provider.id == provider.id


def test_解析_服务商停用或没配密钥_模型不可用(session) -> None:
    provider = _provider(session, enabled=False)
    m = _model(session, provider)
    with pytest.raises(InvalidRequestError):
        ai_agent.resolve(session, _who(), str(m.id))


def test_解析_什么都没配置时提示管理员还没有配置(session) -> None:
    with pytest.raises(InvalidRequestError, match="还没有配置") as err:
        ai_agent.resolve(session, _who(), None)

    assert err.value.params == {"reason": "llm_not_configured"}


def test_解析_没填密钥的服务商不可用(session) -> None:
    provider = ai_agent.create_provider(
        session,
        AiProviderSave(name="没密钥", base_url="https://llm.example.com/v1"),
        actor="admin",
    )
    m = _model(session, provider)
    assert ai_agent.visible_models(session, _who()) == []
    with pytest.raises(InvalidRequestError):
        ai_agent.resolve(session, _who(), str(m.id))


def test_服务商预设只给管理员且可保存预设标识(session) -> None:
    client, headers = _client()
    result = client.get("/api/v1/admin/ai-providers/presets", headers=headers)
    assert result.status_code == 200
    assert {p["id"] for p in result.json()} >= {"deepseek", "moonshot-cn", "volcengine", "zhipu-cn"}
    token = issue_token(actor_type="user", actor_id="viewer", role="viewer", tenant_id="default")
    assert (
        client.get(
            "/api/v1/admin/ai-providers/presets", headers={"Authorization": f"Bearer {token}"}
        ).status_code
        == 403
    )
    created = client.post(
        "/api/v1/admin/ai-providers",
        headers=headers,
        json={
            "name": "预设网关",
            "base_url": "https://llm.example.com/v1",
            "preset_id": "custom",
        },
    )
    assert created.status_code == 201 and created.json()["preset_id"] == "custom"
    session.expire_all()
    assert session.get(AiProvider, created.json()["id"]).preset_id == "custom"


def test_管理接口_增删改查_写审计且不带密钥(session) -> None:
    client, headers = _client()
    created = client.post(
        "/api/v1/admin/ai-providers",
        headers=headers,
        json={"name": "接口建的", "base_url": "https://llm.example.com/v1", "api_key": KEY},
    )
    assert created.status_code == 201, created.text
    pid = created.json()["id"]
    assert KEY not in created.text and created.json()["has_key"] is True
    model = client.post(
        f"/api/v1/admin/ai-providers/{pid}/models",
        headers=headers,
        json={
            "model": "m1",
            "temperature": 0.2,
            "visibility": {"roles": ["admin"], "user_ids": []},
        },
    )
    assert model.status_code == 201, model.text
    mid = model.json()["id"]
    assert model.json()["label"] == "m1" and model.json()["max_output_tokens"] == 8192
    listed = client.get("/api/v1/admin/ai-providers", headers=headers).json()
    assert [p["name"] for p in listed] == ["接口建的"] and listed[0]["models"][0]["id"] == mid
    put = client.put(
        f"/api/v1/admin/ai-models/{mid}",
        headers=headers,
        json={"model": "m1", "label": "快", "max_output_tokens": 2048},
    )
    assert put.json()["label"] == "快" and put.json()["temperature"] is None
    settings = client.put(
        "/api/v1/admin/ai-settings", headers=headers, json={"default_model_id": mid}
    )
    assert settings.json()["default_model_id"] == mid
    assert (
        client.get("/api/v1/admin/ai-settings", headers=headers).json()["default_model_id"] == mid
    )
    assert client.delete(f"/api/v1/admin/ai-models/{mid}", headers=headers).status_code == 204
    assert client.delete(f"/api/v1/admin/ai-providers/{pid}", headers=headers).status_code == 204
    assert client.get("/api/v1/admin/ai-providers", headers=headers).json() == []
    actions = set(
        session.scalars(select(AuditLog.action).where(AuditLog.action.like("ai\\_%", escape="\\")))
    )
    assert {
        "ai_provider.create",
        "ai_model.create",
        "ai_model.update",
        "ai_settings.update",
        "ai_model.delete",
        "ai_provider.delete",
    } <= actions
    details = session.scalars(
        select(AuditLog.detail).where(AuditLog.action == "ai_provider.create")
    )
    assert KEY not in str(list(details))


def test_管理接口_普通用户一律拒绝(session) -> None:
    from apps.api.main import create_app

    token = issue_token(actor_type="user", actor_id="plain", role="viewer", tenant_id="default")
    client, headers = TestClient(create_app()), {"Authorization": f"Bearer {token}"}
    for method, path in (
        ("get", "/api/v1/admin/ai-providers"),
        ("post", "/api/v1/admin/ai-providers"),
        ("get", "/api/v1/admin/ai-settings"),
        ("put", "/api/v1/admin/ai-settings"),
        ("delete", "/api/v1/admin/ai-models/1"),
    ):
        assert getattr(client, method)(path, headers=headers).status_code == 403, path


def test_管理接口_契约边界(session) -> None:
    client, headers = _client()
    pid = client.post(
        "/api/v1/admin/ai-providers",
        headers=headers,
        json={"name": "p", "base_url": "https://llm.example.com/v1", "api_key": KEY},
    ).json()["id"]
    url = f"/api/v1/admin/ai-providers/{pid}/models"
    assert (
        client.post(url, headers=headers, json={"model": "a", "temperature": 3}).status_code == 422
    )
    assert (
        client.post(url, headers=headers, json={"model": "a", "context_window": 10}).status_code
        == 422
    )
    assert (
        client.post(url, headers=headers, json={"model": "a", "max_output_tokens": 0}).status_code
        == 422
    )
    bad_role = {"model": "a", "visibility": {"roles": ["boss"]}}
    assert client.post(url, headers=headers, json=bad_role).status_code == 422
    assert (
        client.post(
            url,
            headers=headers,
            json={"model": "large", "context_window": 1048576, "max_output_tokens": 393216},
        ).status_code
        == 201
    )


@pytest.mark.parametrize(
    "method, path, payload",
    [
        ("post", "/api/v1/ai/chat", {"messages": [{"role": "user", "content": "你好"}]}),
        ("get", "/api/v1/ai/chat", None),
        ("post", "/api/v1/ai/data-app", {"prompt": "做一个页面"}),
        ("get", "/api/v1/admin/ai-provider", None),
    ],
)
def test_旧的助手接口已经下线(session, method, path, payload) -> None:
    client, headers = _client()
    response = getattr(client, method)(
        path, headers=headers, **({"json": payload} if payload is not None else {})
    )
    assert response.status_code in (404, 405)


def test_迁移把旧单行服务商搬成默认服务商加默认模型_降级还原(monkeypatch) -> None:
    import os
    import pathlib

    from alembic import command
    from alembic.config import Config

    root = pathlib.Path(__file__).resolve().parents[1]
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "db/migrations"))
    config.set_main_option("sqlalchemy.url", os.environ["DATABASE_URL"])
    engine = create_engine(os.environ["DATABASE_URL"], poolclass=NullPool)
    try:
        downgrade(config, "0133_ai_llm_gateway")
        with engine.begin() as db:
            db.execute(text("DELETE FROM system_ai_provider"))
            db.execute(
                text(
                    "INSERT INTO system_ai_provider "
                    "(id, base_url, model, api_key_enc, context_window, daily_token_quota, updated_by) "
                    "VALUES (1, 'https://old.example.com/v1', 'old-model', 'ENC', 64000, 777, 'me')"
                )
            )
        command.upgrade(config, "0134_ai_providers_models")
        with engine.begin() as db:
            provider = db.execute(
                text("SELECT id, name, base_url, api_key_enc FROM ai_provider")
            ).one()
            model = db.execute(
                text("SELECT id, model, label, context_window, provider_id FROM ai_model")
            ).one()
            row = db.execute(
                text("SELECT default_model_id, daily_token_quota FROM system_ai_provider")
            ).one()
            columns = {
                r[0]
                for r in db.execute(
                    text(
                        "SELECT column_name FROM information_schema.columns "
                        "WHERE table_name = 'system_ai_provider'"
                    )
                )
            }
        assert (provider.name, provider.base_url, provider.api_key_enc) == (
            "默认服务商",
            "https://old.example.com/v1",
            "ENC",
        )
        assert (model.model, model.label, model.context_window) == ("old-model", "old-model", 64000)
        assert model.provider_id == provider.id
        assert (row.default_model_id, row.daily_token_quota) == (model.id, 777)
        assert not {"base_url", "model", "api_key_enc", "max_steps", "context_window"} & columns
        downgrade(config, "0133_ai_llm_gateway")
        with engine.begin() as db:
            back = db.execute(
                text(
                    "SELECT base_url, model, api_key_enc, context_window, daily_token_quota "
                    "FROM system_ai_provider"
                )
            ).one()
        assert tuple(back) == ("https://old.example.com/v1", "old-model", "ENC", 64000, 777)
    finally:
        with engine.begin() as db:
            db.execute(text("DELETE FROM system_ai_provider"))
        command.upgrade(config, "head")
        engine.dispose()


def _policy(session, tenant: str, model_ids: list[int], *, enabled: bool = True, quota=None):
    from db.models import AiTenantPolicy

    row = AiTenantPolicy(
        tenant_id=tenant, enabled=enabled, model_ids=model_ids, daily_token_quota=quota
    )
    session.add(row)
    session.commit()
    return row


def test_租户没有开通记录_什么都看不到_也解析不了(session) -> None:
    provider = _provider(session)
    _model(session, provider, model="a")
    _model(session, provider, model="b")
    stranger = _who("u9", tenant="t1")
    assert ai_agent.visible_models(session, stranger) == []
    with pytest.raises(AppError) as err:
        ai_agent.resolve(session, stranger, None)
    assert err.value.http_status == 403
    assert ai_agent.TENANT_NOT_ENABLED in err.value.message

    assert len(ai_agent.visible_models(session, _who())) == 2
    assert ai_agent.require_tenant_enabled(session, _who()) is None


def test_开通记录是停用状态_等于没有记录(session) -> None:
    provider = _provider(session)
    m = _model(session, provider)
    _policy(session, "t1", [m.id], enabled=False)
    assert ai_agent.visible_models(session, _who("u9", tenant="t1")) == []
    with pytest.raises(AppError) as err:
        ai_agent.require_tenant_enabled(session, _who("u9", tenant="t1"))
    assert err.value.http_status == 403


def test_开通的租户只看得到名单里的大模型(session) -> None:
    provider = _provider(session)
    a = _model(session, provider, model="a", sort_order=1)
    b = _model(session, provider, model="b", sort_order=2)
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=b.id), actor="a")
    _policy(session, "t1", [a.id])
    who = _who("u9", tenant="t1")
    assert [r.model.id for r in ai_agent.visible_models(session, who)] == [a.id]
    with pytest.raises(AppError) as err:
        ai_agent.resolve(session, who, str(b.id))
    assert err.value.http_status == 403

    assert ai_agent.resolve(session, who, "default").model.id == a.id
    assert ai_agent.resolve(session, who, None).model.id == a.id

    assert ai_agent.resolve(session, _who(), None).model.id == b.id


def test_租户管理员没有看到所有大模型的通行证(session) -> None:
    provider = _provider(session)
    mine = _model(session, provider, model="mine", visibility=AiVisibility(user_ids=["u1"]))
    admin_only = _model(session, provider, model="adm", visibility=AiVisibility(roles=["admin"]))
    _policy(session, "t1", [mine.id, admin_only.id])
    tenant_admin = _who("boss", role="admin", tenant="t1")
    tenant_viewer = _who("u2", tenant="t1")

    assert not ai_agent.is_visible(mine, tenant_admin)
    assert ai_agent.is_visible(mine, _who("root", role="admin"))
    got = [r.model.id for r in ai_agent.visible_models(session, tenant_admin)]
    assert got == [admin_only.id]

    assert [r.model.id for r in ai_agent.visible_models(session, tenant_viewer)] == []


def test_名单里残留已删除的大模型编号不碍事(session) -> None:
    provider = _provider(session)
    m = _model(session, provider)
    _policy(session, "t1", [m.id, 987654])
    who = _who("u9", tenant="t1")
    assert [r.model.id for r in ai_agent.visible_models(session, who)] == [m.id]
    assert ai_agent.resolve(session, who, None).model.id == m.id


def test_模型列表像_cc_switch_一样多试几种(session, respx_mock, monkeypatch) -> None:

    import httpx

    from modules.governance import ai_catalog

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    provider = SimpleNamespace(
        base_url="https://llm.example.com",
        kind="openai",
        api_key_enc=get_cipher().encrypt(KEY),
        preset_id=None,
    )
    respx_mock.get("https://llm.example.com/models").mock(return_value=httpx.Response(404))

    respx_mock.get("https://llm.example.com/v1/models").mock(
        return_value=httpx.Response(307, headers={"Location": "/v1/models/"})
    )

    def by_header(request: httpx.Request) -> httpx.Response:
        if request.headers.get("x-api-key") == KEY:
            return httpx.Response(200, json={"data": [{"id": "gate-model"}]})
        return httpx.Response(401, json={"error": "invalid token"})

    respx_mock.get("https://llm.example.com/v1/models/").mock(side_effect=by_header)
    result = ai_catalog.discover(session, provider, details=False)
    assert [m.model for m in result.models] == ["gate-model"]
    assert any("https://llm.example.com/v1" in w for w in result.warnings), "要提示接口地址补 /v1"


def test_claude_协议的服务商先试_v1_models_和_x_api_key_且不提示补_v1(
    session, respx_mock, monkeypatch
) -> None:

    import httpx

    from modules.governance import ai_catalog

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    provider = SimpleNamespace(
        base_url="https://llm.example.com/anthropic",
        kind="openai",
        api_format="anthropic",
        api_key_enc=get_cipher().encrypt(KEY),
        preset_id=None,
    )
    seen: list[dict[str, str]] = []

    def by_header(request: httpx.Request) -> httpx.Response:
        seen.append(dict(request.headers))
        if request.headers.get("x-api-key") == KEY:
            return httpx.Response(200, json={"data": [{"id": "deepseek-chat", "type": "model"}]})
        return httpx.Response(401)

    respx_mock.get("https://llm.example.com/anthropic/v1/models").mock(side_effect=by_header)
    result = ai_catalog.discover(session, provider, details=False)
    assert [m.model for m in result.models] == ["deepseek-chat"]
    assert len(seen) == 1 and seen[0]["anthropic-version"] == "2023-06-01"
    assert not any("/v1" in w for w in result.warnings)


def test_模型列表都取不到时说出每一次的原因(session, respx_mock, monkeypatch) -> None:
    import httpx

    from modules.governance import ai_catalog

    monkeypatch.setattr(ai_catalog, "refresh", lambda _: "")
    provider = SimpleNamespace(
        base_url="https://llm.example.com/v1",
        kind="openai",
        api_key_enc=get_cipher().encrypt(KEY),
        preset_id=None,
    )
    respx_mock.get("https://llm.example.com/v1/models").mock(
        return_value=httpx.Response(403, text=f"blocked by gateway policy {KEY}")
    )
    with pytest.raises(InvalidRequestError) as denied:
        ai_catalog.discover(session, provider, details=False)
    message = str(denied.value)
    assert "Bearer" in message and "x-api-key" in message and "blocked by gateway policy" in message
    assert KEY not in message, "对方原话里带着密钥也要遮掉"


def test_litellm_网关的上下文长度字段也认() -> None:
    from modules.governance import ai_catalog

    item = {
        "id": "deepseek-pro",
        "owned_by": "openai",
        "max_input_tokens": 1000000,
        "max_output_tokens": 393216,
    }
    found = ai_catalog.metadata("https://dev-llmgate.example/v1", item)
    assert (found.context_window, found.max_output_tokens) == (1000000, 393216)
