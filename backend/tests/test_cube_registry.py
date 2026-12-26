from pathlib import Path

import pytest

from contracts.errors import AppError


def test_binding_refuses_paths_outside_data_root(tmp_path: Path) -> None:
    from modules.cube_gateway.registry import validate_parquet

    with pytest.raises(AppError):
        validate_parquet(tmp_path, Path("/etc/passwd"))


def test_binding_maps_only_verified_parquet(tmp_path: Path) -> None:
    import pyarrow as pa
    import pyarrow.parquet as pq

    from modules.cube_gateway.registry import validate_parquet

    path = tmp_path / "dataset" / "v1" / "fact.parquet"
    path.parent.mkdir(parents=True)
    pq.write_table(pa.table({"id": [1]}), path)
    validate_parquet(tmp_path, path)
    with pytest.raises(AppError):
        validate_parquet(tmp_path, path.parent / "missing.parquet")
