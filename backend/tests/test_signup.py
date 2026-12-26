from __future__ import annotations

import re
import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from core import mail
from db.models import AppUser, LegalConsent, SignupCode, SystemSignup
from db.session import session_scope
from modules.governance import signup
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration


def _token(role: str = "admin", user: str = "boss") -> dict[str, str]:
    return {"Authorization": f"Bearer {issue_token(actor_type='user', actor_id=user, role=role)}"}


POLICY = "/api/v1/admin/signup-policy"
CODE = "/api/v1/auth/signup/code"
SIGNUP = "/api/v1/auth/signup"


@pytest.fixture
def api(monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[TestClient, str, list[dict[str, Any]]]]:
    from apps.api.main import create_app

    sent: list[dict[str, Any]] = []

    def fake_send(settings: Any, **kw: Any) -> int:
        sent.append(kw)
        return 1

    monkeypatch.setattr(mail, "send", fake_send)
    tag = uuid.uuid4().hex[:8]
    with session_scope() as session:
        session.execute(text("DELETE FROM system_signup"))
    with TestClient(create_app()) as client:
        yield client, tag, sent
    with session_scope() as session:
        session.execute(text("DELETE FROM system_signup"))
        session.execute(text("DELETE FROM signup_code WHERE email LIKE :p"), {"p": f"%{tag}%"})
        ids = list(session.scalars(select(AppUser.id).where(AppUser.email.like(f"%{tag}%"))))
        if ids:
            session.execute(text("DELETE FROM workspace WHERE owner_id = ANY(:i)"), {"i": ids})
            session.execute(
                text("DELETE FROM workspace_person WHERE user_id = ANY(:i)"), {"i": ids}
            )
            session.execute(text("DELETE FROM app_user WHERE id = ANY(:i)"), {"i": ids})


def _open(client: TestClient, **extra: Any) -> None:
    saved = client.put(POLICY, json={"enabled": True, **extra}, headers=_token())
    assert saved.status_code == 200, saved.text


def _ip(n: int | str) -> dict[str, str]:
    return {"X-Real-IP": f"10.9.{n}.1"}


def _code_of(sent: list[dict[str, Any]]) -> str:
    match = re.search(r"\b(\d{6})\b", sent[-1]["subject"])
    assert match, sent[-1]
    return match.group(1)


def _register(client: TestClient, sent: list[dict[str, Any]], email: str, ip: int = 1) -> Any:
    assert client.post(CODE, json={"email": email}, headers=_ip(ip)).status_code == 204
    body = {"email": email, "code": _code_of(sent), "password": "hunter2hunter2"}
    return client.post(SIGNUP, json=body, headers=_ip(ip))


def _bearer(pair: dict[str, Any]) -> dict[str, str]:
    return {"Authorization": f"Bearer {pair['access_token']}"}


def test_closed_by_default(api):
    client, tag, sent = api
    assert client.get("/api/v1/auth/signup").json() == {
        "enabled": False,
        "turnstile_site_key": "",
        "providers": [],
    }
    assert client.get(POLICY, headers=_token()).json()["enabled"] is False
    email = f"a{tag}@example.com"
    denied = client.post(CODE, json={"email": email})
    assert (
        denied.status_code == 403 and denied.json()["error"]["params"]["reason"] == "signup_closed"
    )
    body = {"email": email, "code": "123456", "password": "hunter2hunter2"}
    assert client.post(SIGNUP, json=body).status_code == 403
    assert sent == []


SITE_KEY = "0x4AAAAAAAtestsitekey"
SECRET = "0x4AAAAAAAtest-secret-value"


