from __future__ import annotations

import uuid

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

from shuzi_assistant.migrate import upgrade_database
from shuzi_assistant.search_index import INDEXES, opclass
from tests.conftest import TEST_URL

pytestmark = pytest.mark.integration


@pytest.fixture
def restricted():

    assert TEST_URL is not None
    base = make_url(TEST_URL)
    suffix = uuid.uuid4().hex[:8]
    database, role, password = f"trgm_{suffix}_assistant_test", f"assistant_{suffix}", "pw"
    admin = create_engine(base.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{database}"'))
        conn.execute(text(f"CREATE ROLE \"{role}\" LOGIN PASSWORD '{password}'"))
    owner = create_engine(base.set(database=database), isolation_level="AUTOCOMMIT")
    with owner.connect() as conn:
        conn.execute(text("REVOKE ALL ON SCHEMA public FROM PUBLIC"))
        conn.execute(text(f'GRANT CONNECT ON DATABASE "{database}" TO "{role}"'))
        conn.execute(text(f'CREATE SCHEMA assistant AUTHORIZATION "{role}"'))
    url = base.set(database=database, username=role, password=password)
    try:
        yield url.render_as_string(hide_password=False), owner
    finally:
        owner.dispose()
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{database}" WITH (FORCE)'))
            conn.execute(text(f'DROP ROLE IF EXISTS "{role}"'))
        admin.dispose()


def _indexes(owner) -> dict[str, str]:
    with owner.connect() as conn:
        rows = conn.execute(
            text("select indexname, indexdef from pg_indexes where schemaname = 'assistant'")
        ).all()
    return {name: definition for name, definition in rows}


def test_without_pg_trgm_the_restricted_role_still_migrates_to_head(restricted):
    url, owner = restricted
    upgrade_database(url)
    names = _indexes(owner)
    assert "ix_message_session" in names, "其余迁移都跑完了"
    assert not any(name in names for name, _, _ in INDEXES), "没有扩展就不建三元组索引"


def test_installed_but_invisible_pg_trgm_is_skipped_then_used_once_granted(restricted):
    url, owner = restricted
    with owner.connect() as conn:
        conn.execute(text("CREATE EXTENSION pg_trgm SCHEMA public"))
    upgrade_database(url)
    assert not any(name in _indexes(owner) for name, _, _ in INDEXES)

    role = make_url(url).username
    with owner.connect() as conn:
        conn.execute(text(f'GRANT USAGE ON SCHEMA public TO "{role}"'))
    upgrade_database(url)
    names = _indexes(owner)
    for name, _, column in INDEXES:
        assert name in names and "gin_trgm_ops" in names[name] and column in names[name]


def test_the_operator_class_is_qualified_with_the_extension_schema():
    assert opclass("public") == '"public".gin_trgm_ops'
    assert opclass('we"ird') == '"we""ird".gin_trgm_ops'


def test_an_account_that_can_create_in_the_database_installs_pg_trgm_itself(restricted):

    url, owner = restricted
    database, role = make_url(url).database, make_url(url).username
    with owner.connect() as conn:
        conn.execute(text(f'GRANT CREATE ON DATABASE "{database}" TO "{role}"'))
    upgrade_database(url)
    names = _indexes(owner)
    for name, _, column in INDEXES:
        assert name in names and "gin_trgm_ops" in names[name] and column in names[name]


def test_a_same_named_btree_index_is_replaced_so_long_messages_can_be_saved(restricted):

    url, owner = restricted
    database, role = make_url(url).database, make_url(url).username
    upgrade_database(url)
    with owner.connect() as conn:
        conn.execute(text("CREATE INDEX ix_message_search_trgm ON assistant.message (search_text)"))
    assert "btree" in _indexes(owner)["ix_message_search_trgm"]

    upgrade_database(url)
    assert "ix_message_search_trgm" not in _indexes(owner)

    with owner.connect() as conn:
        conn.execute(text(f'GRANT CREATE ON DATABASE "{database}" TO "{role}"'))
        conn.execute(text("CREATE INDEX ix_message_search_trgm ON assistant.message (search_text)"))
    upgrade_database(url)
    assert "gin_trgm_ops" in _indexes(owner)["ix_message_search_trgm"]
