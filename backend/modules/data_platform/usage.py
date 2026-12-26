from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class DirectoryUsage:
    bytes_total: int

    bytes_reclaimable: int
    file_count: int


def directory_usage(path: Path) -> DirectoryUsage:

    directory = Path(path)
    if not directory.is_dir():
        return DirectoryUsage(0, 0, 0)

    seen: dict[tuple[int, int], tuple[int, int, int]] = {}
    file_count = 0

    for entry in directory.rglob("*"):
        try:
            info = entry.stat()
        except OSError:
            continue
        if not entry.is_file():
            continue

        file_count += 1
        key = (info.st_dev, info.st_ino)
        if key in seen:
            size, nlink, inside = seen[key]
            seen[key] = (size, nlink, inside + 1)
        else:
            seen[key] = (info.st_size, info.st_nlink, 1)

    total = sum(size for size, _, _ in seen.values())

    reclaimable = sum(size for size, nlink, inside in seen.values() if inside >= nlink)

    return DirectoryUsage(bytes_total=total, bytes_reclaimable=reclaimable, file_count=file_count)
