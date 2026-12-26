from __future__ import annotations

import ipaddress

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from core.settings import get_settings
from db.models import SystemOutboundPolicy
from modules.data_platform import guard
from modules.governance.tokens import issue_token
from tests.editions import MULTI_TENANT

pytestmark = pytest.mark.integration
URL = "/api/v1/admin/ai/outbound-check"


@pytest.fixture
def policy(monkeypatch):
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("93.184.215.14")])
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    with Session(engine) as s:
        s.execute(delete(SystemOutboundPolicy))
        s.add(
            SystemOutboundPolicy(
                id=1,
                site_rules=["db.example.com"],
                ip_rules=["10.1.2.0/24", "2001:db8::/32"],
                updated_by="t",
            )
        )
        s.commit()
        yield s
        s.rollback()
        s.execute(delete(SystemOutboundPolicy))
        s.commit()
    engine.dispose()


def client(role: str = "admin", tenant: str = "default"):
    from apps.api.main import create_app

    token = issue_token(actor_type="user", actor_id="chk", role=role, tenant_id=tenant)
    return TestClient(create_app()), {"Authorization": f"Bearer {token}"}


def test_allowed_host_and_ip_pass(policy):
    c, h = client()
    assert c.post(URL, headers=h, json={"host": "db.example.com", "port": 5432}).status_code == 204
    assert c.post(URL, headers=h, json={"host": "10.1.2.9", "port": 5432}).status_code == 204


def test_hosts_outside_the_policy_are_denied_with_the_usual_error(policy):
    c, h = client()
    for host in ("evil.example.org", "10.9.9.9", "169.254.169.254"):
        denied = c.post(URL, headers=h, json={"host": host, "port": 5432})
        assert denied.status_code == 400, host
        assert denied.json()["error"]["code"] == "OUTBOUND_HOST_DENIED"


def test_ipv6_literals_are_checked_not_crashed(policy):
    c, h = client()

    assert c.post(URL, headers=h, json={"host": "2001:db8::5", "port": 5432}).status_code == 204
    denied = c.post(URL, headers=h, json={"host": "fd00::1", "port": 5432})
    assert denied.status_code == 400 and denied.json()["error"]["code"] == "OUTBOUND_HOST_DENIED"


def test_only_default_tenant_admins_and_valid_ports(policy):
    c, h = client(role="viewer")
    assert c.post(URL, headers=h, json={"host": "db.example.com", "port": 5432}).status_code == 403
    if MULTI_TENANT:
        c, h = client(tenant="other")
        assert (
            c.post(URL, headers=h, json={"host": "db.example.com", "port": 5432}).status_code == 403
        )
    c, h = client()
    for bad in ({"host": "", "port": 5432}, {"host": "db.example.com", "port": 0}):
        assert c.post(URL, headers=h, json=bad).status_code == 422
    assert c.post(URL, json={"host": "db.example.com", "port": 5432}).status_code == 401
