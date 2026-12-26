from __future__ import annotations

import base64
import time
from functools import lru_cache
from typing import Any

from cryptography.fernet import Fernet, MultiFernet
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.code_models import TenantKey
from db.session import get_engine

CACHE_SECONDS = 60
_cache: dict[str, tuple[float, dict[int, bytes]]] = {}


_KMS = b"kms:"

_CONTEXT = {"purpose": "shuzi-code-tenant-key"}


@lru_cache(maxsize=4)
def _kms_client(region: str, endpoint: str) -> Any:
    import boto3

    return boto3.client("kms", region_name=region or None, endpoint_url=endpoint or None)


class Master:
    def __init__(self, fernet: MultiFernet | None, kms_key: str, kms: Any) -> None:
        self.fernet = fernet
        self.kms_key = kms_key
        self.kms = kms

    def encrypt(self, data: bytes) -> bytes:
        if self.kms_key:
            blob = self.kms.encrypt(KeyId=self.kms_key, Plaintext=data, EncryptionContext=_CONTEXT)
            return _KMS + base64.b64encode(blob["CiphertextBlob"])
        assert self.fernet is not None
        return self.fernet.encrypt(data)

    def decrypt(self, token: bytes) -> bytes:
        if token.startswith(_KMS):
            if self.kms is None:
                raise InvalidRequestError("数据密钥由云 KMS 包裹，但没有配置 CODE_KMS_KEY_ID")
            blob = base64.b64decode(token[len(_KMS) :])
            return bytes(
                self.kms.decrypt(CiphertextBlob=blob, EncryptionContext=_CONTEXT)["Plaintext"]
            )
        if self.fernet is None:
            raise InvalidRequestError(
                "数据密钥由 Fernet 主密钥包裹，但 CODE_ENCRYPTION_KEYS 是空的"
            )
        return self.fernet.decrypt(token)

    def rotate(self, token: bytes) -> bytes:
        return self.encrypt(self.decrypt(token))


def _master() -> Master | None:
    settings = get_settings()
    raw = [k.strip() for k in settings.code_encryption_keys.split(",") if k.strip()]
    fernet = MultiFernet([Fernet(k.encode()) for k in raw]) if raw else None
    key = settings.code_kms_key_id.strip()
    if fernet is None and not key:
        return None
    kms = _kms_client(settings.code_kms_region, settings.code_kms_endpoint) if key else None
    return Master(fernet, key, kms)


def _wrapped_new_key(master: Master) -> str:
    return master.encrypt(AESGCM.generate_key(bit_length=256)).decode()


class TenantKeyring:
    def __init__(self, tenant_id: str, master: Master) -> None:
        self.tenant_id = tenant_id
        self.master = master

    def _load(self, *, fresh: bool = False) -> dict[int, bytes]:
        hit = _cache.get(self.tenant_id)
        if hit is not None and not fresh and time.monotonic() - hit[0] < CACHE_SECONDS:
            return hit[1]
        with get_engine().connect() as conn:
            rows = conn.execute(
                select(TenantKey.version, TenantKey.wrapped).where(
                    TenantKey.tenant_id == self.tenant_id
                )
            ).all()
        keys = {version: self.master.decrypt(wrapped.encode()) for version, wrapped in rows}
        _cache[self.tenant_id] = (time.monotonic(), keys)
        return keys

    def current(self) -> tuple[int, bytes]:
        keys = self._load()
        if not keys:
            with get_engine().begin() as conn:
                conn.execute(
                    insert(TenantKey)
                    .values(
                        tenant_id=self.tenant_id, version=1, wrapped=_wrapped_new_key(self.master)
                    )
                    .on_conflict_do_nothing()
                )
            keys = self._load(fresh=True)
        version = max(keys)
        return version, keys[version]

    def key(self, version: int) -> bytes:
        keys = self._load()
        if version not in keys:
            keys = self._load(fresh=True)
        return keys[version]


def keyring(tenant_id: str) -> TenantKeyring | None:
    master = _master()
    return TenantKeyring(tenant_id, master) if master is not None else None


def rotate(tenant_id: str) -> int:

    master = _master()
    if master is None:
        raise InvalidRequestError("没有配置代码对象加密（CODE_ENCRYPTION_KEYS），无从轮换")

    with get_engine().begin() as conn:
        version = (
            conn.scalar(select(func.max(TenantKey.version)).where(TenantKey.tenant_id == tenant_id))
            or 0
        ) + 1
        conn.execute(
            insert(TenantKey).values(
                tenant_id=tenant_id, version=version, wrapped=_wrapped_new_key(master)
            )
        )
    _cache.pop(tenant_id, None)
    return version


def rewrap() -> int:

    master = _master()
    if master is None:
        raise InvalidRequestError("没有配置代码对象加密（CODE_ENCRYPTION_KEYS）")
    with get_engine().begin() as conn:
        rows = conn.execute(
            select(TenantKey.tenant_id, TenantKey.version, TenantKey.wrapped).with_for_update()
        ).all()
        for tenant_id, version, wrapped in rows:
            conn.execute(
                update(TenantKey)
                .where(TenantKey.tenant_id == tenant_id, TenantKey.version == version)
                .values(wrapped=master.rotate(wrapped.encode()).decode())
            )
    _cache.clear()
    return len(rows)


def status(tenant_id: str) -> tuple[str | None, list[tuple[int, Any]]]:

    settings = get_settings()
    source = (
        "kms"
        if settings.code_kms_key_id.strip()
        else "fernet"
        if settings.code_encryption_keys.strip()
        else None
    )
    with get_engine().connect() as conn:
        rows = conn.execute(
            select(TenantKey.version, TenantKey.created_at)
            .where(TenantKey.tenant_id == tenant_id)
            .order_by(TenantKey.version)
        ).all()
    return source, [(version, created) for version, created in rows]
