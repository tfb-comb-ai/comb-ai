# ruff: noqa: F811  pytest
from __future__ import annotations

from datetime import date, timedelta

import pytest
from sqlalchemy import delete, select

from contracts.errors import ForbiddenError
from db.models import (
    AiTenantPolicy,
    AiUsageDaily,
    AppUser,
    AuditLog,
    TenantSnapshotReader,
)
from modules.governance import ai_agent
from modules.governance.tokens import Principal
from tests.test_llm_gateway import ACTOR, _client_and_headers, _configure, db  # noqa: F401

pytestmark = pytest.mark.integration

PATH = "/api/v1/admin/ai-tenants"
OLD = date(2001, 1, 30)


def _save(client, headers, tenant: str, **body):
    return client.put(f"{PATH}/{tenant}", json=body, headers=headers)


def test_operator_enables_a_tenant_with_models_and_a_cap(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    audited = lambda: len(  # noqa: E731
        db.scalars(
            select(AuditLog).where(AuditLog.action == "ai_tenant.save", AuditLog.resource == "t1")
        ).all()
    )
    before = audited()
    response = _save(
        client, headers, "t1", enabled=True, model_ids=[model.id], daily_token_quota=1000
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["tenant_id"] == "t1" and body["enabled"] is True
    assert body["model_ids"] == [model.id] and body["daily_token_quota"] == 1000
    listed = client.get(PATH, headers=headers).json()
    assert [row["tenant_id"] for row in listed] == ["t1"]
    db.expire_all()
    row = db.get(AiTenantPolicy, "t1")
    assert row is not None and row.enabled and row.model_ids == [model.id]

    assert audited() == before + 1

    who = Principal(actor_type="user", actor_id="u1", role="viewer", tenant_id="t1")
    assert ai_agent.resolve(db, who, None).model.id == model.id


def test_enabling_needs_existing_models(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    assert (
        _save(client, headers, "t1", enabled=True, model_ids=[], daily_token_quota=None).status_code
        == 400
    )
    missing = _save(
        client, headers, "t1", enabled=True, model_ids=[model.id, 987654], daily_token_quota=None
    )
    assert missing.status_code == 400 and "987654" in missing.text

    assert (
        _save(
            client, headers, "t1", enabled=False, model_ids=[987654], daily_token_quota=None
        ).status_code
        == 200
    )

    assert client.get(PATH, headers=headers).json()[0]["model_ids"] == []


def test_default_tenant_cannot_get_a_policy(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    body = {"enabled": True, "model_ids": [model.id], "daily_token_quota": None}
    response = client.put(f"{PATH}/default", json=body, headers=headers)
    assert response.status_code == 400 and "默认租户" in response.text
    assert client.put(f"{PATH}/a%20b", json=body, headers=headers).status_code == 400


def test_the_cap_must_be_given_explicitly(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    forgot = client.put(
        f"{PATH}/t1", json={"enabled": True, "model_ids": [model.id]}, headers=headers
    )
    assert forgot.status_code == 422
    zero = _save(client, headers, "t1", enabled=True, model_ids=[model.id], daily_token_quota=0)
    assert zero.status_code == 422
    unlimited = _save(
        client, headers, "t1", enabled=True, model_ids=[model.id], daily_token_quota=None
    )
    assert unlimited.status_code == 200 and unlimited.json()["daily_token_quota"] is None


def test_listing_flags_unknown_tenants_and_a_missing_query_replica(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    db.add(AppUser(id="tenant-list-u1", tenant_id="t1", code="zhang", role="viewer"))
    db.add(
        TenantSnapshotReader(
            tenant_id="t1", role="r_t1_test", data_source="tenant_t1_test", password_enc="x"
        )
    )
    db.commit()
    try:
        _save(client, headers, "t1", enabled=True, model_ids=[model.id], daily_token_quota=None)
        _save(client, headers, "ghost", enabled=True, model_ids=[model.id], daily_token_quota=None)
        rows = {row["tenant_id"]: row for row in client.get(PATH, headers=headers).json()}
        assert rows["t1"]["has_users"] is True and rows["t1"]["query_replica_ready"] is True
        assert rows["ghost"]["has_users"] is False
        assert rows["ghost"]["query_replica_ready"] is False
    finally:
        db.execute(delete(AppUser).where(AppUser.id == "tenant-list-u1"))
        db.execute(delete(TenantSnapshotReader).where(TenantSnapshotReader.tenant_id == "t1"))
        db.commit()


def test_listing_shows_todays_usage_per_tenant(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    _save(client, headers, "t1", enabled=True, model_ids=[model.id], daily_token_quota=500)
    from modules.governance import ai_usage

    for actor, tokens in (("a1", 60), ("a2", 40)):
        ai_usage.record(
            db, tenant_id="t1", actor_id=actor, model="m", input_tokens=tokens,
            cache_read_tokens=0, cache_write_tokens=0, output_tokens=0, estimated=False,
        )  # fmt: skip
    db.commit()
    assert client.get(PATH, headers=headers).json()[0]["used_today"] == 100


def test_usage_by_tenant_adds_up_every_tenant(db):
    _configure(db)
    client, headers = _client_and_headers("admin")
    for tenant, actor, tokens in (
        ("t1", "a1", 100),
        ("t1", "a2", 50),
        ("t2", "a3", 7),
        ("default", ACTOR, 3),
    ):
        db.add(
            AiUsageDaily(
                tenant_id=tenant, actor_id=actor, day=OLD, model="m", input_tokens=tokens,
                cache_read_tokens=0, cache_write_tokens=0, output_tokens=0, requests=1,
                estimated_requests=0,
            )
        )  # fmt: skip
    db.commit()
    window = f"from={OLD - timedelta(days=1)}&to={OLD}"
    body = client.get(f"/api/v1/admin/ai-usage?{window}&group_by=tenant", headers=headers).json()
    assert {r["key"]: r["input_tokens"] for r in body["rows"]} == {"t1": 150, "t2": 7, "default": 3}

    mine = client.get(f"/api/v1/admin/ai-usage?{window}&group_by=user", headers=headers).json()
    assert {r["key"]: r["input_tokens"] for r in mine["rows"]} == {ACTOR: 3}


def test_deleting_a_policy_closes_the_tenant(db):
    model = _configure(db)
    client, headers = _client_and_headers("admin")
    _save(client, headers, "t1", enabled=True, model_ids=[model.id], daily_token_quota=None)
    who = Principal(actor_type="user", actor_id="u1", role="viewer", tenant_id="t1")
    assert ai_agent.require_tenant_enabled(db, who) is not None
    assert client.delete(f"{PATH}/t1", headers=headers).status_code == 204
    assert client.delete(f"{PATH}/t1", headers=headers).status_code == 204
    db.expire_all()
    with pytest.raises(ForbiddenError):
        ai_agent.require_tenant_enabled(db, who)
