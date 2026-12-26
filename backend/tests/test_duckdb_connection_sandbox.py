from __future__ import annotations

from pathlib import Path

import duckdb
import pytest

from contracts.connection import ConnectionSpec
from modules.data_platform import connection


@pytest.fixture
def setup(tmp_path: Path):
    root = tmp_path / "data"
    (root / "other_asset" / "v1").mkdir(parents=True)
    other = root / "other_asset" / "v1" / "t.parquet"
    with duckdb.connect() as con:
        con.execute(f"COPY (SELECT 42 AS secret) TO '{other}' (FORMAT PARQUET)")
    duckdb.connect(str(root / "other.duckdb")).close()
    with duckdb.connect(str(root / "mine.duckdb")) as con:
        con.execute("CREATE TABLE t AS SELECT 1 AS n")
    spec = ConnectionSpec(id="c1", name="c1", kind="duckdb", dsn="duckdb:///mine.duckdb")
    return spec, root, other


def _read(spec: ConnectionSpec, root: Path, sql: str):
    return connection.read_sql(spec, spec.dsn, sql, max_rows=10, data_root=root)


def test_own_file_still_queryable(setup):
    spec, root, _ = setup
    assert _read(spec, root, "SELECT n FROM t") == [{"n": 1}]
    assert (
        connection.read_arrow(
            spec, spec.dsn, "SELECT n FROM t", max_rows=10, data_root=root
        ).num_rows
        == 1
    )


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT * FROM read_parquet('{other}')",
        "SELECT * FROM read_parquet('{root}/*/*/*.parquet')",
        "SELECT * FROM glob('{root}/*')",
        "SELECT count(*) AS n FROM read_text('/etc/passwd')",
        "SELECT count(*) AS n FROM read_blob('/proc/self/environ')",
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT * FROM read_json('/etc/hostname')",
    ],
)
def test_reading_other_files_is_refused(setup, sql):
    spec, root, other = setup
    with pytest.raises(Exception, match="(?i)permission|disabled|not allowed|access"):
        _read(spec, root, sql.format(other=other, root=root))


@pytest.mark.parametrize(
    "statement",
    [
        "ATTACH '{root}/other.duckdb' AS o",
        "COPY (SELECT 1) TO '{root}/leak.csv'",
        "INSTALL httpfs",
        "LOAD httpfs",
        "SET enable_external_access=true",
        "SET allowed_directories=['/']",
    ],
)
def test_side_effects_are_refused_on_raw_connection(setup, statement):

    spec, root, _ = setup
    engine = connection.build_engine(spec, spec.dsn, data_root=root)
    try:
        raw = engine.raw_connection()
        try:
            with pytest.raises(duckdb.Error):
                raw.cursor().execute(statement.format(root=root))
        finally:
            raw.close()
    finally:
        engine.dispose()
    assert not (root / "leak.csv").exists()