@pytest.fixture
def human(api, monkeypatch: pytest.MonkeyPatch):

    client, _, _ = api
    asked: list[tuple[str, str, str]] = []

    def fake(secret: str, token: str, peer: str) -> bool:
        asked.append((secret, token, peer))
        if token == "down":
            raise httpx.ConnectTimeout("timed out")
        return token == "good"

    monkeypatch.setattr(signup, "_siteverify", fake)
    _open(
        client,
        turnstile_enabled=True,
        turnstile_site_key=SITE_KEY,
        turnstile_secret=SECRET,
    )
    return asked


def test_turnstile_off_by_default_needs_no_token(api):
    client, tag, _ = api
    _open(client)
    policy = client.get(POLICY, headers=_token()).json()
    assert policy["turnstile_enabled"] is False and policy["turnstile_secret_set"] is False
    assert client.get("/api/v1/auth/signup").json()["turnstile_site_key"] == ""
    got = client.post(CODE, json={"email": f"off{tag}@example.com"}, headers=_ip(20))
    assert got.status_code == 204, got.text


def test_turnstile_settings(api):
    client, _, _ = api

    incomplete = client.put(
        POLICY,
        json={"enabled": True, "turnstile_enabled": True, "turnstile_site_key": SITE_KEY},
        headers=_token(),
    )
    assert incomplete.status_code == 400
    assert incomplete.json()["error"]["params"]["reason"] == "turnstile_incomplete"
    _open(client, turnstile_enabled=True, turnstile_site_key=SITE_KEY, turnstile_secret=SECRET)
    policy = client.get(POLICY, headers=_token())

    assert SECRET not in policy.text
    assert policy.json()["turnstile_secret_set"] is True
    with session_scope() as session:
        row = session.get(SystemSignup, 1)
        assert row.turnstile_secret_enc and SECRET not in row.turnstile_secret_enc
    assert client.get("/api/v1/auth/signup").json() == {
        "enabled": True,
        "turnstile_site_key": SITE_KEY,
        "providers": [],
    }

    _open(client, turnstile_enabled=True, turnstile_site_key=SITE_KEY)
    assert client.get(POLICY, headers=_token()).json()["turnstile_secret_set"] is True

    _open(client)
    assert client.get("/api/v1/auth/signup").json()["turnstile_site_key"] == ""


def test_turnstile_required_when_on(api, human):
    client, tag, sent = api
    email = f"bot{tag}@example.com"

    def reason(response: Any) -> str:
        assert response.status_code == 403, response.text
        return response.json()["error"]["params"]["reason"]

    assert reason(client.post(CODE, json={"email": email}, headers=_ip(21))) == "captcha_required"
    bad = {"email": email, "turnstile_token": "forged"}
    assert reason(client.post(CODE, json=bad, headers=_ip(21))) == "captcha_failed"
    down = {"email": email, "turnstile_token": "down"}
    assert reason(client.post(CODE, json=down, headers=_ip(21))) == "captcha_unavailable"
    assert sent == []

    assert human[-1] == (SECRET, "down", "10.9.21.1")

    ok = {"email": email, "turnstile_token": "good"}
    assert client.post(CODE, json=ok, headers=_ip(21)).status_code == 204
    body = {"email": email, "code": _code_of(sent), "password": "hunter2hunter2"}
    assert reason(client.post(SIGNUP, json=body, headers=_ip(21))) == "captcha_required"
    forged = {**body, "turnstile_token": "forged"}
    assert reason(client.post(SIGNUP, json=forged, headers=_ip(21))) == "captcha_failed"
    done = client.post(SIGNUP, json={**body, "turnstile_token": "good"}, headers=_ip(21))
    assert done.status_code == 200, done.text


def test_turnstile_failures_still_count_toward_rate_limit(api, human, monkeypatch):

    client, tag, sent = api
    from apps.api.routers import auth

    monkeypatch.setattr(
        auth, "SIGNUP_CODE_PER_IP", auth.SharedThrottle(f"signup-ip-{tag}", 20, 3600)
    )
    for i in range(20):
        got = client.post(
            CODE, json={"email": f"b{i}{tag}@example.com", "turnstile_token": "x"}, headers=_ip(22)
        )
        assert got.status_code == 403, (i, got.text)
    asked = len(human)
    blocked = client.post(
        CODE, json={"email": f"bz{tag}@example.com", "turnstile_token": "good"}, headers=_ip(22)
    )
    assert blocked.status_code == 429
    assert len(human) == asked and sent == []


