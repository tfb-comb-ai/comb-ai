from __future__ import annotations

import contextlib
import os
import re
import uuid
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Protocol
from urllib.parse import parse_qsl, urlparse

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from dulwich.object_store import BaseObjectStore
from dulwich.objects import ObjectID, ShaFile

_SEGMENT = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
_SHA = re.compile(r"^[0-9a-f]{40}$")
MAGIC = b"SHZE"


class Keyring(Protocol):
    def current(self) -> tuple[int, bytes]: ...

    def key(self, version: int) -> bytes: ...


class _Raw:
    def __init__(self, data: bytes) -> None:
        self.data = data

    def read(self, *_args: Any) -> bytes:
        return self.data


class ObjectStore(BaseObjectStore):
    def __init__(self, keyring: Keyring | None = None) -> None:
        super().__init__()
        self.keyring = keyring

    def _read(self, key: str) -> bytes | None:
        raise NotImplementedError

    def _write(self, key: str, data: bytes) -> None:
        raise NotImplementedError

    def _exists(self, key: str) -> bool:
        raise NotImplementedError

    def _stat(self) -> Iterator[tuple[str, float]]:

        raise NotImplementedError

    def _delete(self, key: str) -> None:
        raise NotImplementedError

    def _keys(self) -> Iterator[str]:
        return (key for key, _mtime in self._stat())

    def remove_unreachable(self, keep: set[str], before: float) -> int:

        removed = 0
        for key, mtime in list(self._stat()):
            if mtime < before and key.replace("/", "") not in keep:
                self._delete(key)
                removed += 1
        return removed

    @staticmethod
    def _key(sha: bytes | str) -> str:
        text = sha.decode(errors="replace") if isinstance(sha, bytes) else sha
        if not _SHA.match(text):
            raise KeyError(sha)
        return f"{text[:2]}/{text[2:]}"

    def _seal(self, sha: str, data: bytes) -> bytes:
        if self.keyring is None:
            return data
        version, key = self.keyring.current()
        nonce = os.urandom(12)
        return (
            MAGIC
            + version.to_bytes(4, "big")
            + nonce
            + AESGCM(key).encrypt(nonce, data, sha.encode())
        )

    def _open(self, sha: str, data: bytes) -> bytes:
        if not data.startswith(MAGIC):
            return data
        if self.keyring is None:
            raise KeyError(f"对象 {sha} 已加密，但没有配置密钥（CODE_ENCRYPTION_KEYS）")
        version = int.from_bytes(data[4:8], "big")
        return AESGCM(self.keyring.key(version)).decrypt(data[8:20], data[20:], sha.encode())

    def contains_loose(self, sha: Any) -> bool:
        try:
            return self._exists(self._key(sha))
        except KeyError:
            return False

    def contains_packed(self, sha: Any) -> bool:
        return False

    @property
    def packs(self) -> list[Any]:
        return []

    def get_raw(self, name: Any) -> tuple[int, bytes]:
        key = self._key(name)
        data = self._read(key)
        if data is None:
            raise KeyError(name)
        text = name.decode() if isinstance(name, bytes) else str(name)
        obj = ShaFile.from_file(_Raw(self._open(text, data)))  # type: ignore[arg-type]
        return obj.type_num, obj.as_raw_string()

    def add_object(self, obj: ShaFile) -> None:
        key = self._key(obj.id)
        if self._exists(key):
            return
        self._write(key, self._seal(obj.id.decode(), obj.as_legacy_object()))

    def add_objects(self, objects: Iterable[tuple[ShaFile, Any]], progress: Any = None) -> None:
        for obj, _path in objects:
            self.add_object(obj)

    def __iter__(self) -> Iterator[ObjectID]:
        for key in self._keys():
            yield ObjectID(key.replace("/", "").encode())

    def write_commit_graph(self, refs: Any = None, reachable: bool = True) -> None:
        return None


class LocalObjectStore(ObjectStore):
    def __init__(self, root: Path, keyring: Keyring | None = None) -> None:
        super().__init__(keyring)
        self.root = root

    def _read(self, key: str) -> bytes | None:
        try:
            return (self.root / key).read_bytes()
        except FileNotFoundError:
            return None

    def _write(self, key: str, data: bytes) -> None:
        path = self.root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
        tmp.write_bytes(data)
        os.replace(tmp, path)

    def _exists(self, key: str) -> bool:
        return (self.root / key).exists()

    def _stat(self) -> Iterator[tuple[str, float]]:
        if not self.root.exists():
            return
        for fan in self.root.iterdir():
            for item in fan.iterdir():
                if not item.name.startswith("."):
                    yield f"{fan.name}/{item.name}", item.stat().st_mtime

    def _delete(self, key: str) -> None:
        (self.root / key).unlink(missing_ok=True)


