from __future__ import annotations

import asyncio
import json
import logging
import uuid
from datetime import datetime, timezone

import httpx
import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.engine import make_url

from shuzi_assistant import db_migrate
from shuzi_assistant.app import create_app
from shuzi_assistant.config import Settings
from shuzi_assistant.db import Database
from shuzi_assistant.models import (
    AdminAccessLogRow,
    ArtifactRow,
    ArtifactVersionRow,
    Base,
    CapabilityRow,
    ConfigAuditRow,
    ConnectionRow,
    MessageRow,
    ModelSettingRow,
    PromptLayerRow,
    QueryRunRow,
    SessionRow,
    SettingRow,
    SkillRow,
    SkillVersionRow,
)
from shuzi_assistant.platform import PlatformClient
from shuzi_assistant.secrets import Cipher
from tests.conftest import ROOT, TEST_URL
from tests.support.scratch_db import scratch_database
from tests.test_chat import platform_handler, run_db

pytestmark = pytest.mark.integration
KEY = Fernet.generate_key().decode()
BASE = "/api/v1/assistant/admin/database"
PASSWORD = make_url(TEST_URL).password or ""


def auth(token: str = "tok-admin") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


class Platform:
    def __init__(self) -> None:
        self.deny: set[str] = set()
        self.checked: list[tuple[str, int]] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/admin/ai/outbound-check":
            body = json.loads(request.content)
            self.checked.append((body["host"], body["port"]))
            if body["host"] in self.deny:
                error = {"code": "OUTBOUND_HOST_DENIED", "message": "主机未命中站点规则"}
                return httpx.Response(400, json={"error": error})
            return httpx.Response(204)
        return platform_handler(request)


def make_client(platform: Platform | None = None, *, secret: str = KEY, wait: float = 0.3):
    platform = platform or Platform()
    app = create_app(
        platform=PlatformClient("http://platform", transport=httpx.MockTransport(platform)),
        settings=Settings(
            platform_url="http://127.0.0.1:1",
            database_url=TEST_URL,
            secret_key=secret,
            retention_interval_seconds=0,
            migrate_wait_seconds=wait,
        ),
    )
    return TestClient(app), platform


@pytest.fixture(autouse=True)
def _clean(clean_database):
    set_pointer(None)
    yield
    set_pointer(None)


def set_pointer(token: str | None) -> None:
    async def go(s):
        await s.execute(text("DELETE FROM assistant.connection"))
        if token:
            s.add(ConnectionRow(id=1, target_url_enc=token, target_label="x", updated_by="t"))

    run_db(go)


def seed(url: str = TEST_URL, *, title: str = "会话一") -> dict[str, uuid.UUID]:

    ids = {name: uuid.uuid4() for name in ("s1", "s2", "m1", "m2", "m3", "alt", "art", "skill")}
    now = datetime.now(timezone.utc).replace(microsecond=123456)

    async def go():
        async with Database(url).session() as s:
            s.add(SessionRow(id=ids["s1"], tenant_id="default", user_id="u1", title=title))
            s.add(SessionRow(id=ids["s2"], tenant_id="other", user_id="u9", title="别的租户"))
            await s.flush()

            for key, parent, role in (
                ("m1", None, "user"),
                ("m2", "m1", "assistant"),
                ("m3", "m2", "user"),
                ("alt", "m1", "assistant"),
            ):
                s.add(
                    MessageRow(
                        id=ids[key],
                        session_id=ids["s1"],
                        parent_id=ids[parent] if parent else None,
                        role=role,
                        parts=[{"type": "text", "text": f"{key}：金额 123456789012345678.129"}],
                        search_text=key,
                        llm_model="快模型" if role == "assistant" else None,
                        mode="ask" if role == "assistant" else None,
                        usage={"input_tokens": 12},
                        created_at=now,
                    )
                )
                await s.flush()
            s.add(
                QueryRunRow(
                    session_id=ids["s1"],
                    query_id="q1",
                    request={"model_id": "v"},
                    columns=["a"],
                    row_count=2,
                    llm_text="结果",
                )
            )
            s.add(ArtifactRow(id=ids["art"], session_id=ids["s1"], kind="report", title="报告"))
            await s.flush()
            s.add(ArtifactVersionRow(artifact_id=ids["art"], version=1, content="# 正文"))
            s.add(
                PromptLayerRow(
                    tenant_id="default", scope="tenant", version=1, body="口径", created_by="a"
                )
            )
            s.add(
                SkillRow(
                    id=ids["skill"], tenant_id="default", scope="tenant", name="g", enabled=True
                )
            )
            await s.flush()
            s.add(
                SkillVersionRow(
                    skill_id=ids["skill"], version=1, description="d", body="b", created_by="a"
                )
            )
            s.add(
                CapabilityRow(
                    tenant_id="default",
                    kind="tool",
                    key="make_chart",
                    enabled=False,
                    updated_by="a",
                )
            )
            s.add(SettingRow(tenant_id="default", key="retention_days", value=90, updated_by="a"))
            s.add(ConfigAuditRow(tenant_id="default", actor_id="a", action="x", detail={"k": 1}))
            s.add(
                AdminAccessLogRow(
                    tenant_id="default",
                    admin_id="a",
                    owner_id="u1",
                    session_id=ids["s1"],
                    action="view",
                )
            )
            s.add(
                ModelSettingRow(
                    tenant_id="default", model_id="7", instructions="简短", updated_by="a"
                )
            )

    asyncio.run(go())
    return ids


