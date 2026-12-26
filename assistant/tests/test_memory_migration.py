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


def _layer(conn, tenant: str, scope: str, owner: str, version: int, body: str) -> None:
    conn.execute(
        text(
            "INSERT INTO assistant.prompt_layer (id, tenant_id, scope, owner_id, version, body, "
            "note, created_by, created_at) VALUES (:id, :t, :s, :o, :v, :b, :n, :o, now())"
        ),
        {
            "id": uuid.uuid4(),
            "t": tenant,
            "s": scope,
            "o": owner,
            "v": version,
            "b": body,
            "n": f"第{version}版",
        },
    )


def _layers(conn, tenant: str) -> list[tuple[str, int, str]]:
    return [
        tuple(r)
        for r in conn.execute(
            text(
                "SELECT scope, version, body FROM assistant.prompt_layer WHERE tenant_id = :t "
                "ORDER BY scope, version"
            ),
            {"t": tenant},
        )
    ]


def test_user_prompt_layers_become_general_notes_with_history():
    tenant = f"t-{uuid.uuid4().hex[:8]}"
    engine = create_engine(TEST_URL)
    command.downgrade(CFG, "0009_modes_to_skills")
    try:
        with engine.begin() as conn:
            _layer(conn, tenant, "user", "u1", 1, "用中文")
            _layer(conn, tenant, "user", "u1", 2, "用中文，简短")
            _layer(conn, tenant, "tenant", "", 1, "组织口径")
    finally:
        command.upgrade(CFG, "head")
    try:
        with engine.connect() as conn:
            notes = conn.execute(
                text(
                    "SELECT m.kind, m.title, m.current_version, v.version, v.body, v.note, v.source "
                    "FROM assistant.memory m JOIN assistant.memory_version v ON v.memory_id = m.id "
                    "WHERE m.tenant_id = :t AND m.owner_id = 'u1' ORDER BY v.version"
                ),
                {"t": tenant},
            ).all()
            left = _layers(conn, tenant)
        assert [(n.kind, n.title, n.current_version) for n in notes] == [("general", "", 2)] * 2
        assert [(n.version, n.body, n.note) for n in notes] == [
            (1, "用中文", "第1版"),
            (2, "用中文，简短", "第2版"),
        ]
        assert notes[0].source == {"via": "migration"}
        assert left == [("tenant", 1, "组织口径")], "租户层不动，个人层搬走"

        command.downgrade(CFG, "0009_modes_to_skills")
        try:
            with engine.connect() as conn:
                assert _layers(conn, tenant) == [
                    ("tenant", 1, "组织口径"),
                    ("user", 1, "用中文"),
                    ("user", 2, "用中文，简短"),
                ]
        finally:
            command.upgrade(CFG, "head")
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM assistant.memory WHERE tenant_id = :t"), {"t": tenant})
            conn.execute(
                text("DELETE FROM assistant.prompt_layer WHERE tenant_id = :t"), {"t": tenant}
            )
        engine.dispose()