def test_failed_captcha_does_not_use_up_someone_elses_email(api, human):

    client, tag, sent = api
    victim = f"victim{tag}@example.com"
    for i in range(8):
        forged = {"email": victim, "turnstile_token": "forged"}
        assert client.post(CODE, json=forged, headers=_ip(f"5{i}")).status_code == 403
    ok = {"email": victim, "turnstile_token": "good"}
    assert client.post(CODE, json=ok, headers=_ip(60)).status_code == 204, sent


def test_register_rate_limited_by_address_before_turnstile(api, human, monkeypatch):

    client, tag, _ = api
    from apps.api.routers import auth

    monkeypatch.setattr(
        auth, "SIGNUP_REG_PER_IP", auth.SharedThrottle(f"signup-reg-ip-{tag}", 5, 3600)
    )
    for i in range(5):
        body = {"email": f"r{i}{tag}@example.com", "code": "123456", "password": "hunter2hunter2"}
        got = client.post(SIGNUP, json={**body, "turnstile_token": "x"}, headers=_ip(23))
        assert got.status_code == 403, (i, got.text)
    asked = len(human)
    body = {"email": f"rz{tag}@example.com", "code": "123456", "password": "hunter2hunter2"}
    blocked = client.post(SIGNUP, json={**body, "turnstile_token": "good"}, headers=_ip(23))
    assert blocked.status_code == 429
    assert len(human) == asked


def test_undecryptable_secret_is_unavailable_not_500(api, human):
    client, tag, sent = api
    with session_scope() as session:
        session.execute(text("UPDATE system_signup SET turnstile_secret_enc = 'not-fernet'"))
    got = client.post(
        CODE, json={"email": f"k{tag}@example.com", "turnstile_token": "good"}, headers=_ip(24)
    )
    assert got.status_code == 403, got.text
    assert got.json()["error"]["params"]["reason"] == "captcha_unavailable"
    assert sent == []


def test_policy_is_admin_only(api):
    client, _, _ = api
    viewer = {
        "Authorization": f"Bearer {issue_token(actor_type='user', actor_id='v', role='viewer')}"
    }
    assert client.get(POLICY, headers=viewer).status_code == 403
    assert client.put(POLICY, json={"enabled": True}, headers=viewer).status_code == 403


def test_domain_whitelist(api):
    client, tag, sent = api
    _open(client, domain_restricted=True, domains=["@OK.example ", "ok.example"])
    assert client.get(POLICY, headers=_token()).json()["domains"] == ["ok.example"]
    bad = client.post(CODE, json={"email": f"x{tag}@bad.example"}, headers=_ip(2))
    assert (
        bad.status_code == 403 and bad.json()["error"]["params"]["reason"] == "domain_not_allowed"
    )

    assert client.post(CODE, json={"email": f"x{tag}@a.ok.example"}).status_code == 403

    good = client.post(CODE, json={"email": f"  X{tag}@OK.Example "}, headers=_ip(2))
    assert good.status_code == 204, good.text
    assert sent[-1]["to"] == [f"x{tag}@ok.example"]

    _open(client)
    assert (
        client.post(CODE, json={"email": f"y{tag}@bad.example"}, headers=_ip(2)).status_code == 204
    )