def snapshot(url: str, *, comparable: bool = False) -> dict[str, list[dict]]:

    async def go():
        out: dict[str, list[dict]] = {}
        async with Database(url).session() as s:
            for table in db_migrate.copied_tables():
                keys = [c for c in table.primary_key.columns]
                rows = (await s.execute(select(table).order_by(*keys))).mappings().all()
                out[table.name] = [
                    dict(r)
                    for r in rows
                    if not (
                        comparable
                        and table.name == "config_audit"
                        and r["action"] == "database.migrate"
                    )
                ]
        return out

    return asyncio.run(go())


def counts(url: str) -> dict[str, int]:
    return {name: len(rows) for name, rows in snapshot(url).items()}


def pointer() -> ConnectionRow | None:
    async def go(s):
        return await s.get(ConnectionRow, 1)

    return run_db(go)


def migrate(client, url: str, *, overwrite: bool = False, token: str = "tok-admin"):
    return client.post(
        f"{BASE}/migrate", json={"url": url, "overwrite": overwrite}, headers=auth(token)
    )


def test_copied_tables_cover_the_schema_and_have_no_serial_keys():

    names = {t.name for t in db_migrate.copied_tables()}
    assert names == {t.name for t in Base.metadata.sorted_tables} - {"connection"}
    for table in db_migrate.copied_tables():
        for column in table.primary_key.columns:
            assert not (column.autoincrement is True and column.type.python_type is int), table.name


def test_tables_are_ordered_parents_before_children():
    order = [t.name for t in db_migrate.copied_tables()]
    assert order.index("session") < order.index("message") < order.index("query_run")
    assert order.index("skill") < order.index("skill_version")
    assert order.index("artifact") < order.index("artifact_version")


def test_status_reports_system_database_tables_and_version():
    seed()
    with make_client()[0] as client:
        got = client.get(BASE, headers=auth()).json()
    assert got["kind"] == "system" and got["secret_key_configured"] is True

    head = ScriptDirectory.from_config(Config(str(ROOT / "alembic.ini"))).get_current_head()
    assert got["schema_version"] == head
    assert {"name": "session", "rows": 2} in got["tables"]
    assert got["last_error"] is None and got["migrated_at"] is None


def test_test_connection_reports_schema_state():
    with make_client()[0] as client, scratch_database(TEST_URL) as empty:
        out = client.post(f"{BASE}/test", json={"url": empty}, headers=auth()).json()
        assert out["ok"] is True and out["schema_state"] == "empty"
        assert "PostgreSQL" in out["server_version"]
        seed(empty)
        assert (
            client.post(f"{BASE}/test", json={"url": empty}, headers=auth()).json()["schema_state"]
            == "has_data"
        )
    with make_client()[0] as client, scratch_database(TEST_URL, migrate=False) as bare:
        assert (
            client.post(f"{BASE}/test", json={"url": bare}, headers=auth()).json()["schema_state"]
            == "absent"
        )