class FsObjectStore(ObjectStore):
    def __init__(self, fs: Any, base: str, keyring: Keyring | None = None) -> None:
        super().__init__(keyring)
        self.fs = fs
        self.base = base.rstrip("/")

    def _read(self, key: str) -> bytes | None:
        try:
            with self.fs.open_input_stream(f"{self.base}/{key}") as handle:
                return bytes(handle.read())
        except FileNotFoundError:
            return None

    def _write(self, key: str, data: bytes) -> None:
        path = f"{self.base}/{key}"

        if self.fs.type_name == "local":
            self.fs.create_dir(path.rsplit("/", 1)[0], recursive=True)
        with self.fs.open_output_stream(path) as handle:
            handle.write(data)

    def _exists(self, key: str) -> bool:
        from pyarrow.fs import FileType

        return bool(self.fs.get_file_info(f"{self.base}/{key}").type != FileType.NotFound)

    def _stat(self) -> Iterator[tuple[str, float]]:
        from pyarrow.fs import FileSelector, FileType

        selector = FileSelector(self.base, recursive=True, allow_not_found=True)
        for info in self.fs.get_file_info(selector):
            if info.type == FileType.File:
                key = info.path[len(self.base) + 1 :]
                if _SHA.match(key.replace("/", "")):
                    yield key, info.mtime.timestamp() if info.mtime else float("inf")

    def _delete(self, key: str) -> None:
        with contextlib.suppress(FileNotFoundError):
            self.fs.delete_file(f"{self.base}/{key}")


@dataclass(frozen=True)
class Credentials:
    access_key: str
    secret_key: str


@lru_cache(maxsize=32)
def _filesystem(url: str, credentials: Credentials | None = None) -> tuple[Any, str]:

    from pyarrow.fs import FileSystem, S3FileSystem

    if credentials is None:
        return FileSystem.from_uri(url)  # type: ignore[no-any-return]
    parsed = urlparse(url)
    if parsed.scheme != "s3":
        raise ValueError("只有 s3:// 地址能带访问密钥")
    query = dict(parse_qsl(parsed.query))
    fs = S3FileSystem(
        access_key=credentials.access_key,
        secret_key=credentials.secret_key,
        region=query.get("region"),
        endpoint_override=query.get("endpoint_override"),
        scheme=query.get("scheme", "https"),
    )
    return fs, f"{parsed.netloc}{parsed.path}".rstrip("/")


class ChainedObjectStore(ObjectStore):
    def __init__(self, primary: ObjectStore, fallback: ObjectStore) -> None:
        super().__init__(primary.keyring)
        self.primary = primary
        self.fallback = fallback

    def _read(self, key: str) -> bytes | None:
        data = self.primary._read(key)
        return data if data is not None else self.fallback._read(key)

    def _write(self, key: str, data: bytes) -> None:
        self.primary._write(key, data)

    def _exists(self, key: str) -> bool:

        return self.primary._exists(key)

    def _stat(self) -> Iterator[tuple[str, float]]:
        seen: set[str] = set()
        for key, mtime in self.primary._stat():
            seen.add(key)
            yield key, mtime
        for key, mtime in self.fallback._stat():
            if key not in seen:
                yield key, mtime

    def _delete(self, key: str) -> None:
        raise RuntimeError("换存储地址期间不回收对象")


def _one(
    location: Path | str, prefix: str, keyring: Keyring | None, credentials: Credentials | None
) -> ObjectStore:
    if isinstance(location, str) and "://" in location:
        fs, base = _filesystem(location, credentials)
        return FsObjectStore(fs, f"{base.rstrip('/')}/{prefix}", keyring)
    return LocalObjectStore(Path(location) / prefix, keyring)


def open_store(
    location: Path | str,
    tenant_id: str,
    repo_id: str,
    keyring: Keyring | None = None,
    *,
    credentials: Credentials | None = None,
    fallback: tuple[Path | str, Credentials | None] | None = None,
) -> ObjectStore:

    if any(not _SEGMENT.match(x) or x in (".", "..") for x in (tenant_id, repo_id)):
        raise ValueError("租户或仓库编码不是安全的路径段")
    prefix = f"tenants/{tenant_id}/repos/{repo_id}/objects"
    store = _one(location, prefix, keyring, credentials)
    if fallback is None:
        return store
    return ChainedObjectStore(store, _one(fallback[0], prefix, keyring, fallback[1]))
