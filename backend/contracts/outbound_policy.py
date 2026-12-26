from __future__ import annotations

from datetime import datetime
from ipaddress import ip_address, ip_network

from pydantic import BaseModel, Field, field_validator


def _unique(values: list[str]) -> list[str]:
    return list(dict.fromkeys(values))


def _site_rule(value: str) -> str:
    rule = value.strip().lower().rstrip(".")
    if not rule:
        return ""
    if rule == "*":
        return rule
    wildcard = rule.startswith("*.")
    host = rule[2:] if wildcard else rule
    if any(char in host for char in ":/?#@*") or ".." in host:
        raise ValueError("站点规则只能填写主机名或 *.example.com")
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise ValueError("站点规则不是有效域名") from exc
    labels = host.split(".")
    if any(
        not label
        or len(label) > 63
        or label.startswith("-")
        or label.endswith("-")
        or not all(char.isalnum() or char == "-" for char in label)
        for label in labels
    ):
        raise ValueError("站点规则不是有效域名")
    return f"*.{host}" if wildcard else host


def _ip_rule(value: str) -> str:
    rule = value.strip()
    if not rule:
        return ""
    try:
        return str(ip_network(rule, strict=False) if "/" in rule else ip_address(rule))
    except ValueError as exc:
        raise ValueError("IP 规则必须是 IPv4、IPv6 或 CIDR") from exc


class OutboundPolicyRules(BaseModel):
    site_rules: list[str] = Field(default_factory=list, max_length=500)
    ip_rules: list[str] = Field(default_factory=list, max_length=500)


class OutboundPolicySave(OutboundPolicyRules):
    @field_validator("site_rules", mode="before")
    @classmethod
    def normalize_sites(cls, values: object) -> object:
        if not isinstance(values, list):
            return values

        return _unique([rule for value in values if (rule := _site_rule(str(value)))])

    @field_validator("ip_rules", mode="before")
    @classmethod
    def normalize_ips(cls, values: object) -> object:
        if not isinstance(values, list):
            return values
        return _unique([rule for value in values if (rule := _ip_rule(str(value)))])


class OutboundPolicyOut(OutboundPolicyRules):
    updated_by: str = ""
    updated_at: datetime | None = None
