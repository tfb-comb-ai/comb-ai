from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

import pyarrow as pa
import pyarrow.parquet as pq
import pytest

from contracts.errors import AppError
from contracts.schema import ColumnSpec, DatasetSchema
from contracts.sql import ExternalSource, SqlRequest
from contracts.version import VersionRef
from modules.sql_console.external import ExternalTable
from modules.sql_console.service import SqlConsoleService, VisibleDataset

DATASET = "fact_demo"


def _console(tmp_path: Path, rows: list[dict[str, str]]) -> SqlConsoleService:

    root = tmp_path / "data"
    parquet = root / DATASET / "v20260901T000000000" / f"{DATASET}.parquet"
    parquet.parent.mkdir(parents=True)
    pq.write_table(pa.Table.from_pylist(rows), parquet)

    schema = DatasetSchema(
        table=DATASET,
        source_id=DATASET,
        name="估值事实",
        columns=[
            ColumnSpec(name="entity_id", label="实体编码", description="业务主键", type="string"),
            ColumnSpec(name="amount", type="string"),
        ],
        primary_key=["entity_id"],
    )
    visible = VisibleDataset(
        schema=schema,
        version=VersionRef(
            source_id=DATASET,
            version_id="v20260901T000000000",
            path=str(parquet.parent),
            created_at=datetime(2026, 9, 1, tzinfo=timezone.utc),
        ),
        parquet=parquet,
    )
    return SqlConsoleService(data_root=root, datasets=[visible])


def test_external_table_is_registered_and_joinable(tmp_path: Path) -> None:

    console = _console(
        tmp_path, [{"entity_id": "E1", "amount": "10"}, {"entity_id": "E2", "amount": "20"}]
    )
    live = ExternalTable(
        alias="org",
        connection_id="dw",
        table=pa.table({"code": ["E1", "E2"], "name": ["一号库", "二号库"]}),
        rows=2,
    )
    result = console.execute(
        SqlRequest(
            sql=(
                f'SELECT f.entity_id, f.amount, o.name FROM "{DATASET}" f '
                "JOIN org o ON f.entity_id = o.code ORDER BY f.entity_id"
            )
        ),
        [live],
    )
    assert [row[2] for row in result.rows] == ["一号库", "二号库"]


def test_schema_and_sample_expose_bounded_column_preview(tmp_path: Path) -> None:
    console = _console(tmp_path, [{"entity_id": f"E{i}", "amount": str(i)} for i in range(5)])
    dataset = console.describe().datasets[0]
    column = dataset.columns[0]
    assert (column.name, column.label, column.description) == ("entity_id", "实体编码", "业务主键")

    assert dataset.label == "估值事实"
    assert [row[0] for row in console.sample(DATASET).rows] == ["E0", "E1", "E2"]
    with pytest.raises(AppError):
        console.sample("not_visible")


def test_live_side_is_reported_separately_from_versions(tmp_path: Path) -> None:

    console = _console(tmp_path, [{"entity_id": "E1", "amount": "10"}])
    live = ExternalTable(alias="org", connection_id="dw", table=pa.table({"code": ["E1"]}), rows=1)
    result = console.execute(SqlRequest(sql=f'SELECT * FROM "{DATASET}"'), [live])

    assert result.versions == {DATASET: "v20260901T000000000"}
    assert result.live_sources == {"org": 1}


def test_registering_external_tables_does_not_open_the_sandbox(tmp_path: Path) -> None:

    console = _console(tmp_path, [{"entity_id": "E1", "amount": "10"}])
    live = ExternalTable(alias="x", connection_id="dw", table=pa.table({"a": [1]}), rows=1)
    with pytest.raises(AppError):
        console.execute(SqlRequest(sql="SELECT * FROM read_csv('/etc/passwd')"), [live])


def test_duplicate_aliases_are_rejected() -> None:

    from modules.sql_console import external

    sources = [
        ExternalSource(alias="org", connection_id="a", sql="SELECT 1"),
        ExternalSource(alias="org", connection_id="b", sql="SELECT 2"),
    ]
    with pytest.raises(AppError, match="别名不能重复"):
        external.resolve(None, sources, data_root=Path("."))  # type: ignore[arg-type]


def test_secret_reference_in_dsn_must_exist() -> None:

    from modules.data_platform.credentials import render_secrets

    assert render_secrets("pg://u:{{secret.pw}}@h/db", {"pw": "s3cr3t"}) == "pg://u:s3cr3t@h/db"
    with pytest.raises(AppError, match="平台 → 凭证"):
        render_secrets("pg://u:{{secret.没建过}}@h/db", {})


@pytest.mark.parametrize("operation", ["validate", "execute"])
def test_console_cannot_read_unlisted_snapshot(tmp_path: Path, operation: str) -> None:
    console = _console(tmp_path, [{"entity_id": "E1", "amount": "10"}])
    hidden = console.data_root / "hidden.parquet"
    pq.write_table(pa.table({"secret": ["restricted"]}), hidden)
    query = SqlRequest(
        sql=f"WITH hidden AS (SELECT * FROM read_parquet('{hidden}')) SELECT * FROM hidden"
    )
    if operation == "validate":
        assert not console.validate(query).ok
    else:
        with pytest.raises(AppError, match="Permission|not allowed"):
            console.execute(query)
