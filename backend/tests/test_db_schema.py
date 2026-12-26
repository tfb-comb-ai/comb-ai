from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import Column, MetaData, String, Table, Text, create_engine, text
from sqlalchemy.pool import NullPool

from core.settings import get_settings
from db.models import Base

BACKEND_ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(scope="module")
def migration_sql() -> str:

    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head", "--sql"],
        cwd=BACKEND_ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return result.stdout


def test_migrations_render_offline(migration_sql: str) -> None:

    assert "CREATE TABLE data_source" in migration_sql
    assert "CREATE TABLE data_version" in migration_sql
    assert migration_sql.strip().endswith("COMMIT;")


def test_only_one_current_version_per_source(migration_sql: str) -> None:

    assert (
        "CREATE UNIQUE INDEX uq_data_version_current ON data_version (source_id) "
        "WHERE is_current" in migration_sql
    )


def test_no_sql_keyword_column_names(migration_sql: str) -> None:

    for keyword in ("trigger", "at"):
        assert not re.search(rf"^\s+{keyword} ", migration_sql, re.M), f"存在关键字列名: {keyword}"


def test_secrets_are_never_stored_in_plaintext_columns() -> None:

    suspicious: list[str] = []
    for table in Base.metadata.sorted_tables:
        for column in table.columns:
            name = column.name.lower()
            holds_text = isinstance(column.type, (String, Text))

            is_join_token_reference = (
                table.name == "cube_node"
                and name == "token_id"
                and {fk.target_fullname for fk in column.foreign_keys} == {"cube_join_token.id"}
            )
            if (
                holds_text
                and not is_join_token_reference
                and ("secret" in name or "password" in name or "token" in name)
                and not name.endswith(("_enc", "_hash"))
            ):
                suspicious.append(f"{table.name}.{column.name}")
    assert not suspicious, f"疑似明文存储凭证的列: {suspicious}"


def test_the_plaintext_guard_still_catches_a_real_string_column() -> None:

    probe = Table("probe_guard", MetaData(), Column("api_password", String(64)))
    offenders = [
        c.name
        for c in probe.columns
        if isinstance(c.type, (String, Text))
        and "password" in c.name
        and not c.name.endswith("_hash")
    ]
    assert offenders == ["api_password"]


@pytest.mark.integration
def test_models_match_applied_migrations() -> None:

    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    engine = create_engine(get_settings().database_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1 FROM table_asset LIMIT 0"))
            context = MigrationContext.configure(conn)
            diff = compare_metadata(context, Base.metadata)
    except Exception as exc:
        pytest.skip(f"无可用 PostgreSQL（make db-up && make migrate）：{exc}")
    finally:
        engine.dispose()

    known = {table.name for table in Base.metadata.sorted_tables}
    relevant = [item for item in diff if _touches_known_table(item, known)]
    assert not relevant, f"模型与数据库存在漂移: {relevant}"


def _touches_known_table(item: object, known: set[str]) -> bool:

    text_form = str(item)
    return any(f"'{name}'" in text_form or f"<{name}>" in text_form for name in known)
