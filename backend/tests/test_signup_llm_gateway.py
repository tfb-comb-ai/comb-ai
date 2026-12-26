from __future__ import annotations

import json
import math
import threading
import time
from datetime import timedelta
from uuid import uuid4

import anyio
import pytest
from sqlalchemy import create_engine, delete, select, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from contracts.user import UserTokenCreate
from core.settings import get_settings
from db.models import AiUsageDaily, AppUser, SystemSignup, UserToken
from db.session import session_scope
from modules.governance import ai_usage, llm_gateway, signup, users
from modules.governance.tokens import Principal, issue_token
from tests.test_llm_gateway import (
    BODY,
    CLAUDE,
    CLAUDE_BODY,
    PATH,
    _configure,
    _sse_response,
    db,  # noqa: F401
)
from tests.test_llm_gateway import _upstream as upstream

pytestmark = pytest.mark.integration


@pytest.fixture
def people(db, monkeypatch):  # noqa: F811
    monkeypatch.setenv("ASSISTANT_SECRET_KEY", "assistant-key-for-tests")
    get_settings.cache_clear()
    db.execute(text("DELETE FROM system_signup"))
    db.execute(delete(AiUsageDaily).where(AiUsageDaily.tenant_id == ai_usage.SIGNUP_TOTAL))
    made = []
    for self_signup in (True, False):
        user = AppUser(code="llm-" + uuid4().hex[:12], role="viewer", enabled=True)
        user.self_signup = self_signup
        db.add(user)
        made.append(user)
    db.commit()
    yield made
    ids = [u.id for u in made]
    db.rollback()
    db.execute(delete(AiUsageDaily).where(AiUsageDaily.actor_id.in_(ids)))
    db.execute(delete(UserToken).where(UserToken.user_id.in_(ids)))
    db.execute(delete(AppUser).where(AppUser.id.in_(ids)))
    db.execute(text("DELETE FROM system_signup"))
    db.execute(delete(AiUsageDaily).where(AiUsageDaily.tenant_id == ai_usage.SIGNUP_TOTAL))
    db.commit()


def _client():
    from fastapi.testclient import TestClient

    from apps.api.main import create_app

    return TestClient(create_app())


def _login(user: AppUser) -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=user.id, role=user.role)
    return {"Authorization": f"Bearer {token}"}


def _assistant(user: AppUser) -> dict[str, str]:

    headers = _login(user)
    proof = signup._assistant_proof(headers["Authorization"].removeprefix("Bearer "))
    assert proof is not None
    return {**headers, "X-Shuzi-Assistant-Proof": proof}


def _pat(db, user: AppUser) -> str:  # noqa: F811
    token, _ = users.create_token(db, user, UserTokenCreate(name="t"))
    db.commit()
    return token


def _use(db, user: AppUser, tokens: int) -> None:  # noqa: F811
    ai_usage.record(
        db,
        tenant_id="default",
        actor_id=user.id,
        model="m",
        input_tokens=tokens,
        cache_read_tokens=0,
        cache_write_tokens=0,
        output_tokens=0,
        estimated=False,
    )
    db.commit()


def _rows(db, user: AppUser) -> dict[str, int]:  # noqa: F811
    db.expire_all()
    return {
        r.model: r.input_tokens + r.output_tokens
        for r in db.scalars(select(AiUsageDaily).where(AiUsageDaily.actor_id == user.id))
    }


