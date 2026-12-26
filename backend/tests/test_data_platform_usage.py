from __future__ import annotations

import os
from pathlib import Path

from modules.data_platform.usage import directory_usage


def _write(path: Path, size: int) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)
    return path


def test_empty_directory(tmp_path: Path) -> None:
    usage = directory_usage(tmp_path)
    assert (usage.bytes_total, usage.bytes_reclaimable, usage.file_count) == (0, 0, 0)


def test_missing_directory_is_zero_not_error(tmp_path: Path) -> None:

    usage = directory_usage(tmp_path / "nope")
    assert (usage.bytes_total, usage.bytes_reclaimable) == (0, 0)


def test_plain_files_are_fully_reclaimable(tmp_path: Path) -> None:
    _write(tmp_path / "fact.parquet", 1000)
    _write(tmp_path / "_manifest.json", 200)
    usage = directory_usage(tmp_path)
    assert usage.bytes_total == 1200
    assert usage.bytes_reclaimable == 1200
    assert usage.file_count == 2


def test_file_hardlinked_outside_is_not_reclaimable(tmp_path: Path) -> None:

    other = tmp_path / "v1"
    target = tmp_path / "v2"
    dim = _write(other / "dim_entity.parquet", 5000)
    target.mkdir()
    os.link(dim, target / "dim_entity.parquet")
    _write(target / "fact.parquet", 3000)

    usage = directory_usage(target)
    assert usage.bytes_total == 8000, "目录占用要算全额"
    assert usage.bytes_reclaimable == 3000, "被外部引用的维度表不算可释放"


def test_hardlinks_entirely_inside_are_reclaimable(tmp_path: Path) -> None:

    original = _write(tmp_path / "a.parquet", 4000)
    os.link(original, tmp_path / "b.parquet")

    usage = directory_usage(tmp_path)
    assert usage.bytes_total == 4000, "同一个 inode 只算一次（与 du 一致）"
    assert usage.bytes_reclaimable == 4000
    assert usage.file_count == 2


def test_counts_nested_directories(tmp_path: Path) -> None:
    _write(tmp_path / "a.parquet", 100)
    _write(tmp_path / "sub" / "b.parquet", 250)
    usage = directory_usage(tmp_path)
    assert usage.bytes_total == 350
    assert usage.bytes_reclaimable == 350
