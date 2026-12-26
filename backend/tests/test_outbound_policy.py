from __future__ import annotations

from collections.abc import Iterator

import pytest
from pydantic import ValidationError
from sqlalchemy import Engine, create_engine, delete, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.outbound_policy import OutboundPolicyRules, OutboundPolicySave
from core.settings import get_settings
from db.models import SystemOutboundPolicy
from modules.data_platform import outbound_policy

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM system_outbound_policy LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as current:
        current.execute(delete(SystemOutboundPolicy))
        current.flush()
        yield current
        current.rollback()


def test_save_normalizes_sites_ips_and_star(session: Session) -> None:
    row = outbound_policy.save(
        session,
        OutboundPolicySave(
            site_rules=[" API.Example.COM. ", "*", "ignored.example.com"],
            ip_rules=["10.96.0.11", "10.96.0.1/24", "10.96.0.0/24"],
        ),
        actor="admin",
    )

    assert row.site_rules == ["api.example.com", "*", "ignored.example.com"]
    assert row.ip_rules == ["10.96.0.11", "10.96.0.0/24"]
    assert row.updated_by == "admin"


def test_missing_policy_row_is_default_deny(session: Session) -> None:
    assert outbound_policy.rules(session) == OutboundPolicyRules()
    saved = outbound_policy.save(session, OutboundPolicySave(), actor="admin")
    assert saved.id == 1


def test_save_refreshes_modified_time(session: Session) -> None:
    first = outbound_policy.save(session, OutboundPolicySave(), actor="admin").updated_at
    second = outbound_policy.save(
        session,
        OutboundPolicySave(site_rules=["example.com"]),
        actor="admin",
    ).updated_at

    assert second > first


def test_normalization_is_stable_and_idna_aware(session: Session) -> None:
    row = outbound_policy.save(
        session,
        OutboundPolicySave(
            site_rules=["", " 例子.公司.CN. ", "xn--fsqu00a.xn--55qx5d.cn"],
            ip_rules=["", "2001:4860:4860::8888", "2001:4860:4860::8888"],
        ),
        actor="admin",
    )

    assert row.site_rules == ["xn--fsqu00a.xn--55qx5d.cn"]
    assert row.ip_rules == ["2001:4860:4860::8888"]


@pytest.mark.parametrize(
    "rule",
    [
        "https://example.com",
        "example.com:443",
        "example.com/path",
        "foo.*.example.com",
        "*example.com",
        "example..com",
    ],
)
def test_rejects_invalid_site_rules(rule: str) -> None:
    with pytest.raises(ValidationError):
        OutboundPolicySave(site_rules=[rule])


@pytest.mark.parametrize("rule", ["*", "10.0.0.999", "10.0.0.0/99", "host.example.com"])
def test_rejects_invalid_ip_rules(rule: str) -> None:
    with pytest.raises(ValidationError):
        OutboundPolicySave(ip_rules=[rule])


def test_to_out_returns_default_when_row_is_missing() -> None:
    assert outbound_policy.to_out(None).model_dump() == {
        "site_rules": [],
        "ip_rules": [],
        "updated_by": "",
        "updated_at": None,
    }
