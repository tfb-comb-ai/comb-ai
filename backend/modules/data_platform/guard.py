from __future__ import annotations

import ipaddress
import socket
from typing import Any
from urllib.parse import urlparse

import httpx

from contracts.errors import OutboundHostDeniedError
from contracts.outbound_policy import OutboundPolicyRules

ALLOWED_SCHEMES = frozenset({"http", "https"})
IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address

_METADATA_ADDRESSES = frozenset(
    {
        ipaddress.ip_address("169.254.169.254"),
        ipaddress.ip_address("fd00:ec2::254"),
    }
)


def check_outbound_url(url: str, policy: OutboundPolicyRules) -> list[IPAddress]:

    parsed = urlparse(url)
    if parsed.scheme not in ALLOWED_SCHEMES:
        raise OutboundHostDeniedError(
            f"不支持的协议: {parsed.scheme or '(空)'}", params={"reason": "unsupported_scheme"}
        )

    host = parsed.hostname
    if not host:
        raise OutboundHostDeniedError("URL 缺少主机名", params={"reason": "missing_host"})

    literal = _literal_ip(host)
    if literal is not None:
        _require_ip_allowed(literal, policy.ip_rules)
        return [literal]

    matched_rule = _matched_site_rule(host, policy.site_rules)
    if matched_rule is None:
        raise OutboundHostDeniedError(
            f"主机 {host} 未命中站点规则", params={"reason": "site_rule", "host": host}
        )

    addresses = _resolve(host)
    if not addresses:
        raise OutboundHostDeniedError(
            f"主机 {host} 没有可校验的解析地址", params={"reason": "dns_failure", "host": host}
        )
    for address in addresses:
        reason = _always_blocked_reason(address)
        if reason:
            raise OutboundHostDeniedError(
                f"主机 {host} 解析到受限地址（{reason}）",
                params={"reason": "restricted_address", "host": host, "address": str(address)},
            )

        if (
            matched_rule == "*"
            and (address.is_private or address.is_loopback)
            and not _ip_allowed(address, policy.ip_rules)
        ):
            raise OutboundHostDeniedError(
                f"主机 {host} 解析到未授权的私网或回环地址 {address}{_hint_for(address)}",
                params={"reason": "private_address", "host": host, "address": str(address)},
            )
    return addresses


def pinned(
    url: str, addresses: list[IPAddress] | None
) -> tuple[str, dict[str, str], dict[str, Any]]:

    parsed = httpx.URL(url)
    if not addresses or _literal_ip(parsed.host) is not None:
        return url, {}, {}
    address = addresses[0]
    target = str(parsed.copy_with(host=str(address)))
    host = parsed.raw_host.decode("ascii")
    return target, {"Host": parsed.netloc.decode("ascii")}, {"sni_hostname": host}


def _hint_for(address: IPAddress) -> str:
    if address.is_loopback or address.is_unspecified:
        return "：多半是服务器的 DNS 把这个域名屏蔽了，放行网段也连不上，请检查 DNS / 代理"
    if address in ipaddress.ip_network("198.18.0.0/15"):
        return "：这是代理软件的 fake-IP，要放行就在「允许网段」加 198.18.0.0/15"
    return "：要放行就在「允许网段」加这个地址（放行全部 IPv4 填 0.0.0.0/0，不是 0.0.0.0/24）"


def outbound_denial_message(url: str, exc: OutboundHostDeniedError) -> str:

    params = exc.params or {}
    host = str(params.get("host") or urlparse(url).hostname or "目标站点")
    reason = params.get("reason")
    if reason == "private_address":
        address = params.get("address", "未知地址")
        return (
            f"{host}：DNS 解析到未授权的私网或回环地址 {address}；"
            "* 仅允许公网域名，请检查服务器 DNS 或代理的 fake-IP 配置"
        )
    if reason == "dns_failure":
        return f"{host}：DNS 无法解析，请检查服务器 DNS 或代理配置"
    if reason == "restricted_address":
        return f"{host}：{exc}；该类地址始终禁止访问，请检查服务器 DNS 或代理配置"
    if reason == "site_rule" or "未命中站点规则" in str(exc):
        return f"{host}：未命中站点规则，请在 系统设置 → 出站访问 核对该站点的授权"
    if reason == "ip_rule":
        return f"{host}：字面量 IP 未命中 IP 规则，请在 系统设置 → 出站访问 核对该 IP 或网段的授权"
    if reason == "unsupported_scheme":
        return f"{host}：{exc}；请使用 HTTP 或 HTTPS 地址"
    if reason == "missing_host":
        return str(exc)
    return f"{host}：{exc}；请在 系统设置 → 出站访问 检查拒绝原因"


def _matched_site_rule(host: str, rules: list[str]) -> str | None:

    host = host.lower().rstrip(".")
    star_matched = False
    for rule in rules:
        if rule == "*":
            star_matched = True
            continue
        if rule.startswith("*."):
            suffix = rule[2:]
            if host.endswith(f".{suffix}"):
                return rule
        elif host == rule:
            return rule
    return "*" if star_matched else None


def _literal_ip(host: str) -> IPAddress | None:
    try:
        return ipaddress.ip_address(host)
    except ValueError:
        return None


def _ip_allowed(address: IPAddress, rules: list[str]) -> bool:
    for rule in rules:
        try:
            if "/" in rule:
                if address in ipaddress.ip_network(rule, strict=False):
                    return True
            elif address == ipaddress.ip_address(rule):
                return True
        except ValueError:
            continue
    return False


def _require_ip_allowed(address: IPAddress, rules: list[str]) -> None:
    reason = _always_blocked_reason(address)
    if reason:
        raise OutboundHostDeniedError(
            f"目标是受限地址（{reason}）",
            params={"reason": "restricted_address", "address": str(address)},
        )
    if not _ip_allowed(address, rules):
        raise OutboundHostDeniedError(
            "字面量 IP 未命中 IP 规则", params={"reason": "ip_rule", "address": str(address)}
        )


def _always_blocked_reason(address: IPAddress) -> str | None:
    if address in _METADATA_ADDRESSES:
        return "云元数据端点"
    if address.is_link_local:
        return "链路本地地址"
    if address.is_multicast or address.is_reserved or address.is_unspecified:
        return "保留地址"
    return None


def host_allowed(host: str, allowed_hosts: list[str]) -> bool:

    host = host.lower().rstrip(".")
    host_ip = _literal_ip(host)
    for allowed in allowed_hosts:
        allowed = allowed.lower().strip().rstrip(".")
        if not allowed:
            continue
        if host_ip is not None and "/" in allowed:
            try:
                if host_ip in ipaddress.ip_network(allowed, strict=False):
                    return True
            except ValueError:
                continue
        elif host == allowed or host.endswith(f".{allowed}"):
            return True
    return False


def _resolve(host: str) -> list[IPAddress]:
    literal = _literal_ip(host)
    if literal is not None:
        return [literal]
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise OutboundHostDeniedError(
            f"主机 {host} 无法解析", params={"reason": "dns_failure", "host": host}
        ) from exc
    return list(
        dict.fromkeys(
            address for info in infos if (address := _literal_ip(str(info[4][0]))) is not None
        )
    )
