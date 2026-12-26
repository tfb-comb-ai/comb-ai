from __future__ import annotations

import json
import time
from dataclasses import dataclass

from sqlalchemy import select

from core.crypto import get_cipher
from core.settings import get_settings
from db.code_models import CodeRepo, TenantCodeStore
from db.session import get_engine
from modules.repository.store import Credentials, Keyring, ObjectStore, open_store

CACHE_SECONDS = 30
_cache: dict[str, tuple[float, Location | None]] = {}


@dataclass(frozen=True)
class Location:
    url: str
    credentials: Credentials | None
    previous: tuple[str, Credentials | None] | None


def _platform() -> str:
    settings = get_settings()
    return settings.code_store_url or str(settings.code_store_root)


def _seal(credentials: Credentials | None) -> str:
    if credentials is None:
        return ""
    return get_cipher().encrypt(
        json.dumps({"access_key": credentials.access_key, "secret_key": credentials.secret_key})
    )


def _open(sealed: str) -> Credentials | None:
    if not sealed:
        return None
    raw = json.loads(get_cipher().decrypt(sealed))
    return Credentials(access_key=raw["access_key"], secret_key=raw["secret_key"])


def location(tenant_id: str, *, fresh: bool = False) -> Location | None:

    hit = _cache.get(tenant_id)
    if hit is not None and not fresh and time.monotonic() - hit[0] < CACHE_SECONDS:
        return hit[1]
    with get_engine().connect() as conn:
        row = conn.execute(
            select(
                TenantCodeStore.url,
                TenantCodeStore.secret_enc,
                TenantCodeStore.previous_url,
                TenantCodeStore.previous_secret_enc,
            ).where(TenantCodeStore.tenant_id == tenant_id)
        ).first()
    found = (
        Location(
            url=row.url,
            credentials=_open(row.secret_enc),
            previous=(row.previous_url, _open(row.previous_secret_enc))
            if row.previous_url is not None
            else None,
        )
        if row is not None
        else None
    )
    _cache[tenant_id] = (time.monotonic(), found)
    return found


def open_for(repo: CodeRepo, keyring: Keyring | None) -> ObjectStore:
    found = location(repo.tenant_id)
    if found is None:
        return open_store(_platform(), repo.tenant_id, repo.id, keyring)
    previous = None
    if found.previous is not None:
        previous = (found.previous[0] or _platform(), found.previous[1])
    return open_store(
        found.url or _platform(),
        repo.tenant_id,
        repo.id,
        keyring,
        credentials=found.credentials,
        fallback=previous,
    )


def migrating(tenant_id: str) -> bool:
    found = location(tenant_id, fresh=True)
    return found is not None and found.previous is not None
