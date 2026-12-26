from __future__ import annotations

import socket
from dataclasses import dataclass, field

import httpx
import pytest

from contracts.errors import InvalidRequestError
from contracts.outbound_policy import OutboundPolicyRules
from core.settings import get_settings
from modules.cube_gateway import releases

REGISTRY = "registry-1.docker.io"
AUTH = "auth.docker.io"
MIRROR = "docker.1ms.run"
DIGEST = "sha256:" + "c" * 64
SECRET = "registry-test-token-must-not-appear"
REAL_CLIENT = httpx.Client


@dataclass
class RegistryNetwork:
    rules: OutboundPolicyRules = field(
        default_factory=lambda: OutboundPolicyRules(site_rules=["*"])
    )
    addresses: dict[str, str | None] = field(
        default_factory=lambda: {REGISTRY: "8.8.8.8", AUTH: "8.8.4.4", MIRROR: "1.1.1.1"}
    )
    requests: list[tuple[str, str]] = field(default_factory=list)
    token_body: object = field(default_factory=lambda: {"token": SECRET})
    token_status: int = 200
    registry_status: int = 401
    authenticated_status: int = 200
    token_content: bytes | None = None
    failure: Exception | None = None
    auth_host: str = AUTH

    def resolve(self, host: str, *_args, **_kwargs):
        address = self.addresses.get(host)
        if address is None:
            raise socket.gaierror("unknown host")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443))]

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append((request.method, request.url.host))
        if request.url.path == "/token":
            if self.failure is not None:
                raise self.failure
            if self.token_content is not None:
                return httpx.Response(self.token_status, content=self.token_content)
            if self.token_body is None:
                return httpx.Response(self.token_status, content=b"null")
            return httpx.Response(
                self.token_status,
                json=self.token_body,
                headers={"location": "https://127.0.0.1/private"},
            )
        if request.headers.get("authorization") == f"Bearer {SECRET}":
            return httpx.Response(
                self.authenticated_status, headers={"docker-content-digest": DIGEST}
            )
        return httpx.Response(
            self.registry_status,
            headers={
                "www-authenticate": (
                    f'Bearer realm="https://{self.auth_host}/token",'
                    'service="registry.docker.io",scope="repository:cubejs/cube:pull"'
                ),
                "location": "https://127.0.0.1/private",
            },
        )


@pytest.fixture
def network(monkeypatch: pytest.MonkeyPatch) -> RegistryNetwork:
    stub = RegistryNetwork()
    settings = get_settings().model_copy(update={"cube_image_mirror": ""})
    monkeypatch.setattr(releases, "get_settings", lambda: settings)
    monkeypatch.setattr(socket, "getaddrinfo", stub.resolve)

    def client(*args, **kwargs):
        return REAL_CLIENT(*args, transport=httpx.MockTransport(stub.handle), **kwargs)

    monkeypatch.setattr(releases.httpx, "Client", client)
    return stub


def digest(stub: RegistryNetwork) -> str:
    return releases._digest("cubejs/cube", "v1.8.3-jdk", stub.rules)


def test_docker_hub_authentication_checks_both_domains_and_resolves_digest(network) -> None:
    assert digest(network) == DIGEST
    assert network.requests == [("HEAD", REGISTRY), ("GET", AUTH), ("HEAD", REGISTRY)]


@pytest.mark.parametrize("host", [REGISTRY, AUTH])
@pytest.mark.parametrize("reason", ["site_rule", "private_address", "dns_failure", "restricted"])
def test_each_denied_hop_reports_its_actual_host_and_reason(network, host, reason) -> None:
    if reason == "site_rule":
        network.rules.site_rules = [REGISTRY] if host == AUTH else [AUTH]
    elif reason == "private_address":
        network.addresses[host] = "198.18.7.84"
    elif reason == "dns_failure":
        network.addresses[host] = None
    else:
        network.addresses[host] = "169.254.169.254"

        network.rules.site_rules = [REGISTRY, AUTH]
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    message = str(failed.value)
    assert host in message
    assert network.requests == ([("HEAD", REGISTRY)] if host == AUTH else [])
    if reason == "site_rule":
        assert "出站访问" in message and f"{host}：未命中站点规则" in message
        assert f"放行 {REGISTRY}" not in message
    elif reason == "private_address":
        assert "198.18.7.84" in message and "*" in message and "公网" in message
        assert "DNS" in message and "代理" in message and "放行" not in message
    elif reason == "dns_failure":
        assert "DNS" in message and "放行" not in message
    else:
        assert "云元数据" in message and "始终禁止" in message and "放行" not in message


