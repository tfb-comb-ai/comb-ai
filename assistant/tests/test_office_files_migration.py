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
BEFORE = "0023_office_exec"


def _session(conn, tenant: str, user: str, space: str | None) -> uuid.UUID:
    sid = uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO assistant.session (id, tenant_id, user_id, title, title_source, space_id, "
            "created_at, updated_at, last_message_at) "
            "VALUES (:i, :t, :u, '', 'auto', :sp, now(), now(), now())"
        ),
        {"i": sid, "t": tenant, "u": user, "sp": space},
    )
    return sid


def _artifact(conn, sid: uuid.UUID, kind: str) -> uuid.UUID:
    aid = uuid.uuid4()
    conn.execute(
        text(
            "INSERT INTO assistant.artifact (id, session_id, kind, title, latest_version, "
            "created_at, updated_at) VALUES (:i, :s, :k, '销售', 1, now(), now())"
        ),
        {"i": aid, "s": sid, "k": kind},
    )
    conn.execute(
        text(
            "INSERT INTO assistant.artifact_version (artifact_id, version, content, created_at, "
            "source, note, marked) VALUES (:i, 1, '{}', now(), 'import', '', false)"
        ),
        {"i": aid},
    )
    return aid


def _old_blob(conn, aid: uuid.UUID, sid: uuid.UUID, tenant: str, user: str) -> None:
    conn.execute(
        text(
            "INSERT INTO assistant.office_blob (artifact_id, sha256, tenant_id, owner_id, "
            "session_id, size, data, created_at) VALUES (:i, :h, :t, :u, :s, 4, :d, now())"
        ),
        {"i": aid, "h": "a" * 64, "t": tenant, "u": user, "s": sid, "d": b"PK\x03\x04"},
    )


def _count(conn, table: str, column: str, value: uuid.UUID) -> int:
    return int(
        conn.execute(
            text(f"SELECT count(*) FROM assistant.{table} WHERE {column} = :v"), {"v": value}
        ).scalar()
    )


def _purge(engine, tenant: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM assistant.artifact WHERE tenant_id = :t"), {"t": tenant})
        conn.execute(text("DELETE FROM assistant.session WHERE tenant_id = :t"), {"t": tenant})


def test_office_artifacts_become_files():
    tenant = f"t-{uuid.uuid4().hex[:8]}"
    engine = create_engine(TEST_URL)
    command.downgrade(CFG, BEFORE)
    try:
        with engine.begin() as conn:
            sid = _session(conn, tenant, "u1", "sp1")
            office = _artifact(conn, sid, "office")
            html = _artifact(conn, sid, "html")
            _old_blob(conn, office, sid, tenant, "u1")
    finally:
        command.upgrade(CFG, "head")
    try:
        with engine.begin() as conn:
            row = conn.execute(
                text(
                    "SELECT session_id, tenant_id, owner_id, space_id FROM assistant.artifact "
                    "WHERE id = :i"
                ),
                {"i": office},
            ).one()
            assert tuple(row) == (None, tenant, "u1", "sp1")
            linked = conn.execute(
                text(
                    "SELECT count(*) FROM assistant.session_file "
                    "WHERE session_id = :s AND artifact_id = :i"
                ),
                {"s": sid, "i": office},
            ).scalar()
            assert linked == 1
            other = conn.execute(
                text("SELECT session_id, owner_id FROM assistant.artifact WHERE id = :i"),
                {"i": html},
            ).one()
            assert tuple(other) == (sid, None), "别的产物原样"

            conn.execute(text("DELETE FROM assistant.session WHERE id = :s"), {"s": sid})
            assert _count(conn, "artifact", "id", office) == 1, "删会话不删文件"
            assert _count(conn, "office_blob", "artifact_id", office) == 1
            assert _count(conn, "session_file", "artifact_id", office) == 0
            assert _count(conn, "artifact", "id", html) == 0, "别的产物照旧随会话删除"
    finally:
        _purge(engine, tenant)
        engine.dispose()


def test_downgrade_puts_files_back():
    tenant = f"t-{uuid.uuid4().hex[:8]}"
    engine = create_engine(TEST_URL)
    command.downgrade(CFG, BEFORE)
    try:
        with engine.begin() as conn:
            sid = _session(conn, tenant, "u1", None)
            office = _artifact(conn, sid, "office")
            _old_blob(conn, office, sid, tenant, "u1")
    finally:
        command.upgrade(CFG, "head")
    try:
        with engine.begin() as conn:
            assert (
                conn.execute(
                    text("SELECT space_id FROM assistant.artifact WHERE id = :i"), {"i": office}
                ).scalar()
                is None
            ), "会话没绑空间，文件也没有"
        command.downgrade(CFG, BEFORE)
        try:
            with engine.connect() as conn:
                assert (
                    conn.execute(
                        text("SELECT session_id FROM assistant.artifact WHERE id = :i"),
                        {"i": office},
                    ).scalar()
                    == sid
                )
                blob = conn.execute(
                    text(
                        "SELECT session_id, owner_id FROM assistant.office_blob "
                        "WHERE artifact_id = :i"
                    ),
                    {"i": office},
                ).one()
                assert tuple(blob) == (sid, "u1")
        finally:
            command.upgrade(CFG, "head")
    finally:
        _purge(engine, tenant)
        engine.dispose()


def test_files_of_a_conversation_the_user_deleted_under_hold_stay_hidden():

    tenant = f"t-{uuid.uuid4().hex[:8]}"
    engine = create_engine(TEST_URL)
    command.downgrade(CFG, BEFORE)
    try:
        with engine.begin() as conn:
            hidden = _session(conn, tenant, "u1", "sp1")
            conn.execute(
                text("UPDATE assistant.session SET hidden_at = now() WHERE id = :i"), {"i": hidden}
            )
            deleted = _artifact(conn, hidden, "office")
            _old_blob(conn, deleted, hidden, tenant, "u1")
            alive = _artifact(conn, _session(conn, tenant, "u1", "sp1"), "office")
    finally:
        command.upgrade(CFG, "head")
    try:
        with engine.connect() as conn:
            rows = dict(
                conn.execute(
                    text(
                        "SELECT id, hidden_at IS NOT NULL FROM assistant.artifact "
                        "WHERE tenant_id = :t"
                    ),
                    {"t": tenant},
                ).all()
            )
        assert rows == {deleted: True, alive: False}
    finally:
        _purge(engine, tenant)
        engine.dispose()
