from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from contracts.version import VersionManifest, make_version_id

MANIFEST_NAME = "_manifest.json"


class VersionLayout:
    def __init__(self, root: Path, source_id: str, version_id: str) -> None:
        self.root = Path(root)
        self.source_id = source_id

        self.version_id = version_id

    @property
    def directory(self) -> Path:
        return self.root / self.source_id / self.version_id

    def table_path(self, table: str) -> Path:
        return self.directory / f"{table}.parquet"

    @property
    def manifest_path(self) -> Path:
        return self.directory / MANIFEST_NAME

    def ensure_directory(self) -> Path:
        self.directory.mkdir(parents=True, exist_ok=True)
        return self.directory

    def write_manifest(self, manifest: VersionManifest) -> Path:

        path = self.manifest_path
        path.write_text(manifest.model_dump_json(indent=2))
        return path

    def read_manifest(self) -> VersionManifest:
        payload = json.loads(self.manifest_path.read_text())

        if isinstance(payload, dict):
            payload.pop("companions", None)
        return VersionManifest.model_validate(payload)

    def exists(self) -> bool:
        return self.directory.is_dir()


def new_version_layout(root: Path, source_id: str, moment: datetime | None = None) -> VersionLayout:

    moment = moment or datetime.now(timezone.utc)
    return VersionLayout(root, source_id, make_version_id(moment))


def list_version_ids(root: Path, source_id: str) -> list[str]:

    source_dir = Path(root) / source_id
    if not source_dir.is_dir():
        return []
    return sorted(
        child.name
        for child in source_dir.iterdir()
        if child.is_dir() and child.name.startswith("v")
    )


def read_manifest_at(root: Path, source_id: str, version_id: str) -> VersionManifest | None:
    layout = VersionLayout(root, source_id, version_id)
    if not layout.manifest_path.is_file():
        return None
    try:
        return layout.read_manifest()
    except (json.JSONDecodeError, ValueError):
        return None
