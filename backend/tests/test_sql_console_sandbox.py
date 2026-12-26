from __future__ import annotations

from pathlib import Path

import duckdb
import pytest

from modules.sql_console.sandbox import QueryTimeoutError, interrupt_after, sandboxed


@pytest.fixture
def data_root(tmp_path: Path) -> Path:
    root = tmp_path / "data"
    root.mkdir()
    duckdb.connect().execute(
        f"COPY (SELECT 1 AS id, 'a' AS name) TO '{root}/t.parquet' (FORMAT PARQUET)"
    )
    return root


def test_can_read_own_data(data_root: Path) -> None:
    with sandboxed(data_root, allowed_paths=[data_root / "t.parquet"]) as con:
        row = con.execute(f"SELECT count(*) FROM read_parquet('{data_root}/t.parquet')").fetchone()
    assert row is not None and row[0] == 1


def test_plain_computation_works(data_root: Path) -> None:
    with sandboxed(data_root) as con:
        assert con.execute("SELECT 1 + 1").fetchone()[0] == 2


def test_cannot_read_arbitrary_files(data_root: Path) -> None:

    with sandboxed(data_root) as con, pytest.raises(Exception, match="Permission|not allowed"):
        con.execute("SELECT * FROM read_csv('/etc/passwd', header=false)").fetchall()


def test_cannot_write_outside_data_root(data_root: Path, tmp_path: Path) -> None:
    target = tmp_path / "evil.csv"
    with sandboxed(data_root) as con, pytest.raises(Exception, match="Permission|not allowed"):
        con.execute(f"COPY (SELECT 1) TO '{target}'")
    assert not target.exists()


def test_cannot_install_extensions(data_root: Path) -> None:

    with sandboxed(data_root) as con, pytest.raises(duckdb.Error):
        con.execute("INSTALL httpfs")


def test_cannot_reach_network(data_root: Path) -> None:
    with sandboxed(data_root) as con, pytest.raises(Exception, match="Permission|not allowed|HTTP"):
        con.execute("SELECT * FROM read_csv('https://example.com/a.csv')").fetchall()


def test_configuration_is_locked(data_root: Path) -> None:

    with sandboxed(data_root) as con:
        for stmt in (
            "SET enable_external_access=true",
            "SET allowed_directories=['/']",
            "SET lock_configuration=false",
        ):
            with pytest.raises(Exception, match="Cannot change"):
                con.execute(stmt)


def test_allowed_directories_alone_would_not_be_enough(data_root: Path) -> None:

    naive = duckdb.connect()
    naive.execute(f"SET allowed_directories=['{data_root}']")

    rows = naive.execute("SELECT * FROM read_csv('/etc/passwd', header=false) LIMIT 1").fetchall()
    naive.close()
    assert rows, "前提变了：单独设 allowed_directories 现在能挡住了，沙箱实现可以简化"


def test_interrupt_after_stops_a_runaway_query(data_root: Path) -> None:

    with (
        sandboxed(data_root) as con,
        pytest.raises(QueryTimeoutError),
        interrupt_after(con, 0.5),
    ):
        con.execute("SELECT count(*) FROM range(100000000) a, range(100000) b").fetchall()


def test_interrupt_does_not_fire_for_fast_queries(data_root: Path) -> None:
    with sandboxed(data_root) as con, interrupt_after(con, 30):
        assert con.execute("SELECT 42").fetchone()[0] == 42


@pytest.mark.parametrize(
    "query",
    [
        "SELECT * FROM read_parquet('{path}')",
        "WITH hidden AS (SELECT * FROM read_parquet('{path}')) SELECT * FROM hidden",
    ],
)
def test_file_scope_rejects_sibling_and_symlink(data_root: Path, query: str) -> None:
    import shutil

    allowed = data_root / "t.parquet"
    hidden = data_root / "hidden.parquet"
    shutil.copyfile(allowed, hidden)
    alias = data_root / "alias.parquet"
    alias.symlink_to(hidden)
    with sandboxed(data_root, allowed_paths=[allowed]) as con:
        assert con.execute(f"SELECT count(*) FROM read_parquet('{allowed}')").fetchone() == (1,)
        for path in (hidden, alias):
            with pytest.raises(duckdb.Error, match="Permission|not allowed"):
                con.execute(query.format(path=path)).fetchall()
        directories = con.execute("SELECT current_setting('allowed_directories')").fetchone()[0]
        temporary = con.execute("SELECT current_setting('temp_directory')").fetchone()[0]
        assert [Path(d).resolve() for d in directories] == [Path(temporary).resolve()]
        assert Path(temporary).resolve() != data_root.resolve()


def test_default_sandbox_has_no_file_access(data_root: Path) -> None:
    with sandboxed(data_root) as con, pytest.raises(duckdb.Error, match="Permission|not allowed"):
        con.execute(f"SELECT * FROM read_parquet('{data_root}/t.parquet')").fetchall()


def test_whitelist_rejects_symlink_outside_root(data_root: Path, tmp_path: Path) -> None:
    outside = tmp_path / "outside.parquet"
    outside.write_bytes((data_root / "t.parquet").read_bytes())
    alias = data_root / "alias.parquet"
    alias.symlink_to(outside)
    with pytest.raises(ValueError, match="白名单"), sandboxed(data_root, allowed_paths=[alias]):
        pass


def test_directory_and_file_whitelists_are_a_union(data_root: Path) -> None:

    hidden = data_root / "hidden.parquet"
    hidden.write_bytes((data_root / "t.parquet").read_bytes())
    with duckdb.connect() as con:
        con.execute(f"SET allowed_paths=['{data_root}/t.parquet']")
        con.execute(f"SET allowed_directories=['{data_root}']")
        con.execute("SET enable_external_access=false")
        assert con.execute(f"SELECT count(*) FROM read_parquet('{hidden}')").fetchone() == (1,)


def test_temporary_spill_directory_is_private_and_removed(data_root: Path) -> None:
    with sandboxed(data_root) as first, sandboxed(data_root) as second:
        temporary = Path(first.execute("SELECT current_setting('temp_directory')").fetchone()[0])
        secret = temporary / "scratch.parquet"
        first.execute(f"COPY (SELECT 42 AS secret) TO '{secret}' (FORMAT PARQUET)")
        with pytest.raises(duckdb.Error, match="Permission|not allowed"):
            second.execute(f"SELECT * FROM read_parquet('{secret}')").fetchall()
    assert not temporary.exists()