def test_explicit_domain_authorization_keeps_existing_private_dns_semantics(network) -> None:
    network.rules.site_rules = [REGISTRY, AUTH]
    network.addresses.update({REGISTRY: "198.18.7.84", AUTH: "198.18.7.85"})
    assert digest(network) == DIGEST
    assert network.requests == [("HEAD", REGISTRY), ("GET", AUTH), ("HEAD", REGISTRY)]


def test_configured_mirror_only_uses_that_registry_and_its_authorized_auth_realm(
    network, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = get_settings().model_copy(update={"cube_image_mirror": MIRROR})
    monkeypatch.setattr(releases, "get_settings", lambda: settings)
    network.rules.site_rules = [MIRROR]
    network.auth_host = MIRROR
    assert digest(network) == DIGEST
    assert network.requests == [("HEAD", MIRROR), ("GET", MIRROR), ("HEAD", MIRROR)]


def test_mirror_does_not_fall_back_to_docker_hub_when_denied(
    network, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings = get_settings().model_copy(update={"cube_image_mirror": MIRROR})
    monkeypatch.setattr(releases, "get_settings", lambda: settings)
    network.rules.site_rules = [REGISTRY, AUTH]
    with pytest.raises(InvalidRequestError, match=MIRROR):
        digest(network)
    assert network.requests == []


def test_literal_ip_auth_realm_reports_ip_rule_without_blame_on_registry(network) -> None:
    network.auth_host = "10.0.0.5"
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    message = str(failed.value)
    assert "10.0.0.5" in message and "IP 规则" in message
    assert f"放行 {REGISTRY}" not in message
    assert network.requests == [("HEAD", REGISTRY)]


@pytest.mark.parametrize("hop", ["registry", "auth"])
def test_redirect_at_either_hop_is_not_followed_and_explained(network, hop) -> None:
    if hop == "registry":
        network.registry_status = 302
    else:
        network.token_status = 302
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    message = str(failed.value)
    assert "HTTP 302" in message and "未跟随" in message
    assert network.requests == (
        [("HEAD", REGISTRY)] if hop == "registry" else [("HEAD", REGISTRY), ("GET", AUTH)]
    )


@pytest.mark.parametrize("hop", ["registry", "auth"])
def test_http_failure_reports_actual_hop_and_status_without_response_or_token(network, hop) -> None:
    if hop == "registry":
        network.authenticated_status = 429
    else:
        network.token_status = 403
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    message = str(failed.value)
    assert (REGISTRY if hop == "registry" else AUTH) in message
    assert ("HTTP 429" if hop == "registry" else "HTTP 403") in message
    assert SECRET not in message


@pytest.mark.parametrize("body", [[], None, "bad", {"token": 42}, {"access_token": ""}])
def test_invalid_authentication_payload_is_actionable_without_exposing_it(network, body) -> None:
    network.token_body = body
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    message = str(failed.value)
    assert AUTH in message and "令牌" in message
    assert SECRET not in message


def test_invalid_authentication_json_is_actionable_without_exposing_body(network) -> None:
    network.token_content = f"invalid json: {SECRET}".encode()
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    assert AUTH in str(failed.value) and "JSON" in str(failed.value)
    assert SECRET not in str(failed.value)


def test_network_exception_is_classified_without_echoing_sensitive_details(network) -> None:
    network.failure = httpx.ConnectError(
        f"network failure {SECRET}", request=httpx.Request("GET", f"https://{AUTH}/token")
    )
    with pytest.raises(InvalidRequestError) as failed:
        digest(network)
    message = str(failed.value)
    assert AUTH in message and "ConnectError" in message and "网络" in message
    assert SECRET not in message


def test_mirror_with_a_project_path_puts_the_path_after_v2(
    network, monkeypatch: pytest.MonkeyPatch
) -> None:

    harbor = "harbor.example"
    settings = get_settings().model_copy(update={"cube_image_mirror": f"{harbor}/bigdata"})
    monkeypatch.setattr(releases, "get_settings", lambda: settings)
    network.rules.site_rules = [harbor]
    network.addresses[harbor] = "1.2.3.4"
    network.auth_host = harbor
    paths: list[str] = []
    handle = network.handle

    def record(request: httpx.Request) -> httpx.Response:
        paths.append(request.url.path)
        return handle(request)

    network.handle = record  # type: ignore[method-assign]
    assert digest(network) == DIGEST
    assert paths[0] == "/v2/bigdata/cubejs/cube/manifests/v1.8.3-jdk"