def test_test_connection_failures_are_readable_and_never_echo_the_password():
    secret = "S3cretPassw0rd"
    wrong_password = make_url(TEST_URL).set(password=secret).render_as_string(hide_password=False)
    unreachable = f"postgresql+psycopg://u:{secret}@127.0.0.1:1/none"
    with make_client()[0] as client:
        for url in (wrong_password, unreachable):
            out = client.post(f"{BASE}/test", json={"url": url}, headers=auth())
            assert out.status_code == 200 and out.json()["ok"] is False
            assert secret not in out.text and out.json()["message"]
        bad = client.post(f"{BASE}/test", json={"url": "mysql://u:p@h/db"}, headers=auth())
        assert bad.status_code == 422 and "mysql" not in bad.text
        garbage = client.post(f"{BASE}/test", json={"url": f"not a url {secret}"}, headers=auth())
        assert garbage.status_code == 422 and secret not in garbage.text


def test_only_default_tenant_admins_can_touch_the_database_settings():
    with make_client()[0] as client:
        for token in ("tok-ok", "tok-admin2"):
            for method, path, body in (
                ("get", "", None),
                ("post", "/test", {"url": TEST_URL}),
                ("post", "/migrate", {"url": TEST_URL}),
                ("post", "/reset", {}),
            ):
                response = getattr(client, method)(
                    BASE + path, **({"json": body} if body is not None else {}), headers=auth(token)
                )
                assert response.status_code == 403, (token, path)
        assert client.get(BASE).status_code == 401


def test_outbound_policy_is_asked_before_any_connection_is_made():
    platform = Platform()
    platform.deny.add("127.0.0.1")
    with make_client(platform)[0] as client:
        url = "postgresql+psycopg://u:p@127.0.0.1:1/none"
        for path in ("/test", "/migrate"):
            denied = client.post(BASE + path, json={"url": url}, headers=auth())
            assert (
                denied.status_code == 400
                and denied.json()["error"]["code"] == "OUTBOUND_HOST_DENIED"
            )
    assert platform.checked == [("127.0.0.1", 1), ("127.0.0.1", 1)]


def test_migrate_copies_every_table_row_for_row_and_flips_the_pointer():
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        before = snapshot(TEST_URL, comparable=True)
        response = migrate(client, target)
        assert response.status_code == 200, response.text
        assert snapshot(target, comparable=True) == before, "目标库的每一行都要与源库一模一样"
        assert {t["name"]: t["rows"] for t in response.json()["tables"]} == {
            name: len(rows) for name, rows in before.items()
        }
        row = pointer()
        assert row is not None and row.state == "idle" and row.last_error is None
        assert row.target_url_enc and Cipher(KEY).decrypt(row.target_url_enc) == make_url(
            target
        ).set(drivername="postgresql+psycopg").render_as_string(hide_password=False)
        assert PASSWORD not in row.target_label
        status = client.get(BASE, headers=auth()).json()
        assert status["kind"] == "external" and status["migrated_at"]
        assert (
            client.app.state.db.url.startswith("postgresql+psycopg://")
            and client.app.state.db.kind == "external"
        )

        made = client.post("/api/v1/assistant/sessions", json={}, headers=auth("tok-ok"))
        assert made.status_code in (200, 201)
        assert counts(target)["session"] == counts(TEST_URL)["session"] + 1


def test_migrate_audit_row_lands_in_the_new_database_with_a_masked_address():
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        assert migrate(client, target).status_code == 200
        rows = [r for r in snapshot(target)["config_audit"] if r["action"] == "database.migrate"]
        assert len(rows) == 1
        shown = json.dumps(rows[0], default=str)
        assert PASSWORD not in shown and "***" in shown
        assert (rows[0]["actor_id"], rows[0]["tenant_id"]) == ("admin1", "default")
        via_api = client.get("/api/v1/assistant/config/audit", headers=auth()).json()
        assert any(a["action"] == "database.migrate" for a in via_api)


