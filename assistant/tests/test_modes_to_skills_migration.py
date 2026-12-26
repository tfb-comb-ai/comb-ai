from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from tests.conftest import TEST_URL

pytestmark = pytest.mark.integration
CFG = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))


def _mode(conn, tenant: str, key: str, prompt: str, *, builtin=False, enabled=True, name="自定义"):
    conn.execute(
        text(
            "INSERT INTO assistant.mode (tenant_id, key, name, description, prompt, enabled, "
            "builtin, updated_by, updated_at) VALUES (:t, :k, :n, '只答合规', :p, :e, :b, 'admin', now())"
        ),
        {"t": tenant, "k": key, "n": name, "p": prompt, "e": enabled, "b": builtin},
    )


def test_custom_modes_become_tenant_skills_and_old_round_limits_are_dropped():
    tenant = f"t-{uuid.uuid4().hex[:8]}"
    engine = create_engine(TEST_URL)
    command.downgrade(CFG, "0008_shares")
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "INSERT INTO assistant.skill (id, tenant_id, scope, owner_id, name, enabled, "
                    "current_version, created_at, updated_at) "
                    "VALUES (:id, :t, 'tenant', '', 'custom-aaaa1111', false, 1, now(), now())"
                ),
                {"id": uuid.uuid4(), "t": tenant},
            )
            _mode(conn, tenant, "custom-aaaa1111", "口径以《合规手册》为准。", name="合规")
            _mode(conn, tenant, "custom-bbbb2222", "", name="空的")
            _mode(conn, tenant, "custom-cccc3333", "只看华东。", enabled=False, name="华东")
            _mode(conn, tenant, "report", "改过的报告说明", builtin=True, name="分析报告")
            conn.execute(
                text(
                    "INSERT INTO assistant.setting (tenant_id, key, value, updated_by, updated_at) "
                    "VALUES (:t, 'max_tool_rounds', '6', 'admin', now())"
                ),
                {"t": tenant},
            )
    finally:
        command.upgrade(CFG, "head")
    try:
        with engine.connect() as conn:
            skills = conn.execute(
                text(
                    "SELECT s.name, s.enabled, v.description, v.body, v.note FROM assistant.skill s "
                    "JOIN assistant.skill_version v ON v.skill_id = s.id AND v.version = s.current_version "
                    "WHERE s.tenant_id = :t AND s.scope = 'tenant' ORDER BY s.name"
                ),
                {"t": tenant},
            ).all()
            rounds = conn.execute(
                text("SELECT count(*) FROM assistant.setting WHERE tenant_id = :t"), {"t": tenant}
            ).scalar()
            table = conn.execute(text("SELECT to_regclass('assistant.mode')")).scalar()
        converted = {s.name: s for s in skills if s.note}
        assert set(converted) == {"custom-aaaa1111-mode", "custom-cccc3333"}
        hegui = converted["custom-aaaa1111-mode"]
        assert "合规" in hegui.description and "只答合规" in hegui.description
        assert "口径以《合规手册》为准。" in hegui.body and hegui.enabled
        assert converted["custom-cccc3333"].enabled is False, "停用的模式转过来也是停用的"
        assert rounds == 0
        assert table is None
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM assistant.skill WHERE tenant_id = :t"), {"t": tenant})
        engine.dispose()