def test_access_tokens_are_refused_for_signup_accounts_only(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup, normal = people
    client = _client()
    pat = _pat(db, signup)
    refused = client.post(PATH, json=BODY, headers={"Authorization": f"Bearer {pat}"})
    assert refused.status_code == 403
    assert refused.json()["error"]["params"]["reason"] == "llm_token_denied"
    claude = client.post(CLAUDE, json=CLAUDE_BODY, headers={"x-api-key": pat})
    assert claude.status_code == 403 and claude.json()["type"] == "error"
    assert _rows(db, signup) == {}

    ok = client.post(PATH, json=BODY, headers={"Authorization": f"Bearer {_pat(db, normal)}"})
    assert ok.status_code == 200, ok.text


def test_signup_login_token_needs_the_assistant_proof(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup_user, normal = people
    client = _client()
    for headers in (
        _login(signup_user),
        {**_login(signup_user), "X-Shuzi-Assistant-Proof": "0" * 64},
        {
            **_login(signup_user),
            "X-Shuzi-Assistant-Proof": _assistant(normal)["X-Shuzi-Assistant-Proof"],
        },
    ):
        refused = client.post(PATH, json=BODY, headers=headers)
        assert refused.status_code == 403, refused.text
        assert refused.json()["error"]["params"]["reason"] == "llm_token_denied"
    claude = client.post(CLAUDE, json=CLAUDE_BODY, headers=_login(signup_user))
    assert claude.status_code == 403 and claude.json()["type"] == "error"

    pat = _pat(db, signup_user)
    proof = signup._assistant_proof(pat)
    via = {"Authorization": f"Bearer {pat}", "X-Shuzi-Assistant-Proof": proof}
    assert client.post(PATH, json=BODY, headers=via).status_code == 403
    assert _rows(db, signup_user) == {}

    assert client.post(PATH, json=BODY, headers=_login(normal)).status_code == 200


def test_login_token_works_within_quota_and_hold_is_released(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup, _ = people
    response = _client().post(PATH, json=BODY, headers=_assistant(signup))
    assert response.status_code == 200, response.text
    assert _rows(db, signup) == {"m": 18, ai_usage.RESERVED: 0}


def test_quota_is_per_signup_account(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup, normal = people
    _use(db, signup, 200_000)
    _use(db, normal, 200_000)
    client = _client()
    over = client.post(PATH, json=BODY, headers=_assistant(signup))
    assert over.status_code == 429
    assert over.json()["error"]["params"]["reason"] == "llm_quota"
    assert "200000" in over.json()["error"]["message"]
    claude = client.post(CLAUDE, json=CLAUDE_BODY, headers=_assistant(signup))
    assert claude.status_code == 429 and claude.json()["type"] == "error"

    assert client.post(PATH, json=BODY, headers=_login(normal)).status_code == 200


def test_limit_is_configurable_and_zero_disables(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup, _ = people
    admin = {
        "Authorization": f"Bearer {issue_token(actor_type='user', actor_id='boss', role='admin')}"
    }
    client = _client()
    policy = "/api/v1/admin/signup-policy"
    assert client.get(policy, headers=admin).json()["llm_daily_tokens"] == 200_000
    assert client.put(policy, json={"llm_daily_tokens": 0}, headers=admin).status_code == 200

    assert client.put(policy, json={"enabled": False}, headers=admin).status_code == 200
    assert db.scalar(select(SystemSignup.llm_daily_tokens)) == 0
    refused = client.post(PATH, json=BODY, headers=_assistant(signup))
    assert refused.status_code == 403
    assert refused.json()["error"]["params"]["reason"] == "llm_disabled"


def test_hold_counts_in_flight_calls(db, people):  # noqa: F811

    signup, _ = people
    who = {"tenant_id": "default", "actor_id": signup.id}
    day = ai_usage.reserve(db, **who, limit=1000, tokens=1000)
    db.commit()
    assert day is not None
    assert ai_usage.reserve(db, **who, limit=1000, tokens=10) is None
    db.rollback()
    ai_usage.release(db, **who, day=day, tokens=1000)
    db.commit()
    assert ai_usage.reserve(db, **who, limit=1000, tokens=10) is not None
    db.commit()


@pytest.mark.parametrize("bad", [-1, 0, None, "abc", True])
def test_signup_output_limit_must_be_positive(db, people, bad):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup_user, normal = people
    client = _client()
    for path, body in ((PATH, BODY), (CLAUDE, CLAUDE_BODY)):
        refused = client.post(
            path, json={**body, "max_tokens": bad}, headers=_assistant(signup_user)
        )
        assert refused.status_code == 400, refused.text
    chat = client.post(
        PATH, json={**BODY, "max_completion_tokens": bad}, headers=_assistant(signup_user)
    )
    assert chat.status_code == 400
    assert _rows(db, signup_user) == {}

    expected = 200 if bad in (0, None) else 400
    assert (
        client.post(PATH, json={**BODY, "max_tokens": bad}, headers=_login(normal)).status_code
        == expected
    )


def test_signup_gets_one_choice_and_hold_takes_the_larger_limit(db, people, monkeypatch):  # noqa: F811
    _configure(db)
    seen: list = []
    upstream(_sse_response, seen)
    signup_user, normal = people
    held: list[int] = []
    real = ai_usage.reserve
    monkeypatch.setattr(
        ai_usage, "reserve", lambda s, **kw: held.append(kw["tokens"]) or real(s, **kw)
    )
    client = _client()
    body = {**BODY, "n": 8, "max_tokens": 10, "max_completion_tokens": 50}
    assert client.post(PATH, json=body, headers=_assistant(signup_user)).status_code == 200
    assert "n" not in seen[-1]["body"]
    chars = len(json.dumps(BODY["messages"], ensure_ascii=False)) + len("[]")
    assert held == [math.ceil(chars / 2) + 50]
    assert client.post(PATH, json=body, headers=_login(normal)).status_code == 200
    assert seen[-1]["body"]["n"] == 8
    assert len(held) == 1


def test_concurrent_holds_cannot_overshoot(db, people):  # noqa: F811

    signup_user, _ = people

    uid = signup_user.id
    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    start = threading.Barrier(10)
    won: list[bool] = []
    errors: list[BaseException] = []

    def one() -> None:
        try:
            with Session(engine) as s:
                start.wait()
                day = ai_usage.reserve(s, tenant_id="default", actor_id=uid, limit=1000, tokens=300)
                s.commit()
                won.append(day is not None)
        except BaseException as exc:
            errors.append(exc)

    threads = [threading.Thread(target=one) for _ in range(10)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    engine.dispose()
    assert errors == [] and len(won) == 10
    assert won.count(True) == 4
    assert _rows(db, signup_user) == {ai_usage.RESERVED: 1200}


def test_disconnect_while_reserving_still_releases(db, people, monkeypatch):  # noqa: F811

    _configure(db)
    upstream(_sse_response)
    signup_user, _ = people
    principal = Principal(actor_type="user", actor_id=signup_user.id, role="viewer", assistant=True)
    real = llm_gateway._hold

    def slow(*args):
        out = real(*args)
        time.sleep(0.5)
        return out

    monkeypatch.setattr(llm_gateway, "_hold", slow)
    plan = llm_gateway._prepare(principal, dict(BODY), session_scope)

    async def main() -> None:
        async def consume() -> None:
            async for _ in llm_gateway._relay(principal, plan, session_scope):
                pass

        async with anyio.create_task_group() as tg:
            tg.start_soon(consume)
            await anyio.sleep(0.1)
            tg.cancel_scope.cancel()

    anyio.run(main)
    assert _rows(db, signup_user).get(ai_usage.RESERVED) == 0


def _total(db, day=None) -> int | None:  # noqa: F811
    db.expire_all()
    return db.scalar(
        select(AiUsageDaily.input_tokens).where(
            AiUsageDaily.tenant_id == ai_usage.SIGNUP_TOTAL,
            AiUsageDaily.day == (day or ai_usage._today()),
        )
    )


def _seed_total(db, tokens: int, day=None) -> None:  # noqa: F811
    ai_usage.reserve_total(db, day=day or ai_usage._today(), limit=10**12, tokens=tokens)
    db.commit()


def test_total_counts_signup_accounts_only(db, people):  # noqa: F811

    _configure(db)
    upstream(_sse_response)
    signup_user, normal = people
    client = _client()
    assert client.post(PATH, json=BODY, headers=_assistant(signup_user)).status_code == 200
    assert _total(db) == 18
    assert client.post(PATH, json=BODY, headers=_login(normal)).status_code == 200
    assert _total(db) == 18


def test_total_limit_stops_all_signup_accounts(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup_user, normal = people
    _seed_total(db, signup.LLM_TOTAL_DAILY_TOKENS)
    client = _client()
    over = client.post(PATH, json=BODY, headers=_assistant(signup_user))
    assert over.status_code == 429
    error = over.json()["error"]
    assert error["params"]["reason"] == "llm_quota_total"
    assert error["message"] == signup.LLM_TOTAL
    assert _rows(db, signup_user) == {}
    assert _total(db) == signup.LLM_TOTAL_DAILY_TOKENS

    assert client.post(PATH, json=BODY, headers=_login(normal)).status_code == 200


def test_total_limit_setting_takes_effect(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup_user, _ = people
    admin = {
        "Authorization": f"Bearer {issue_token(actor_type='user', actor_id='boss', role='admin')}"
    }
    client = _client()
    policy = "/api/v1/admin/signup-policy"
    assert client.get(policy, headers=admin).json()["llm_total_daily_tokens"] == 10_000_000
    _seed_total(db, 500)
    assert (
        client.put(policy, json={"llm_total_daily_tokens": 500}, headers=admin).status_code == 200
    )
    assert client.put(policy, json={"enabled": False}, headers=admin).status_code == 200
    assert db.scalar(select(SystemSignup.llm_total_daily_tokens)) == 500
    over = client.post(PATH, json=BODY, headers=_assistant(signup_user))
    assert over.json()["error"]["params"]["reason"] == "llm_quota_total"
    assert (
        client.put(policy, json={"llm_total_daily_tokens": 501}, headers=admin).status_code == 200
    )
    assert client.post(PATH, json=BODY, headers=_assistant(signup_user)).status_code == 200
    assert client.put(policy, json={"llm_total_daily_tokens": 0}, headers=admin).status_code == 200
    refused = client.post(PATH, json=BODY, headers=_assistant(signup_user))
    assert refused.status_code == 403
    assert refused.json()["error"]["params"]["reason"] == "llm_disabled"


def test_total_limit_resets_next_day(db, people):  # noqa: F811
    _configure(db)
    upstream(_sse_response)
    signup_user, _ = people
    yesterday = ai_usage._today() - timedelta(days=1)
    _seed_total(db, 10**9, day=yesterday)
    assert _client().post(PATH, json=BODY, headers=_assistant(signup_user)).status_code == 200
    assert _total(db) == 18


def test_concurrent_total_holds_cannot_overshoot(db, people):  # noqa: F811

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    start = threading.Barrier(10)
    won: list[bool] = []
    errors: list[BaseException] = []
    day = ai_usage._today()

    def one() -> None:
        try:
            with Session(engine) as s:
                start.wait()
                won.append(ai_usage.reserve_total(s, day=day, limit=1000, tokens=300))
                s.commit()
        except BaseException as exc:
            errors.append(exc)

    threads = [threading.Thread(target=one) for _ in range(10)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    engine.dispose()
    assert errors == [] and won.count(True) == 4
    assert _total(db) == 1200
