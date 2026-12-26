import pyarrow as pa
import pytest

from contracts.errors import AppError


def test_copy_type_mapping_never_uses_float_for_decimal() -> None:
    from modules.data_platform.cube_snapshot import postgres_type

    assert postgres_type(pa.decimal128(38, 6)) == "NUMERIC(38,6)"
    assert postgres_type(pa.int64()) == "BIGINT"
    with pytest.raises(AppError):
        postgres_type(pa.struct([pa.field("x", pa.int64())]))
