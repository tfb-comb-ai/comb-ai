from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from shuzi_assistant import store
from shuzi_assistant.app import create_app
from shuzi_assistant.config import Settings
from shuzi_assistant.db import Database
from shuzi_assistant.errors import AssistantError
from shuzi_assistant.migrate import upgrade_all
from shuzi_assistant.models import ConnectionRow, SessionRow, SettingRow
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.secrets import Cipher, mask_url
from tests.conftest import TEST_URL
from tests.support.scratch_db import scratch_database
from tests.test_chat import ME, platform_handler, run_db

pytestmark = pytest.mark.integration
KEY = Fernet.generate_key().decode()


def test_cipher_roundtrip_and_missing_or_wrong_key_errors():
    cipher = Cipher(KEY)
    token = cipher.encrypt("postgresql://u:p@h/db")
    assert "p@h" not in token and cipher.decrypt(token) == "postgresql://u:p@h/db"
    with pytest.raises(AssistantError) as missing:
        Cipher("").encrypt("x")
    assert missing.value.code == "SECRET_KEY_MISSING"
    with pytest.raises(AssistantError) as wrong:
        Cipher(Fernet.generate_key().decode()).decrypt(token)
    assert wrong.value.code == "SECRET_KEY_INVALID"


@pytest.mark.parametrize(
    "raw, masked",
    [
        ("postgresql+psycopg://u:s3cret@h:5432/db", "postgresql+psycopg://u:***@h:5432/db"),
        ("postgresql://u:p%40ss%2Fx@h/db", "postgresql://u:***@h/db"),
        ("postgresql://u@h/db", "postgresql://u@h/db"),
        (
            "postgresql://h/db?password=s3cret&sslmode=require",
            "postgresql://h/db?password=***&sslmode=require",
        ),
        ("postgresql://u:s3cret@h/db?password=other", "postgresql://u:***@h/db?password=***"),
    ],
)
def test_mask_url_hides_password_in_all_forms(raw, masked):
    assert mask_url(raw) == masked
    assert "s3cret" not in mask_url(raw) and "p%40ss" not in mask_url(raw)


def test_mask_url_never_echoes_an_unparseable_address():
    shown = mask_url("not a url with s3cret in it")
    assert "s3cret" not in shown


async def test_switch_moves_new_sessions_to_the_new_engine():
    db = Database(TEST_URL)
    try:
        with scratch_database(TEST_URL) as target:
            held = db
            await db.switch(target)
            assert held is db and db.url == target and db.kind == "external"
            async with held.session() as s:
                made = await store.create_session(s, ME)
            async with Database(target).session() as s:
                assert await s.get(SessionRow, made.id) is not None
            async with Database(TEST_URL).session() as s:
                assert await s.get(SessionRow, made.id) is None
    finally:
        await db.dispose()


async def test_background_sweeper_follows_the_switch():

    from shuzi_assistant.retention import run_forever

    old = datetime.now(timezone.utc) - timedelta(days=400)

    async def seed(url: str) -> uuid.UUID:
        async with Database(url).session() as s:
            row = await store.create_session(s, ME)
            row.last_message_at = old
            await s.merge(
                SettingRow(tenant_id="default", key="retention_days", value=30, updated_by="t")
            )
            return row.id

    db = Database(TEST_URL)
    sweeper = None
    try:
        with scratch_database(TEST_URL) as target:
            in_old, in_new = await seed(TEST_URL), await seed(target)
            await db.switch(target)
            sweeper = asyncio.create_task(run_forever(db, 0.05))
            for _ in range(100):
                await asyncio.sleep(0.05)
                async with Database(target).session() as s:
                    if await s.get(SessionRow, in_new) is None:
                        break
            async with Database(target).session() as s:
                assert await s.get(SessionRow, in_new) is None, "新库里过期的会话该被清掉"
            async with Database(TEST_URL).session() as s:
                assert await s.get(SessionRow, in_old) is not None, "旧库不能再被后台任务动"
    finally:
        if sweeper:
            sweeper.cancel()
        await db.dispose()