def test_migrate_refuses_a_non_empty_target_without_overwrite():
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        seed(target, title="目标库里原有的")
        before = snapshot(target)
        refused = migrate(client, target)
        assert refused.status_code == 409 and refused.json()["error"]["code"] == "TARGET_NOT_EMPTY"
        assert "2" in refused.json()["error"]["message"]
        assert snapshot(target) == before
        row = pointer()
        assert row is None or (
            not row.target_url_enc and row.state == "idle" and not row.last_error
        )
        assert client.app.state.db.kind == "system"


def test_overwrite_replaces_the_targets_rows_completely():
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        seed(target, title="目标库里原有的")
        assert migrate(client, target, overwrite=True).status_code == 200
        assert snapshot(target, comparable=True) == snapshot(TEST_URL, comparable=True)


def test_a_copy_failure_rolls_everything_back_and_leaves_the_pointer_alone():
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        engine = create_engine(target)
        with engine.begin() as conn:
            conn.execute(
                text(
                    "ALTER TABLE assistant.message ADD CONSTRAINT no_m2 CHECK (search_text <> 'm2')"
                )
            )
        engine.dispose()
        failed = migrate(client, target)
        assert failed.status_code == 500 and failed.json()["error"]["code"] == "MIGRATION_FAILED"
        assert PASSWORD not in failed.text
        assert "123456789012345678" not in failed.text, (
            "驱动的报错带着出错的那一行数据：不能原样转给用户"
        )
        assert set(counts(target).values()) == {0}, "目标库不能留半截数据"
        row = pointer()
        assert row is None or (not row.target_url_enc and row.state == "idle" and row.last_error)
        assert client.app.state.db.kind == "system"

        assert client.post(
            "/api/v1/assistant/sessions", json={}, headers=auth("tok-ok")
        ).status_code in (200, 201)


def test_a_row_count_mismatch_aborts_before_the_pointer_moves(monkeypatch):
    seed()
    real = db_migrate.copy_table

    async def lossy(source, target, table, batch):
        copied = await real(source, target, table, batch)
        if table.name == "message":
            await target.execute(
                text(
                    "DELETE FROM assistant.message WHERE ctid = (SELECT ctid FROM assistant.message LIMIT 1)"
                )
            )
        return copied

    monkeypatch.setattr(db_migrate, "copy_table", lossy)
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        failed = migrate(client, target)
        assert failed.status_code == 500 and "行数" in failed.json()["error"]["message"]
        assert set(counts(target).values()) == {0} and client.app.state.db.kind == "system"


def test_migrate_refuses_while_requests_are_in_flight_and_clears_maintenance():
    with make_client(wait=0.2)[0] as client, scratch_database(TEST_URL) as target:
        client.app.state.maintenance.inflight = 1
        busy = migrate(client, target)
        assert busy.status_code == 409 and busy.json()["error"]["code"] == "MIGRATION_BUSY"
        client.app.state.maintenance.inflight = 0
        assert client.app.state.maintenance.active is False
        assert migrate(client, target).status_code == 200


def test_a_second_migration_is_rejected_while_one_is_running():
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        client.app.state.maintenance.active = True
        again = migrate(client, target)
        assert again.status_code == 409 and again.json()["error"]["code"] == "MIGRATION_RUNNING"


def test_maintenance_blocks_writes_but_not_reads_or_the_migration_endpoints():
    with make_client()[0] as client:
        client.app.state.maintenance.active = True
        blocked = client.post("/api/v1/assistant/sessions", json={}, headers=auth("tok-ok"))
        assert blocked.status_code == 503 and blocked.json()["error"]["code"] == "MAINTENANCE"
        assert client.get("/api/v1/assistant/sessions", headers=auth("tok-ok")).status_code == 200
        assert client.get(BASE, headers=auth()).status_code == 200
        assert client.get("/healthz").status_code == 200


def test_missing_secret_key_refuses_before_touching_the_target():
    with make_client(secret="")[0] as client, scratch_database(TEST_URL) as target:
        refused = migrate(client, target)
        assert (
            refused.status_code == 422 and refused.json()["error"]["code"] == "SECRET_KEY_MISSING"
        )
        assert set(counts(target).values()) == {0}
        assert client.get(BASE, headers=auth()).json()["secret_key_configured"] is False


