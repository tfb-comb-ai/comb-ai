from __future__ import annotations

import hashlib
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from db.models import AuditLog, SystemAnalytics
from db.session import session_scope
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration

ADMIN_URL = "/api/v1/admin/analytics"
PUBLIC_URL = "/api/v1/analytics/config"
UMAMI_ID = "3f1e9a52-6b7c-4d8e-9f01-23456789abcd"


def _headers(role: str = "admin") -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=f"u-{role}", role=role)
    return {"Authorization": f"Bearer {token}"}


def _clear() -> None:
    with session_scope() as session:
        session.execute(delete(SystemAnalytics))


@pytest.fixture
def client() -> Iterator[TestClient]:
    from apps.api.main import create_app

    _clear()
    with TestClient(create_app()) as c:
        yield c
    _clear()


def _full() -> dict:
    return {
        "enabled": True,
        "cnzz": {"enabled": True, "site_id": "1281518142"},
        "baidu": {"enabled": False, "site_id": "0123456789abcdef0123456789abcdef"},
        "ga4": {"enabled": True, "measurement_id": "G-ABC123XYZ"},
        "umami": {"enabled": False, "website_id": "", "script_url": ""},
        "plausible": {"enabled": False, "domain": "", "script_url": ""},
        "custom": {"enabled": True, "head": "<script>window.x=1</script>"},
        "exclude_paths": ["/embed", "/ai/share", "/login", "/oauth"],
    }


def test_defaults_all_off(client: TestClient) -> None:
    got = client.get(ADMIN_URL, headers=_headers())
    assert got.status_code == 200, got.text
    body = got.json()
    assert body["enabled"] is False
    assert all(
        not body[t]["enabled"] for t in ("cnzz", "baidu", "ga4", "umami", "plausible", "custom")
    )
    assert body["exclude_paths"] == ["/embed", "/ai/share", "/login", "/oauth"]
    assert client.get(PUBLIC_URL, headers=_headers("viewer")).json() == {"exclude_paths": []}


def test_non_admin_cannot_read_or_write(client: TestClient) -> None:
    assert client.get(ADMIN_URL, headers=_headers("viewer")).status_code == 403
    assert client.put(ADMIN_URL, json=_full(), headers=_headers("viewer")).status_code == 403
    assert client.get(PUBLIC_URL).status_code == 401
    with session_scope() as session:
        assert session.get(SystemAnalytics, 1) is None


@pytest.mark.parametrize(
    ("tool", "value"),
    [
        ("cnzz", {"enabled": True, "site_id": "12ab"}),
        ("baidu", {"enabled": True, "site_id": "XYZ"}),
        ("ga4", {"enabled": True, "measurement_id": "UA-1234-1"}),
        ("umami", {"enabled": True, "website_id": "not-a-uuid", "script_url": "https://u.x/s.js"}),
        ("umami", {"enabled": True, "website_id": UMAMI_ID, "script_url": "http://u.x/s.js"}),
        ("plausible", {"enabled": True, "domain": "bad domain", "script_url": "https://p.x/s.js"}),
        ("plausible", {"enabled": True, "domain": "a.com", "script_url": "javascript:alert(1)"}),
        ("custom", {"enabled": True, "head": "x" * 20_001}),
        ("cnzz", {"enabled": True, "site_id": ""}),
    ],
)
def test_format_validation(client: TestClient, tool: str, value: dict) -> None:
    body = {**_full(), tool: value}
    got = client.put(ADMIN_URL, json=body, headers=_headers())
    assert got.status_code == 422, got.text


def test_save_audit_and_public(client: TestClient) -> None:
    body = _full()
    body["umami"] = {
        "enabled": True,
        "website_id": UMAMI_ID,
        "script_url": "https://u.example.com/script.js",
    }
    saved = client.put(ADMIN_URL, json=body, headers=_headers())
    assert saved.status_code == 200, saved.text
    assert saved.json()["cnzz"]["site_id"] == "1281518142"

    pub = client.get(PUBLIC_URL, headers=_headers("viewer")).json()
    assert set(pub) == {"exclude_paths", "cnzz", "ga4", "umami", "custom"}
    assert pub["custom"]["head"] == "<script>window.x=1</script>"

    with session_scope() as session:
        log = session.scalars(
            select(AuditLog)
            .where(AuditLog.action == "analytics.update")
            .order_by(AuditLog.id.desc())
        ).first()
        assert log is not None
        after = log.detail["after"]["custom"]
        assert "head" not in after
        assert after["head_length"] == len(body["custom"]["head"])
        assert after["head_sha256"] == hashlib.sha256(body["custom"]["head"].encode()).hexdigest()
        assert log.detail["before"]["enabled"] is False
        assert log.detail["after"]["cnzz"]["site_id"] == "1281518142"

    body["enabled"] = False
    assert client.put(ADMIN_URL, json=body, headers=_headers()).status_code == 200
    assert client.get(PUBLIC_URL, headers=_headers("viewer")).json() == {"exclude_paths": []}
