from __future__ import annotations

import hashlib
import ipaddress
import socket
from dataclasses import replace
from typing import cast

import httpx
import pytest
from sqlalchemy.orm import Session

from contracts.errors import InvalidRequestError, OutboundHostDeniedError
from contracts.outbound_policy import OutboundPolicyRules
from modules.data_platform import guard, jdbc_drivers
from tests.test_jdbc_drivers import hive_jar

PRIMARY = "repo.maven.apache.org"
FALLBACK = "repo1.maven.org"
BODY = hive_jar("2.3.9")
REAL_RESOLVE = guard._resolve
REAL_CLIENT = httpx.Client


@pytest.fixture
def network(monkeypatch: pytest.MonkeyPatch):

    rules = OutboundPolicyRules(site_rules=["*"])
    addresses = {PRIMARY: "8.8.8.8", FALLBACK: "8.8.4.4"}
    responses: dict[str, bytes | int | Exception] = {PRIMARY: BODY, FALLBACK: BODY}
    requests: list[str] = []

    def resolve(host: str):
        return [ipaddress.ip_address(addresses[host])]

    def handle(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        requests.append(host)
        response = responses[host]
        if isinstance(response, Exception):
            raise response
        if isinstance(response, int):
            return httpx.Response(response, headers={"Location": "http://127.0.0.1/private"})
        return httpx.Response(200, content=response)

    monkeypatch.setattr(jdbc_drivers.outbound_policy, "rules", lambda _session: rules)
    monkeypatch.setattr(guard, "_resolve", resolve)

    def client(*args, **kwargs):
        return REAL_CLIENT(*args, transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(jdbc_drivers.httpx, "Client", client)
    entry = replace(
        jdbc_drivers.CATALOG["hive-jdbc"], download_sha256=hashlib.sha256(BODY).hexdigest()
    )
    return cast(Session, object()), entry, rules, addresses, responses, requests


def test_catalog_download_prefers_an_available_official_primary(network) -> None:
    session, entry, _, _, _, requests = network
    content, info = jdbc_drivers._download(session, entry)
    assert content == BODY and info.driver == "hive-jdbc" and info.version == "2.3.9"
    assert requests == [PRIMARY]


@pytest.mark.parametrize("failure", [503, 404, httpx.ConnectError("network unreachable")])
def test_network_or_missing_artifact_uses_the_other_authorized_official_source(
    network, failure
) -> None:
    session, entry, _, _, responses, requests = network
    responses[PRIMARY] = failure
    content, info = jdbc_drivers._download(session, entry)
    assert content == BODY and info.sha256 == hashlib.sha256(BODY).hexdigest()
    assert requests == [PRIMARY, FALLBACK]


def test_private_dns_source_can_fall_back_without_sending_the_denied_request(network) -> None:
    session, entry, _, addresses, _, requests = network
    addresses[PRIMARY] = "198.18.0.42"
    content, _ = jdbc_drivers._download(session, entry)
    assert content == BODY and requests == [FALLBACK]


def test_fallback_must_independently_pass_the_real_outbound_policy(network) -> None:
    session, entry, rules, _, responses, requests = network
    rules.site_rules = [PRIMARY]
    responses[PRIMARY] = 503
    with pytest.raises(InvalidRequestError) as failed:
        jdbc_drivers._download(session, entry)
    assert requests == [PRIMARY]
    assert PRIMARY in str(failed.value) and FALLBACK in str(failed.value)
    assert "出站访问" in str(failed.value) and "HTTP 503" in str(failed.value)


def test_both_private_dns_sources_explain_star_and_dns_without_an_allowlist_shortcut(
    network,
) -> None:
    session, entry, _, addresses, _, requests = network
    addresses.update({PRIMARY: "198.18.0.42", FALLBACK: "127.0.0.1"})
    with pytest.raises(InvalidRequestError) as failed:
        jdbc_drivers._download(session, entry)
    message = str(failed.value)
    assert requests == []
    assert "DNS" in message and "代理" in message and "*" in message and "公网" in message
    assert "198.18.0.42" in message and "127.0.0.1" in message
    assert "放行" not in message


def test_restricted_address_never_suggests_allowing_the_domain(network) -> None:
    session, entry, rules, addresses, _, requests = network

    rules.site_rules = [PRIMARY, FALLBACK]
    addresses.update({PRIMARY: "169.254.169.254", FALLBACK: "169.254.169.254"})
    with pytest.raises(InvalidRequestError) as failed:
        jdbc_drivers._download(session, entry)
    assert requests == [] and "云元数据" in str(failed.value)
    assert "放行" not in str(failed.value)


def test_dns_failure_is_diagnosed_as_dns(network, monkeypatch: pytest.MonkeyPatch) -> None:
    session, entry, _, _, _, requests = network

    def unresolved(*args, **kwargs):
        raise socket.gaierror("not known")

    monkeypatch.setattr(guard, "_resolve", REAL_RESOLVE)
    monkeypatch.setattr(socket, "getaddrinfo", unresolved)
    with pytest.raises(InvalidRequestError) as failed:
        jdbc_drivers._download(session, entry)
    assert requests == [] and "DNS" in str(failed.value)
    assert "放行" not in str(failed.value)


def test_checksum_mismatch_stops_without_using_a_good_fallback(network) -> None:
    session, entry, _, _, responses, requests = network
    responses[PRIMARY] = hive_jar("9.9.9")
    with pytest.raises(InvalidRequestError, match="校验和"):
        jdbc_drivers._download(session, entry)
    assert requests == [PRIMARY]


def test_unrecognized_pinned_jar_is_rejected_without_fallback(network) -> None:
    session, entry, _, _, responses, requests = network
    body = b"not a JDBC jar"
    responses[PRIMARY] = body
    entry = replace(entry, download_sha256=hashlib.sha256(body).hexdigest())
    with pytest.raises(InvalidRequestError, match="jar"):
        jdbc_drivers._download(session, entry)
    assert requests == [PRIMARY]


def test_recognized_wrong_driver_cannot_be_activated_for_a_catalog_entry(network) -> None:
    from tests.test_jdbc_drivers import jar

    session, entry, _, _, responses, requests = network
    body = jar({"com/cloudera/impala/jdbc/Driver.class": b"\xca\xfe"})
    responses[PRIMARY] = body
    entry = replace(entry, download_sha256=hashlib.sha256(body).hexdigest())
    with pytest.raises(InvalidRequestError, match="驱动类型"):
        jdbc_drivers._download(session, entry)
    assert requests == [PRIMARY]


def test_download_limit_is_enforced_before_fallback(
    network, monkeypatch: pytest.MonkeyPatch
) -> None:
    session, entry, _, _, _, requests = network
    monkeypatch.setattr(jdbc_drivers, "MAX_JAR_BYTES", len(BODY) - 1)
    with pytest.raises(InvalidRequestError, match="超过"):
        jdbc_drivers._download(session, entry)
    assert requests == [PRIMARY]


def test_redirect_is_not_followed_even_when_fallback_is_available(network) -> None:
    session, entry, _, _, responses, requests = network
    responses[PRIMARY] = 302
    content, _ = jdbc_drivers._download(session, entry)
    assert content == BODY and requests == [PRIMARY, FALLBACK]


def test_shared_diagnostic_prioritizes_the_denied_host_over_the_original_source() -> None:
    denial = OutboundHostDeniedError(
        "主机 auth.example.test 未命中站点规则",
        params={"reason": "site_rule", "host": "auth.example.test"},
    )
    message = jdbc_drivers._source_error(f"https://{PRIMARY}/artifact.jar", denial)
    assert "auth.example.test：未命中站点规则" in message
    assert PRIMARY not in message