def test_migrating_to_the_database_already_in_use_is_refused():
    with make_client()[0] as client:
        same = migrate(client, TEST_URL)
        assert same.status_code == 409 and same.json()["error"]["code"] == "SAME_DATABASE"


def test_reset_returns_to_the_system_database_with_the_data_written_meanwhile():
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        assert migrate(client, target).status_code == 200
        created = client.post("/api/v1/assistant/sessions", json={}, headers=auth("tok-ok")).json()
        refused = client.post(f"{BASE}/reset", json={}, headers=auth())
        assert refused.status_code == 409 and refused.json()["error"]["code"] == "TARGET_NOT_EMPTY"
        assert client.app.state.db.kind == "external"
        done = client.post(f"{BASE}/reset", json={"overwrite": True}, headers=auth())
        assert done.status_code == 200, done.text
        assert client.app.state.db.kind == "system" and client.app.state.db.url == TEST_URL
        row = pointer()
        assert row is not None and not row.target_url_enc and row.state == "idle"
        assert snapshot(TEST_URL, comparable=True) == snapshot(target, comparable=True)

        async def has(s):
            return await s.get(SessionRow, uuid.UUID(created["id"]))

        assert run_db(has) is not None, "在目标库期间新建的会话要跟着回来"


def test_reset_when_already_on_the_system_database_is_refused():
    with make_client()[0] as client:
        again = client.post(f"{BASE}/reset", json={}, headers=auth())
        assert again.status_code == 409 and again.json()["error"]["code"] == "SAME_DATABASE"


def test_the_password_never_appears_in_status_audit_logs_or_errors(caplog):
    caplog.set_level(logging.DEBUG)
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        responses = [migrate(client, target), client.get(BASE, headers=auth())]
        responses.append(client.get("/api/v1/assistant/config/audit", headers=auth()))
        responses.append(client.post(f"{BASE}/test", json={"url": target}, headers=auth()))
        responses.append(migrate(client, "postgresql+psycopg://u:ZZtopSecret@127.0.0.1:1/none"))
    for response in responses:
        assert PASSWORD not in response.text and "ZZtopSecret" not in response.text
    assert PASSWORD not in caplog.text and "ZZtopSecret" not in caplog.text
    row = pointer()
    assert row is not None and PASSWORD not in (row.target_label + (row.last_error or ""))


def test_old_data_stays_in_the_old_database_as_a_backup():
    seed()
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        before = snapshot(TEST_URL)
        assert migrate(client, target).status_code == 200
        assert snapshot(TEST_URL, comparable=True) == before, "迁移不删旧库的数据"


def test_attachments_are_copied_a_few_rows_at_a_time_and_every_row_arrives(monkeypatch):

    from shuzi_assistant.models import AttachmentRow

    ids = seed()
    payloads = [bytes([i]) * 300_000 for i in range(6)]

    async def add(s):
        for i, data in enumerate(payloads):
            s.add(
                AttachmentRow(
                    tenant_id="default",
                    owner_id="u1",
                    session_id=ids["s1"],
                    name=f"f{i}",
                    media_type="application/octet-stream",
                    size=len(data),
                    sha256="0" * 64,
                    kind="binary",
                    source="upload",
                    data=data,
                )
            )

    run_db(add)
    batches: dict[str, int] = {}
    real = db_migrate.copy_table

    async def spy(source, target, table, batch):
        batches[table.name] = batch
        return await real(source, target, table, batch)

    monkeypatch.setattr(db_migrate, "copy_table", spy)
    with make_client()[0] as client, scratch_database(TEST_URL) as target:
        response = migrate(client, target)
        assert response.status_code == 200, response.text
        assert counts(target)["attachment"] == 6
        engine = create_engine(target)
        with engine.connect() as conn:
            got = conn.execute(text("SELECT data FROM assistant.attachment ORDER BY name")).all()
        engine.dispose()
    assert [bytes(r[0]) for r in got] == payloads
    assert batches["attachment"] == 4 and batches["message"] == db_migrate.BATCH


def test_the_attachment_table_uses_a_small_batch():
    tables = {t.name: t for t in db_migrate.copied_tables()}
    assert db_migrate.batch_for(tables["attachment"]) == 4
    assert db_migrate.batch_for(tables["message"]) == db_migrate.BATCH