async def test_a_failed_switch_keeps_the_old_engine():
    db = Database(TEST_URL)
    try:
        with pytest.raises(Exception):  # noqa: B017
            await db.switch("postgresql+psycopg://x:y@127.0.0.1:1/none", verify=True)
        assert db.url == TEST_URL and db.error is None
        async with db.session() as s:
            assert (await s.execute(text("select 1"))).scalar() == 1
    finally:
        await db.dispose()


def app_for(secret: str) -> TestClient:
    platform = PlatformClient("http://platform", transport=httpx.MockTransport(platform_handler))
    config = Settings(
        platform_url="http://127.0.0.1:1",
        database_url=TEST_URL,
        secret_key=secret,
        retention_interval_seconds=0,
    )
    return TestClient(create_app(platform=platform, settings=config))


def set_pointer(token: str | None, label: str = "x") -> None:
    async def go(s):
        await s.execute(text("DELETE FROM assistant.connection"))
        if token is not None:
            s.add(
                ConnectionRow(
                    id=1, target_url_enc=token, target_label=label, state="idle", updated_by="t"
                )
            )

    run_db(go)


@pytest.fixture(autouse=True)
def _no_pointer(clean_database):
    set_pointer(None)
    yield
    set_pointer(None)


def count_sessions(url: str) -> int:
    async def go():
        async with Database(url).session() as s:
            return (await s.execute(select(func.count()).select_from(SessionRow))).scalar_one()

    return asyncio.run(go())


def test_startup_follows_the_pointer_to_the_target():
    with scratch_database(TEST_URL) as target:
        set_pointer(Cipher(KEY).encrypt(target), "target")
        with app_for(KEY) as client:
            assert client.app.state.db.url == target
            made = client.post(
                "/api/v1/assistant/sessions", json={}, headers={"Authorization": "Bearer tok-ok"}
            )
            assert made.status_code in (200, 201), made.text
            assert client.get("/healthz").json() == {"ok": True}
        assert count_sessions(target) == 1 and count_sessions(TEST_URL) == 0


def test_without_a_pointer_the_system_database_is_used():
    with app_for(KEY) as client:
        assert client.app.state.db.url == TEST_URL and client.app.state.db.kind == "system"


@pytest.mark.parametrize("why", ["wrong-key", "unreachable"])
def test_a_bad_pointer_reports_unhealthy_and_never_falls_back_to_the_system_database(why):
    if why == "wrong-key":
        set_pointer(Cipher(Fernet.generate_key().decode()).encrypt(TEST_URL))
    else:
        set_pointer(Cipher(KEY).encrypt("postgresql+psycopg://x:y@127.0.0.1:1/none"))
    with app_for(KEY) as client:
        health = client.get("/healthz")
        assert health.status_code == 503
        assert health.json() == {"ok": False, "database": "unreachable"}
        made = client.post(
            "/api/v1/assistant/sessions", json={}, headers={"Authorization": "Bearer tok-ok"}
        )
        assert made.status_code == 503 and made.json()["error"]["code"] == "DATABASE_UNAVAILABLE"
    assert count_sessions(TEST_URL) == 0, "不能悄悄写回系统库——那会把数据劈成两半"


def test_upgrade_all_upgrades_the_system_database_and_the_target():
    with scratch_database(TEST_URL, migrate=False) as target:
        set_pointer(Cipher(KEY).encrypt(target))
        done = upgrade_all(TEST_URL, KEY)
        assert done == [TEST_URL, target]

        async def has_table() -> bool:
            async with Database(target).session() as s:
                found = await s.execute(text("select to_regclass('assistant.session') is not null"))
                return bool(found.scalar())

        assert asyncio.run(has_table())


def test_upgrade_all_without_a_pointer_only_touches_the_system_database():
    assert upgrade_all(TEST_URL, KEY) == [TEST_URL]


def test_upgrade_all_fails_loudly_when_the_pointer_cannot_be_read():
    set_pointer(Cipher(Fernet.generate_key().decode()).encrypt(TEST_URL))
    with pytest.raises(AssistantError) as err:
        upgrade_all(TEST_URL, KEY)
    assert err.value.code == "SECRET_KEY_INVALID"
