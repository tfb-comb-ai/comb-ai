from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from contracts.outbound_policy import OutboundPolicyRules
from modules.governance import oidc

ISSUER_KEY = "issuer"


class _FakeIdp(BaseHTTPRequestHandler):
    doc: dict = {}

    good_secret = "right-secret"

    def log_message(self, *args: object) -> None:
        return

    def do_GET(self) -> None:  # noqa: N802
        if self.path.startswith("/hop/"):
            self.send_response(302)
            self.send_header("Location", "/.well-known/openid-configuration")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path != "/.well-known/openid-configuration":
            self.send_error(404)
            return
        body = json.dumps(self.doc).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        fields = dict(pair.split("=", 1) for pair in raw.split("&") if "=" in pair)

        if fields.get("client_secret") != self.good_secret:
            payload, status = {"error": "invalid_client"}, 401
        else:
            payload, status = {"error": "unauthorized_client"}, 400
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


@pytest.fixture
def idp() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), _FakeIdp)
    base = f"http://127.0.0.1:{server.server_port}"
    _FakeIdp.doc = {
        ISSUER_KEY: base,
        "authorization_endpoint": f"{base}/authorize",
        "token_endpoint": f"{base}/token",
        "jwks_uri": f"{base}/jwks",
        "scopes_supported": ["openid", "email", "profile"],
    }
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield base
    finally:
        server.shutdown()
        server.server_close()


def _probe(issuer: str, *, secret: str = _FakeIdp.good_secret, scopes: str = "openid email"):
    return oidc.probe(
        issuer=issuer,
        client_id="cid",
        client_secret=secret,
        scopes=scopes,
        outbound_policy=OutboundPolicyRules(ip_rules=["127.0.0.1"]),
    )


def test_一套对的配置能通过并把端点报回来(idp: str) -> None:
    result = _probe(idp)
    assert result.ok, result.message
    assert result.authorization_endpoint.endswith("/authorize")
    assert result.jwks_uri.endswith("/jwks")
    assert result.credentials_ok is True, result.credentials_message


def test_issuer_差一个字都要当场说出来(idp: str) -> None:

    doc = dict(_FakeIdp.doc)
    doc[ISSUER_KEY] = "https://someone.else.example.com"
    _FakeIdp.doc = doc
    result = _probe(idp)
    assert not result.ok
    assert "someone.else.example.com" in result.message


def test_端点缺了要说缺了哪个(idp: str) -> None:
    doc = dict(_FakeIdp.doc)
    doc.pop("jwks_uri")
    _FakeIdp.doc = doc
    result = _probe(idp)
    assert not result.ok
    assert "jwks_uri" in result.message


def test_discovery_不跟随跳转(idp: str) -> None:

    result = _probe(f"{idp}/hop")
    assert not result.ok
    assert "302" in result.message


def test_密钥不对要在配置页上就发现(idp: str) -> None:

    result = _probe(idp, secret="wrong")

    assert result.ok, result.message
    assert result.credentials_ok is False
    assert "invalid_client" in result.credentials_message


def test_不支持的_scope_要拦住(idp: str) -> None:

    result = _probe(idp, scopes="openid groups")
    assert not result.ok
    assert "groups" in result.message


def test_出站必须过白名单(idp: str) -> None:

    result = oidc.probe(
        issuer=idp,
        client_id="cid",
        client_secret="x",
        scopes="openid",
        outbound_policy=OutboundPolicyRules(site_rules=["only.example.com"]),
    )
    assert not result.ok
    assert "IP 规则" in result.message


def test_没填密钥就不验密钥(idp: str) -> None:

    result = _probe(idp, secret="")
    assert result.ok, result.message
    assert result.credentials_ok is None


def test_微软的多租户地址要直说换成租户_ID(idp: str) -> None:

    doc = dict(_FakeIdp.doc)
    doc[ISSUER_KEY] = "https://login.microsoftonline.com/{tenantid}/v2.0"
    _FakeIdp.doc = doc
    result = _probe(idp)
    assert not result.ok
    assert "租户 ID" in result.message and "按它写的那个填" not in result.message
