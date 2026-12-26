from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import timedelta

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.pool import NullPool

from core.settings import get_settings

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT 1 FROM data_version LIMIT 0"))
    except (OperationalError, Exception) as exc:
        pytest.skip(f"无可用的 PostgreSQL（跑 scripts/devdb.py start && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def source(engine: Engine) -> Iterator[str]:
    source_id = f"src_{uuid.uuid4().hex[:8]}"
    with engine.begin() as conn:
        conn.execute(
            text("""
                INSERT INTO table_asset
                    (id, name, description, table_name, primary_key, columns,
                     retention, enabled)
                VALUES (:id, '测试数据集', '', 'fact_v', '["id"]',
                        '[{"column": "id", "type": "string", "nullable": false}]',
                        '{}', true)
            """),
            {"id": source_id},
        )
    yield source_id
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM table_asset WHERE id = :id"), {"id": source_id})


def _add_version(conn, source_id: str, version_id: str, *, is_current: bool) -> None:
    conn.execute(
        text("""
            INSERT INTO data_version
                (id, source_id, version_id, path, status, row_counts, is_current)
            VALUES (:pk, :sid, :vid, :path, 'ready', '{}', :cur)
        """),
        {
            "pk": str(uuid.uuid4()),
            "sid": source_id,
            "vid": version_id,
            "path": f"/data/{source_id}/{version_id}",
            "cur": is_current,
        },
    )


def test_only_one_current_version_enforced_by_db(engine: Engine, source: str) -> None:

    with engine.begin() as conn:
        _add_version(conn, source, "v20260901T100000000", is_current=True)

    with pytest.raises(IntegrityError), engine.begin() as conn:
        _add_version(conn, source, "v20260901T110000000", is_current=True)


def test_multiple_historical_versions_allowed(engine: Engine, source: str) -> None:

    with engine.begin() as conn:
        _add_version(conn, source, "v20260901T100000000", is_current=True)
        _add_version(conn, source, "v20260901T110000000", is_current=False)
        _add_version(conn, source, "v20260901T120000000", is_current=False)
        count = conn.execute(
            text("SELECT count(*) FROM data_version WHERE source_id = :s"), {"s": source}
        ).scalar()
    assert count == 3


def test_version_rows_cascade_with_source(engine: Engine, source: str) -> None:

    with engine.begin() as conn:
        _add_version(conn, source, "v20260901T100000000", is_current=True)
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM table_asset WHERE id = :s"), {"s": source})
        remaining = conn.execute(
            text("SELECT count(*) FROM data_version WHERE source_id = :s"), {"s": source}
        ).scalar()
    assert remaining == 0


@pytest.mark.parametrize(
    ("sql", "params"),
    [
        (
            "UPDATE data_version SET status = 'bogus' WHERE source_id = :s",
            {},
        ),
        (
            "INSERT INTO app_user (id, code, email_verified, role, enabled)"
            " VALUES (:pk, 'bad', false, 'superadmin', true)",
            {"pk": "u-bad"},
        ),
        (
            "INSERT INTO sync_run (id, source_id, status, rows_fetched, rows_written,"
            " trigger_type) VALUES (:pk, :s, 'done', 0, 0, 'schedule')",
            {"pk": "r-bad"},
        ),
    ],
)
def test_check_constraints_reject_invalid_enums(
    engine: Engine, source: str, sql: str, params: dict[str, str]
) -> None:
    with engine.begin() as conn:
        _add_version(conn, source, "v20260901T100000000", is_current=True)
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text(sql), {"s": source, **params})


def test_advisory_lock_is_per_source_and_released_on_session_end(engine: Engine) -> None:

    key_a, key_b = "sync:src_a", "sync:src_b"

    holder = engine.connect()
    assert holder.execute(text("SELECT pg_try_advisory_lock(hashtext(:k))"), {"k": key_a}).scalar()

    with engine.connect() as other:
        assert not other.execute(
            text("SELECT pg_try_advisory_lock(hashtext(:k))"), {"k": key_a}
        ).scalar()

        assert other.execute(
            text("SELECT pg_try_advisory_lock(hashtext(:k))"), {"k": key_b}
        ).scalar()
        other.execute(text("SELECT pg_advisory_unlock(hashtext(:k))"), {"k": key_b})

    holder.close()
    with engine.connect() as after_crash:
        assert after_crash.execute(
            text("SELECT pg_try_advisory_lock(hashtext(:k))"), {"k": key_a}
        ).scalar(), "会话结束后 advisory lock 应当自动释放"
        after_crash.execute(text("SELECT pg_advisory_unlock(hashtext(:k))"), {"k": key_a})


def test_timestamps_are_timezone_aware(engine: Engine) -> None:

    with engine.connect() as conn:
        naive = conn.execute(
            text("""
                SELECT count(*) FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND data_type = 'timestamp without time zone'
            """)
        ).scalar()
    assert naive == 0, "存在不带时区的时间列"


def test_production_engine_sessions_are_utc() -> None:

    from db.session import get_engine

    try:
        engine = get_engine()
        with engine.connect() as conn:
            setting = conn.execute(text("SHOW timezone")).scalar()
            moment = conn.execute(text("SELECT now()")).scalar()
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL：{exc}")

    assert setting == "UTC", f"会话时区应为 UTC，实际是 {setting}"
    assert moment is not None and moment.utcoffset() == timedelta(0)
