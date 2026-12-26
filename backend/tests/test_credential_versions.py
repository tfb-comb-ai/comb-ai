from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.models import CredentialVersion
from modules.data_platform import credentials as store

pytestmark = pytest.mark.integration


def put(session: Session, code: str, secret: str, **kw):

    existing = store.find_by_code(session, code, None)
    return store.save(
        session, code=code, credential_id=existing.id if existing else None, secret=secret, **kw
    )


@pytest.fixture(scope="module")
def engine() -> Iterator[Engine]:
    eng = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with eng.connect() as conn:
            conn.execute(text("SELECT version FROM credential_version LIMIT 0"))
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    yield eng
    eng.dispose()


@pytest.fixture
def session(engine: Engine) -> Iterator[Session]:
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as s:
        yield s
        s.rollback()


def test_rotating_keeps_the_old_value_retrievable(session: Session) -> None:
    put(session, "rot_key", "first", reason="初始")
    row, _ = put(session, "rot_key", "second", reason="上游要求轮换")
    session.flush()

    rows = store.versions(session, row.id)
    assert [r.version for r in rows] == [2, 1]

    assert store.reveal(session, row.id, 1) == "first"
    assert store.reveal(session, row.id, 2) == "second"

    assert rows[0].superseded_at is None
    assert rows[1].superseded_at is not None


def test_resubmitting_the_same_value_is_not_a_rotation(session: Session) -> None:

    row, first = put(session, "same_key", "unchanged")
    _, again = put(session, "same_key", "unchanged")
    session.flush()

    assert first is True
    assert again is False
    assert len(store.versions(session, row.id)) == 1


def test_purge_clears_the_value_but_keeps_the_facts(session: Session) -> None:
    for n in range(4):
        row, _ = put(session, "old_key", f"v{n}")
    session.flush()

    cleared = store.purge_expired_versions(session, keep_versions=2, keep_days=3650)
    session.flush()

    rows = store.versions(session, row.id)

    assert [r.secret_enc is not None for r in rows] == [True, True, False, False]
    assert cleared == 2

    for row_ in rows:
        assert row_.fingerprint
        assert row_.created_at is not None


def test_purge_never_touches_the_current_version(session: Session) -> None:

    row, _ = put(session, "ancient_key", "still-in-use")
    session.flush()
    session.execute(
        text("UPDATE credential_version SET created_at = :old WHERE credential_id = :id"),
        {"old": datetime.now(timezone.utc) - timedelta(days=9999), "id": row.id},
    )

    store.purge_expired_versions(session, keep_versions=1, keep_days=1)
    session.flush()

    assert store.reveal(session, row.id, 1) == "still-in-use"


def test_revealing_a_purged_version_says_why_and_offers_the_fingerprint(session: Session) -> None:
    put(session, "gone_key", "a")
    row, _ = put(session, "gone_key", "b")
    session.flush()
    store.purge_expired_versions(session, keep_versions=1, keep_days=3650)
    session.flush()

    with pytest.raises(InvalidRequestError, match="已过保留期"):
        store.reveal(session, row.id, 1)


def test_fingerprint_is_stable_and_distinguishes_values(session: Session) -> None:
    put(session, "fp_key", "alpha")
    put(session, "fp_key", "beta")
    row, _ = put(session, "fp_key", "alpha")
    session.flush()

    rows = {r.version: r.fingerprint for r in store.versions(session, row.id)}
    assert rows[1] == rows[3]
    assert rows[1] != rows[2]

    assert "alpha" not in rows[1]
    assert len(rows[1]) == 16


def test_deleting_a_credential_takes_its_history_with_it(session: Session) -> None:

    row, _ = put(session, "doomed_key", "x")
    session.flush()
    store.remove(session, row.id)
    session.flush()

    left = session.scalars(
        select(CredentialVersion).where(CredentialVersion.credential_id == row.id)
    ).all()
    assert left == []


def test_a_credential_older_than_the_history_table_can_still_be_edited(session: Session) -> None:

    from apps.api.routers.credentials import CredentialUpdate, update_credential
    from modules.governance.tokens import Principal

    row, _ = put(session, "legacy_probe", "v1", actor_id="t")
    session.flush()

    session.execute(
        text("DELETE FROM credential_version WHERE credential_id = :id"), {"id": row.id}
    )
    session.flush()
    assert store.versions(session, row.id) == []

    admin = Principal(actor_type="user", actor_id="t", role="admin")
    summary = update_credential(
        row.id, CredentialUpdate(secret="", description="只改说明"), session, admin
    )
    assert summary.description == "只改说明"
