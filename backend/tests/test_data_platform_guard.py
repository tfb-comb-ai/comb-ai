from __future__ import annotations

import ipaddress

import pytest

from contracts.errors import OutboundHostDeniedError
from contracts.outbound_policy import OutboundPolicyRules
from modules.data_platform import guard


def policy(*sites: str, ips: tuple[str, ...] = ()) -> OutboundPolicyRules:
    return OutboundPolicyRules(site_rules=list(sites), ip_rules=list(ips))


@pytest.fixture(autouse=True)
def _no_real_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_resolve(host: str):  # noqa: ANN202
        try:
            return [ipaddress.ip_address(host)]
        except ValueError:
            return [ipaddress.ip_address("8.8.8.8")]

    monkeypatch.setattr(guard, "_resolve", fake_resolve)


def test_exact_and_wildcard_have_different_scope() -> None:
    guard.check_outbound_url("https://example.com", policy("example.com"))
    with pytest.raises(OutboundHostDeniedError):
        guard.check_outbound_url("https://api.example.com", policy("example.com"))
    guard.check_outbound_url("https://api.example.com", policy("*.example.com"))
    with pytest.raises(OutboundHostDeniedError):
        guard.check_outbound_url("https://example.com", policy("*.example.com"))


def test_star_does_not_open_private_dns_result(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("10.96.0.11")])
    with pytest.raises(OutboundHostDeniedError, match="私网") as denied:
        guard.check_outbound_url("https://internal.example.com", policy("*"))
    assert denied.value.params == {
        "reason": "private_address",
        "host": "internal.example.com",
        "address": "10.96.0.11",
    }
    guard.check_outbound_url("https://internal.example.com", policy("*", ips=("10.96.0.0/24",)))


def test_fake_ip_dns_is_denied_by_star_with_a_diagnosable_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("198.18.0.42")])
    with pytest.raises(OutboundHostDeniedError) as denied:
        guard.check_outbound_url("https://repo1.maven.org/x.jar", policy("*"))
    assert denied.value.params == {
        "reason": "private_address",
        "host": "repo1.maven.org",
        "address": "198.18.0.42",
    }


def test_site_rule_denial_has_a_different_reason_from_dns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(OutboundHostDeniedError) as denied:
        guard.check_outbound_url("https://repo1.maven.org/x.jar", policy("elsewhere.example"))
    assert denied.value.params == {"reason": "site_rule", "host": "repo1.maven.org"}


def test_specific_domain_rule_trusts_private_resolution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("10.96.0.11")])
    guard.check_outbound_url("https://apm.shuzi.example", policy("*.shuzi.example"))
    guard.check_outbound_url("https://internal.example.com", policy("internal.example.com"))

    with pytest.raises(OutboundHostDeniedError, match="私网"):
        guard.check_outbound_url("https://apm.shuzi.example", policy("*.other.cn", "*"))

    guard.check_outbound_url("https://apm.shuzi.example", policy("*", "*.shuzi.example"))


def test_every_resolved_address_must_be_safe(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        guard,
        "_resolve",
        lambda host: [ipaddress.ip_address("8.8.8.8"), ipaddress.ip_address("10.96.0.11")],
    )
    with pytest.raises(OutboundHostDeniedError, match="私网"):
        guard.check_outbound_url("https://mixed.example.com", policy("*"))


def test_star_does_not_match_literal_ip() -> None:
    with pytest.raises(OutboundHostDeniedError, match="IP 规则"):
        guard.check_outbound_url("https://8.8.8.8", policy("*"))
    guard.check_outbound_url("https://8.8.8.8", policy("*", ips=("8.8.8.8",)))


def test_ipv6_literal_uses_ip_rules() -> None:
    guard.check_outbound_url(
        "https://[2001:4860:4860::8888]/dns-query",
        policy(ips=("2001:4860:4860::/48",)),
    )


def test_loopback_requires_explicit_ip_rule() -> None:
    with pytest.raises(OutboundHostDeniedError, match="IP 规则"):
        guard.check_outbound_url("http://127.0.0.1:9901", policy("*"))
    guard.check_outbound_url("http://127.0.0.1:9901", policy(ips=("127.0.0.1",)))


@pytest.mark.parametrize(
    "address",
    ["169.254.169.254", "169.254.1.1", "224.0.0.1", "0.0.0.0", "240.0.0.1"],
)
def test_hard_blocked_addresses_stay_blocked(address: str) -> None:
    with pytest.raises(OutboundHostDeniedError, match="受限地址"):
        guard.check_outbound_url(f"http://{address}", policy(ips=("0.0.0.0/0",)))


def test_empty_policy_denies_everything() -> None:
    with pytest.raises(OutboundHostDeniedError):
        guard.check_outbound_url("https://example.com", policy())


def test_rejects_non_http_schemes() -> None:
    with pytest.raises(OutboundHostDeniedError):
        guard.check_outbound_url("file:///etc/passwd", policy("*"))


def test_host_allowed_preserves_credential_suffix_semantics() -> None:
    assert guard.host_allowed("example.com", ["example.com"])
    assert guard.host_allowed("api.example.com", ["example.com"])
    assert not guard.host_allowed("notexample.com", ["example.com"])
    assert guard.host_allowed("10.96.0.11", ["10.96.0.0/24"])


@pytest.mark.parametrize(
    ("resolved", "hint"),
    [
        ("127.0.0.1", "DNS 把这个域名屏蔽了"),
        ("198.18.3.4", "198.18.0.0/15"),
        ("10.20.30.40", "0.0.0.0/0"),
    ],
)
def test_private_dns_denial_says_which_address_and_what_to_do(
    monkeypatch: pytest.MonkeyPatch, resolved: str, hint: str
) -> None:

    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address(resolved)])
    with pytest.raises(OutboundHostDeniedError) as denied:
        guard.check_outbound_url("https://api.openai.com/v1", policy("*", ips=("0.0.0.0/24",)))
    assert resolved in str(denied.value) and hint in str(denied.value)


def test_all_ipv4_is_slash_zero(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("10.20.30.40")])
    guard.check_outbound_url("https://api.openai.com/v1", policy("*", ips=("0.0.0.0/0",)))
