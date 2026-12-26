from decimal import Decimal
from pathlib import Path

import pytest

from contracts.errors import InvalidRequestError
from modules.data_platform.table_rows import _encode, read_parquet_page


def _write(tmp_path: Path) -> Path:
    import duckdb

    target = tmp_path / "t.parquet"
    duckdb.connect().execute(
        "COPY (SELECT * FROM (VALUES "
        "('A', 12345678901234567890.123456789::DECIMAL(38,9), 3), "
        "('B', 0.1::DECIMAL(38,9), 4)"
        f") AS t(code, amount, qty)) TO '{target}' (FORMAT PARQUET)"
    )
    return target


def test_decimal_出去必须是字符串而不是_json_number(tmp_path):

    result = read_parquet_page(_write(tmp_path), limit=10, offset=0, version="v1")
    amount = [c for c in result.columns if c.name == "amount"][0]
    assert amount.type == "decimal"
    assert result.rows[0][1] == "12345678901234567890.123456789"
    assert isinstance(result.rows[0][1], str)
    assert result.rows[1][1] == "0.100000000"


def test_超过上限报错而不是悄悄截断(tmp_path):
    with pytest.raises(InvalidRequestError, match="超过"):
        read_parquet_page(_write(tmp_path), limit=1, offset=0, version="v1")


def test_encode_只动_decimal():
    assert _encode(Decimal("1.10")) == "1.10"
    assert _encode(3) == 3
    assert _encode(None) is None
    assert _encode("x") == "x"
