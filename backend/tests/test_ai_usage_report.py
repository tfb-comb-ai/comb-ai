from __future__ import annotations

import ipaddress
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.ai_agent import AiGatewaySettingsSave
from core.settings import get_settings
from db.models import AiUsageDaily, AppUser, SystemAiProvider, SystemOutboundPolicy
from modules.data_platform import guard
from modules.governance import ai_agent, ai_usage
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration

U1, U2 = "usage-report-u1", "usage-report-u2"


TODAY = date(2001, 1, 30)
TENANT = "default"
PATH = "/api/v1/admin/ai-usage"


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(guard, "_resolve", lambda host: [ipaddress.ip_address("93.184.215.14")])
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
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
    s.execute(delete(AiUsageDaily).where(AiUsageDaily.day < date(2002, 1, 1)))
    s.execute(delete(AppUser).where(AppUser.id.in_([U1, U2])))
    s.execute(delete(SystemAiProvider))
    s.execute(delete(SystemOutboundPolicy))
    s.commit()


def _row(s: Session, actor: str, day: date, model: str, tokens: int, tenant: str = TENANT):
    s.add(
        AiUsageDaily(
            tenant_id=tenant,
            actor_id=actor,
            day=day,
            model=model,
            input_tokens=tokens,
            cache_read_tokens=1,
            cache_write_tokens=2,
            output_tokens=tokens // 10,
            requests=3,
            estimated_requests=1,
        )
    )


def _seed(s: Session) -> None:
    s.add(AppUser(id=U1, tenant_id=TENANT, code="zhang", display_name="张三", role="viewer"))
    _row(s, U1, TODAY, "m-a", 1000)
    _row(s, U1, TODAY - timedelta(days=1), "m-a", 500)
    _row(s, U1, TODAY - timedelta(days=1), "m-b", 200)
    _row(s, U2, TODAY, "m-a", 300)
    _row(s, U2, TODAY - timedelta(days=60), "m-a", 9999)
    _row(s, "usage-report-foreign", TODAY, "m-a", 77777, tenant="other")
    s.commit()


def _get(params: str = "", role: str = "admin", tenant: str = TENANT):
    from apps.api.main import create_app

    token = issue_token(actor_type="user", actor_id="usage-admin", role=role, tenant_id=tenant)
    return TestClient(create_app()).get(
        f"{PATH}?{params}", headers={"Authorization": f"Bearer {token}"}
    )


Q = f"from={TODAY - timedelta(days=29)}&to={TODAY}"


def test_only_admins_can_read_it(db):
    assert _get(Q, role="viewer").status_code == 403


def test_other_tenants_are_not_counted(db):
    _seed(db)
    mine = ai_usage.report(
        db, tenant_id="default", since=TODAY - timedelta(days=29), until=TODAY, group_by="user"
    )
    theirs = ai_usage.report(
        db, tenant_id="other", since=TODAY - timedelta(days=29), until=TODAY, group_by="user"
    )
    assert {r.key for r in mine} == {U1, U2}
    assert [(r.key, r.input_tokens) for r in theirs] == [("usage-report-foreign", 77777)]


def test_group_by_user_sums_per_user_with_names_and_excludes_out_of_range_days(db):
    _seed(db)
    body = _get(f"{Q}&group_by=user").json()
    rows = {r["key"]: r for r in body["rows"]}
    assert set(rows) == {U1, U2}
    assert rows[U1]["label"] == "张三" and rows[U2]["label"] == U2
    assert rows[U1]["input_tokens"] == 1700 and rows[U1]["output_tokens"] == 170
    assert rows[U1]["cache_read_tokens"] == 3 and rows[U1]["requests"] == 9
    assert rows[U1]["estimated_requests"] == 3
    assert [r["key"] for r in body["rows"]] == [U1, U2]


def test_group_by_day_and_model(db):
    _seed(db)
    days = _get(f"{Q}&group_by=day").json()["rows"]
    assert [r["key"] for r in days] == [str(TODAY - timedelta(days=1)), str(TODAY)]
    assert days[1]["input_tokens"] == 1300
    models = {r["key"]: r["input_tokens"] for r in _get(f"{Q}&group_by=model").json()["rows"]}
    assert models == {"m-a": 1800, "m-b": 200}


def test_the_quota_is_returned_for_the_chart_line(db):
    assert _get(Q).json()["daily_token_quota"] is None
    ai_agent.save_settings(db, AiGatewaySettingsSave(daily_token_quota=50_000), actor="t")
    db.commit()
    assert _get(Q).json()["daily_token_quota"] == 50_000


def test_default_range_is_the_last_30_days_and_bad_ranges_are_rejected(db):
    body = _get().json()
    assert (date.fromisoformat(body["to"]) - date.fromisoformat(body["from"])).days == 29
    assert _get(f"from={TODAY}&to={TODAY - timedelta(days=1)}").status_code == 400
    assert _get(f"from={TODAY - timedelta(days=400)}&to={TODAY}").status_code == 400
    assert _get("group_by=nope").status_code == 422