def test_register_logs_in_and_code_is_one_time(api):
    client, tag, sent = api
    _open(client)
    email = f"new{tag}@example.com"
    assert client.post(CODE, json={"email": email}, headers=_ip(3)).status_code == 204
    code = _code_of(sent)
    with session_scope() as session:
        row = session.get(SignupCode, email)
        assert row is not None and code not in row.code_hash
    wrong = "000000" if code != "000000" else "111111"
    body = {"email": email, "code": wrong, "password": "hunter2hunter2"}
    assert client.post(SIGNUP, json=body, headers=_ip(3)).status_code == 400
    done = client.post(SIGNUP, json={**body, "code": code}, headers=_ip(3))
    assert done.status_code == 200, done.text
    me = client.get("/api/v1/auth/me", headers=_bearer(done.json())).json()
    assert me["role"] == "viewer"
    with session_scope() as session:
        user = session.get(AppUser, me["actor_id"])
        assert user.self_signup and user.email_verified and user.email == email

    again = client.post(SIGNUP, json={**body, "code": code}, headers=_ip(3))
    assert again.status_code == 400
    login = client.post(
        "/api/v1/auth/password", data={"username": email, "password": "hunter2hunter2"}
    )
    assert login.status_code == 200, login.text


def test_expired_and_too_many_attempts(api):
    client, tag, sent = api
    _open(client)
    email = f"exp{tag}@example.com"
    client.post(CODE, json={"email": email}, headers=_ip(4))
    code = _code_of(sent)
    with session_scope() as session:
        session.get(SignupCode, email).expires_at = datetime.now(timezone.utc) - timedelta(
            seconds=1
        )
    body = {"email": email, "code": code, "password": "hunter2hunter2"}
    assert client.post(SIGNUP, json=body, headers=_ip(4)).status_code == 400

    email = f"try{tag}@example.com"
    client.post(CODE, json={"email": email}, headers=_ip(4))
    code = _code_of(sent)
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        bad = {"email": email, "code": wrong, "password": "hunter2hunter2"}
        assert client.post(SIGNUP, json=bad, headers=_ip(4)).status_code == 400

    assert client.post(SIGNUP, json={**bad, "code": code}, headers=_ip(4)).status_code == 400


def test_rate_limits(api, monkeypatch):
    client, tag, _ = api
    _open(client)
    email = f"rate{tag}@example.com"
    assert client.post(CODE, json={"email": email}, headers=_ip(5)).status_code == 204

    assert client.post(CODE, json={"email": email}, headers=_ip(5)).status_code == 429

    for _ in range(3):
        with session_scope() as session:
            session.execute(
                text(
                    "UPDATE signup_code SET created_at = now() - interval '2 minutes' WHERE email = :e"
                ),
                {"e": email},
            )
        assert client.post(CODE, json={"email": email}, headers=_ip(6)).status_code == 204
    with session_scope() as session:
        session.execute(
            text(
                "UPDATE signup_code SET created_at = now() - interval '2 minutes' WHERE email = :e"
            ),
            {"e": email},
        )
    assert client.post(CODE, json={"email": email}, headers=_ip(7)).status_code == 429

    from apps.api.routers import auth

    monkeypatch.setattr(
        auth, "SIGNUP_CODE_PER_IP", auth.SharedThrottle(f"signup-ip-{tag}", 20, 3600)
    )
    for i in range(20):
        got = client.post(CODE, json={"email": f"ip{i}{tag}@example.com"}, headers=_ip(8))
        assert got.status_code == 204, (i, got.text)
    assert (
        client.post(CODE, json={"email": f"ipx{tag}@example.com"}, headers=_ip(8)).status_code
        == 429
    )


def test_registered_email_is_not_revealed_or_duplicated(api):
    client, tag, sent = api
    _open(client)
    email = f"dup{tag}@example.com"
    assert _register(client, sent, email, ip=9).status_code == 200

    again = client.post(CODE, json={"email": email.upper()}, headers=_ip(10))
    assert again.status_code == 204
    assert not re.search(r"\b\d{6}\b", sent[-1]["subject"] + sent[-1]["body"])
    assert client.post(CODE, json={"email": email}, headers=_ip(10)).status_code == 429
    body = {"email": email, "code": "123456", "password": "hunter2hunter2"}
    assert client.post(SIGNUP, json=body, headers=_ip(10)).status_code == 400
    with session_scope() as session:
        count = session.scalar(
            select(func.count()).select_from(AppUser).where(func.lower(AppUser.email) == email)
        )
        assert count == 1


