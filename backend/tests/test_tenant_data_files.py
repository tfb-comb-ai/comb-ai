from __future__ import annotations

import uuid
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from contracts.dataset import DatasetSpec
from contracts.errors import AppError
from core.duckdb_sandbox import sandboxed
from core.settings import get_settings
from db.models import DataVersion
from modules.data_platform import repository, versioning

pytestmark = pytest.mark.integration


def test_sql_cannot_name_a_file_outside_its_own_list(tmp_path: Path) -> None:
    mine, theirs = tmp_path / "b" / "fact.parquet", tmp_path / "a" / "fact.parquet"
    for path, value in ((mine, 1), (theirs, 2)):
        path.parent.mkdir(parents=True)
        pq.write_table(pa.table({"id": [value]}), path)
    with sandboxed(tmp_path, allowed_paths=[mine]) as connection:
        assert connection.execute(f"SELECT id FROM read_parquet('{mine}')").fetchall() == [(1,)]
        with pytest.raises(Exception, match="disabled|Permission|not allowed"):
            connection.execute(f"SELECT id FROM read_parquet('{theirs}')").fetchall()


def test_versions_of_another_tenant_do_not_resolve() -> None:
    engine = create_engine(get_settings().database_url)
    source = f"files_{uuid.uuid4().hex[:10]}"
    try:
        with engine.connect() as connection, connection.begin() as transaction:
            with Session(bind=connection, info={"tenant_id": "t_files_a"}) as session:
                repository.save_dataset(
                    session,
                    DatasetSpec(
                        id=source,
                        name=source,
                        primary_key=["id"],
                        columns=[{"column": "id", "type": "integer", "nullable": False}],
                    ),
                )
                session.add(
                    DataVersion(
                        source_id=source,
                        version_id="v20261019T000000000",
                        path=source,
                        status="ready",
                        is_current=True,
                    )
                )
                session.flush()
                assert versioning.resolve_version(session, source, None).source_id == source
            with (
                Session(bind=connection, info={"tenant_id": "t_files_b"}) as session,
                pytest.raises(AppError),
            ):
                versioning.resolve_version(session, source, None)
            transaction.rollback()
    finally:
        engine.dispose()
