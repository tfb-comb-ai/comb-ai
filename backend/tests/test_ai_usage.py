from __future__ import annotations

import ipaddress
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import create_engine, delete, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.ai_agent import AiGatewaySettingsSave
from core.settings import get_settings
from db.models import AiUsageDaily, SystemAiProvider, SystemOutboundPolicy
from modules.data_platform import guard
from modules.governance import ai_agent, ai_usage

pytestmark = pytest.mark.integration

TENANT = "default"
ME = "usage-test-me"
OTHER = "usage-test-other"


@pytest.fixture
def session(monkeypatch):
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("93.184.215.14")])
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    with Session(engine) as s:
        _clean(s)
        s.add(
            SystemOutboundPolicy(id=1, site_rules=["llm.example.com"], ip_rules=[], updated_by="t")
        )
        s.commit()
        yield s
        s.rollback()
        _clean(s)
    engine.dispose()


def _clean(s: Session) -> None:
    s.execute(delete(AiUsageDaily).where(AiUsageDaily.actor_id.in_([ME, OTHER])))
    s.execute(delete(SystemAiProvider))
    s.execute(delete(SystemOutboundPolicy))
    s.commit()


def _record(s: Session, actor: str = ME, model: str = "m", **kw) -> None:
    args = dict(input_tokens=0, cache_read_tokens=0, cache_write_tokens=0, output_tokens=0)
    args.update(kw)
    ai_usage.record(s, tenant_id=TENANT, actor_id=actor, model=model, estimated=False, **args)
    s.commit()


def test_record_accumulates_same_day_same_model(session):
    _record(session, input_tokens=10, output_tokens=3, cache_read_tokens=2)
    _record(session, input_tokens=5, output_tokens=4, cache_write_tokens=1)
    row = session.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == ME)).one()
    assert (row.input_tokens, row.output_tokens) == (15, 7)
    assert (row.cache_read_tokens, row.cache_write_tokens) == (2, 1)
    assert row.requests == 2


def test_estimated_requests_counted_separately(session):
    _record(session, input_tokens=1)
    ai_usage.record(
        session,
        tenant_id=TENANT,
        actor_id=ME,
        model="m",
        input_tokens=2,
        cache_read_tokens=0,
        cache_write_tokens=0,
        output_tokens=0,
        estimated=True,
    )
    session.commit()
    row = session.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == ME)).one()
    assert (row.requests, row.estimated_requests) == (2, 1)


def test_used_today_ignores_other_users_and_days(session):
    _record(session, input_tokens=10, output_tokens=5)
    _record(session, model="m2", input_tokens=1, output_tokens=1)
    _record(session, actor=OTHER, input_tokens=999)
    yesterday = datetime.now(timezone.utc).date() - timedelta(days=1)
    session.add(
        AiUsageDaily(
            tenant_id=TENANT,
            actor_id=ME,
            day=yesterday,
            model="m",
            input_tokens=500,
            output_tokens=500,
        )
    )
    session.commit()
    assert ai_usage.used_today(session, tenant_id=TENANT, actor_id=ME) == 17
    assert ai_usage.used_today(session, tenant_id=TENANT, actor_id="nobody") == 0


def test_settings_roundtrip_quota(session):
    out = ai_agent.save_settings(
        session, AiGatewaySettingsSave(daily_token_quota=1_000_000), actor="a"
    )
    session.commit()
    assert out.daily_token_quota == 1_000_000
    assert ai_agent.get_settings(session).daily_token_quota == 1_000_000


def test_settings_keep_quota_when_field_omitted(session):

    ai_agent.save_settings(session, AiGatewaySettingsSave(daily_token_quota=500), actor="a")
    ai_agent.save_settings(session, AiGatewaySettingsSave(default_model_id=None), actor="a")
    session.commit()
    assert ai_agent.get_settings(session).daily_token_quota == 500
    ai_agent.save_settings(session, AiGatewaySettingsSave(daily_token_quota=None), actor="a")
    session.commit()
    assert ai_agent.get_settings(session).daily_token_quota is None