def test_two_signups_cannot_see_each_other(api):
    client, tag, sent = api
    _open(client)
    a = _register(client, sent, f"alice{tag}@example.com", ip=11).json()
    b_email = f"bob{tag}@example.com"
    b = _register(client, sent, b_email, ip=12).json()

    a_spaces = client.get("/api/v1/spaces", headers=_bearer(a)).json()
    b_spaces = client.get("/api/v1/spaces", headers=_bearer(b)).json()
    assert [s["kind"] for s in a_spaces] == ["personal"]
    assert [s["kind"] for s in b_spaces] == ["personal"]
    a_space, b_space = a_spaces[0]["id"], b_spaces[0]["id"]
    assert a_space != b_space

    assert client.get(f"/api/v1/spaces/{b_space}/members", headers=_bearer(a)).status_code == 404
    assert client.get(f"/api/v1/spaces/{a_space}/members", headers=_bearer(b)).status_code == 404

    for who in (b_email, b_email.split("@")[0], f"nobody{tag}@example.com"):
        found = client.get(
            f"/api/v1/spaces/{a_space}/people", params={"q": who}, headers=_bearer(a)
        )
        pasted = client.post(
            f"/api/v1/spaces/{a_space}/people/resolve", json={"text": who}, headers=_bearer(a)
        )
        added = client.post(
            f"/api/v1/spaces/{a_space}/members/batch",
            json={"people": [who]},
            headers=_bearer(a),
        )
        for got in (found, pasted, added):
            assert got.status_code == 403, (who, got.text)
            assert b_email not in got.text and "bob" not in got.text

    admin_found = client.get(
        f"/api/v1/spaces/{a_space}/people", params={"q": b_email}, headers=_token()
    )
    assert admin_found.status_code == 200


def test_other_tenant_email_cannot_register_again(api):
    client, tag, sent = api
    _open(client)
    email = f"elsewhere{tag}@example.com"
    with session_scope() as session:
        session.add(AppUser(tenant_id=f"t{tag}", code=f"else{tag}", email=email, role="viewer"))
    assert client.post(CODE, json={"email": email}, headers=_ip(13)).status_code == 204
    assert not re.search(r"\b\d{6}\b", sent[-1]["subject"] + sent[-1]["body"])
    body = {"email": email, "code": "123456", "password": "hunter2hunter2"}
    assert client.post(SIGNUP, json=body, headers=_ip(13)).status_code == 400
    with session_scope() as session:
        session.execute(text("DELETE FROM app_user WHERE code = :c"), {"c": f"else{tag}"})


def test_same_code_submitted_twice_at_once_makes_one_user(api):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from contracts.signup import SignupRequest
    from modules.governance import signup

    client, tag, sent = api
    _open(client)
    email = f"race{tag}@example.com"
    assert client.post(CODE, json={"email": email}, headers=_ip(14)).status_code == 204
    request = SignupRequest(email=email, code=_code_of(sent), password="hunter2hunter2")
    gate = Barrier(2)

    def go() -> bool:
        gate.wait()
        try:
            with session_scope() as session:
                signup.register(session, request)
            return True
        except Exception:
            return False

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lambda _: go(), range(2)))
    assert sorted(results) == [False, True]
    with session_scope() as session:
        count = session.scalar(
            select(func.count()).select_from(AppUser).where(func.lower(AppUser.email) == email)
        )
        assert count == 1


def test_other_tenant_admin_cannot_touch_policy(api):
    client, tag, _ = api
    outsider = {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id="boss", role="admin", tenant_id=f"t{tag}")
    }
    assert client.get(POLICY, headers=outsider).status_code == 403
    assert client.put(POLICY, json={"enabled": True}, headers=outsider).status_code == 403
    assert client.get("/api/v1/auth/signup").json()["enabled"] is False


LEGAL = "/api/v1/auth/legal"
TERMS = {"version": "2026-12", "content_zh": "# 用户协议\n草稿", "content_en": "# Terms\nDraft"}
PRIVACY = {"version": "v1", "content_zh": "https://example.com/privacy", "content_en": ""}
VERSIONS = {"terms": "2026-12", "privacy": "v1"}


def test_legal_off_by_default_and_version_required(api):
    client, _, _ = api
    _open(client)
    assert client.get(LEGAL).json() == {"docs": []}
    policy = client.get(POLICY, headers=_token()).json()
    assert policy["legal_reconsent"] is False and policy["terms"]["content_zh"] == ""

    bad = client.put(
        POLICY,
        json={"enabled": True, "terms": {**TERMS, "version": ""}},
        headers=_token(),
    )
    assert bad.status_code == 422


def test_signup_requires_consent_and_records_it(api):
    client, tag, sent = api
    _open(client, terms=TERMS, privacy=PRIVACY)
    docs = client.get(LEGAL).json()["docs"]
    assert [(d["kind"], d["version"]) for d in docs] == [("terms", "2026-12"), ("privacy", "v1")]
    email = f"legal{tag}@example.com"
    assert client.post(CODE, json={"email": email}, headers=_ip(40)).status_code == 204
    body = {"email": email, "code": _code_of(sent), "password": "hunter2hunter2"}

    denied = client.post(SIGNUP, json=body, headers=_ip(40))
    assert denied.status_code == 403, denied.text
    assert denied.json()["error"]["params"]["reason"] == "legal_required"

    for seen in ({"terms": "2026-11", "privacy": "v1"}, {}):
        stale = client.post(
            SIGNUP, json={**body, "accept_legal": True, "legal_versions": seen}, headers=_ip(40)
        )
        assert stale.status_code == 409, stale.text
        assert stale.json()["error"]["params"]["reason"] == "legal_outdated"
    done = client.post(
        SIGNUP,
        json={**body, "accept_legal": True, "legal_versions": VERSIONS},
        headers={**_ip(40), "User-Agent": "legal-test-agent"},
    )
    assert done.status_code == 200, done.text
    me = client.get("/api/v1/auth/me", headers=_bearer(done.json())).json()
    with session_scope() as session:
        rows = session.scalars(
            select(LegalConsent).where(LegalConsent.user_id == me["actor_id"])
        ).all()
        assert sorted((r.kind, r.version) for r in rows) == [
            ("privacy", "v1"),
            ("terms", "2026-12"),
        ]
        assert all(r.ip == "10.9.40.1" and r.user_agent == "legal-test-agent" for r in rows)

    _open(client, terms={**TERMS, "version": "2027-01"}, privacy=PRIVACY)
    assert client.get(f"{LEGAL}/pending", headers=_bearer(done.json())).json() == {"docs": []}


def test_reconsent_after_version_change(api):
    client, tag, sent = api
    _open(client, terms=TERMS)
    email = f"again{tag}@example.com"
    assert client.post(CODE, json={"email": email}, headers=_ip(41)).status_code == 204
    body = {
        "email": email,
        "code": _code_of(sent),
        "password": "hunter2hunter2",
        "accept_legal": True,
        "legal_versions": {"terms": "2026-12"},
    }
    pair = client.post(SIGNUP, json=body, headers=_ip(41)).json()
    me = _bearer(pair)
    pat = client.post("/api/v1/users/me/tokens", json={"name": "t"}, headers=me)
    assert pat.status_code in (200, 201), pat.text
    by_pat = {"Authorization": f"Bearer {pat.json()['token']}"}
    _open(client, terms=TERMS, legal_reconsent=True)
    assert client.get(f"{LEGAL}/pending", headers=me).json() == {"docs": []}
    _open(client, terms={**TERMS, "version": "2027-01"}, privacy=PRIVACY, legal_reconsent=True)
    pending = client.get(f"{LEGAL}/pending", headers=me).json()["docs"]
    assert [(d["kind"], d["version"]) for d in pending] == [("terms", "2027-01"), ("privacy", "v1")]

    for headers in (me, by_pat):
        refused = client.get("/api/v1/users/me", headers=headers)
        assert refused.status_code == 403, refused.text
        assert refused.json()["error"]["params"]["reason"] == "legal_reconsent_required"
    assert client.get("/api/v1/auth/me", headers=me).status_code == 200

    assert client.get(POLICY, headers=_token()).status_code == 200

    stale = client.post(
        f"{LEGAL}/consent", json={"versions": {"terms": "2026-12", "privacy": "v1"}}, headers=me
    )
    assert stale.status_code == 409
    ok = client.post(
        f"{LEGAL}/consent", json={"versions": {"terms": "2027-01", "privacy": "v1"}}, headers=me
    )
    assert ok.status_code == 204, ok.text
    assert client.get(f"{LEGAL}/pending", headers=me).json() == {"docs": []}

    assert client.get("/api/v1/users/me", headers=me).status_code == 200
    assert client.get("/api/v1/users/me", headers=by_pat).status_code == 200

    assert client.post(f"{LEGAL}/consent", json={"versions": {}}).status_code == 401


def test_saving_without_legal_keeps_it(api):
    client, _, _ = api
    _open(client, terms=TERMS, privacy=PRIVACY)
    _open(client, domain_restricted=False)
    policy = client.get(POLICY, headers=_token()).json()
    assert policy["terms"]["version"] == "2026-12" and policy["privacy"]["version"] == "v1"


def test_reconsent_switch_off_costs_no_query_per_request(api):

    with session_scope() as session:
        assert signup.reconsent_required(session, "anyone") is False

    class NoDb:
        def __getattr__(self, name: str) -> Any:
            raise AssertionError(f"不该查库：{name}")

    assert signup.reconsent_required(NoDb(), "someone-else") is False  # type: ignore[arg-type]


def test_platform_admin_lifts_signup_limit(api):
    from db.models import AuditLog

    client, tag, sent = api
    _open(client)
    email = f"lift{tag}@example.com"
    assert _register(client, sent, email, ip=21).status_code == 200
    with session_scope() as session:
        user = session.scalars(select(AppUser).where(AppUser.email == email)).one()
        uid, code = user.id, user.code
        normal = AppUser(tenant_id="default", code=f"n{tag}", email=f"n{tag}@x.com", role="viewer")
        session.add(normal)
        session.flush()
        nid = normal.id
    path = f"/api/v1/users/{uid}/lift-signup"

    assert client.post(path, headers=_token(role="viewer", user="v")).status_code == 403
    outsider = {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id="boss", role="admin", tenant_id=f"t{tag}")
    }
    assert client.post(path, headers=outsider).status_code == 403
    with session_scope() as session:
        assert session.get(AppUser, uid).self_signup is True

    lifted = client.post(path, headers=_token())
    assert lifted.status_code == 200 and lifted.json()["self_signup"] is False

    plain = client.post(f"/api/v1/users/{nid}/lift-signup", headers=_token())
    assert plain.status_code == 200 and plain.json()["self_signup"] is False
    with session_scope() as session:
        assert session.get(AppUser, uid).self_signup is False
        actions = session.scalars(
            select(AuditLog.resource).where(AuditLog.action == "user.signup_lifted")
        ).all()
        assert code in actions and f"n{tag}" not in actions
        session.execute(text("DELETE FROM app_user WHERE id = :i"), {"i": nid})
