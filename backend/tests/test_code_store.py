from __future__ import annotations

import json
import os
import uuid
from pathlib import Path

import pytest
from cryptography.exceptions import InvalidTag
from cryptography.fernet import Fernet
from pyarrow.fs import LocalFileSystem
from sqlalchemy import delete, select

from contracts.errors import InvalidRequestError
from core.settings import get_settings
from db.code_models import TenantKey
from db.session import get_engine
from modules.codebase import keys
from modules.repository import engine
from modules.repository.store import MAGIC, FsObjectStore, LocalObjectStore, open_store
from tests.test_code_repository import (
    _env,
    default_env,  # noqa: F401
)


class FixedKeyring:
    def __init__(self) -> None:
        self.keys = {1: os.urandom(32)}

    def current(self) -> tuple[int, bytes]:
        version = max(self.keys)
        return version, self.keys[version]

    def key(self, version: int) -> bytes:
        return self.keys[version]


def _write_history(store) -> str:
    blob = engine.put_blob(store, '名称: 销售\n金额: "1234.50"\n'.encode())
    tree = engine.write_tree(store, {"sales/dataset.yaml": blob})
    return engine.create_commit(store, tree=tree, parents=[], author="a <a>", message="初始化")


@pytest.mark.parametrize("backend", ["local", "fs"])
def test_both_backends_store_the_same_git_objects(tmp_path: Path, backend: str) -> None:
    store = (
        LocalObjectStore(tmp_path / "objects")
        if backend == "local"
        else FsObjectStore(LocalFileSystem(), str(tmp_path / "objects"))
    )
    head = _write_history(store)
    assert engine.files_at(store, head).keys() == {"sales/dataset.yaml"}
    assert engine.get_blob(store, engine.files_at(store, head)["sales/dataset.yaml"]).decode() == (
        '名称: 销售\n金额: "1234.50"\n'
    )

    assert head == _write_history(LocalObjectStore(tmp_path / "other"))
    assert len(set(store)) == 4


def test_open_store_picks_the_backend_from_the_location(tmp_path: Path) -> None:
    assert isinstance(open_store(tmp_path, "t1", "r1"), LocalObjectStore)
    store = open_store(f"file://{tmp_path}/bucket", "t1", "r1")
    assert isinstance(store, FsObjectStore)
    assert store.base.endswith("bucket/tenants/t1/repos/r1/objects")
    with pytest.raises(ValueError):
        open_store(tmp_path, "..", "r1")


def test_encrypted_objects_hide_content_and_are_bound_to_their_sha(tmp_path: Path) -> None:
    keyring = FixedKeyring()
    store = LocalObjectStore(tmp_path, keyring)
    secret = engine.put_blob(store, "SELECT 机密 FROM 成本\n".encode())
    other = engine.put_blob(store, b"other\n")
    raw = (tmp_path / secret[:2] / secret[2:]).read_bytes()
    assert raw.startswith(MAGIC) and "机密".encode() not in raw
    assert engine.get_blob(store, secret).decode() == "SELECT 机密 FROM 成本\n"

    with pytest.raises(KeyError, match="已加密"):
        engine.get_blob(LocalObjectStore(tmp_path), secret)

    (tmp_path / other[:2] / other[2:]).write_bytes(raw)
    with pytest.raises(InvalidTag):
        engine.get_blob(store, other)


def test_rotation_keeps_old_objects_readable_and_plaintext_still_reads(tmp_path: Path) -> None:
    plain = engine.put_blob(LocalObjectStore(tmp_path), b"written before encryption\n")
    keyring = FixedKeyring()
    store = LocalObjectStore(tmp_path, keyring)
    first = engine.put_blob(store, b"v1\n")
    keyring.keys[2] = os.urandom(32)
    second = engine.put_blob(store, b"v2\n")
    assert (tmp_path / second[:2] / second[2:]).read_bytes()[4:8] == (2).to_bytes(4, "big")
    assert engine.get_blob(store, first) == b"v1\n"
    assert engine.get_blob(store, second) == b"v2\n"
    assert engine.get_blob(store, plain) == b"written before encryption\n"


@pytest.mark.integration
def test_tenant_keys_rotate_and_survive_a_master_key_rewrap(monkeypatch) -> None:
    tenant = "keytest_" + uuid.uuid4().hex[:8]
    first_master, second_master = Fernet.generate_key().decode(), Fernet.generate_key().decode()

    def use(masters: str) -> None:
        monkeypatch.setenv("CODE_ENCRYPTION_KEYS", masters)
        get_settings.cache_clear()
        keys._cache.clear()

    with get_engine().begin() as conn:
        conn.execute(delete(TenantKey).where(TenantKey.tenant_id.like("keytest_%")))
    try:
        use(first_master)
        keyring = keys.keyring(tenant)
        assert keyring is not None
        version, key = keyring.current()
        assert version == 1 and keyring.current() == (1, key)
        assert keys.rotate(tenant) == 2
        assert keyring.current()[0] == 2 and keyring.key(1) == key

        use(f"{second_master},{first_master}")
        assert keys.rewrap() >= 2
        use(second_master)
        keyring = keys.keyring(tenant)
        assert keyring is not None and keyring.key(1) == key and keyring.current()[0] == 2
    finally:
        with get_engine().begin() as conn:
            conn.execute(delete(TenantKey).where(TenantKey.tenant_id == tenant))
        monkeypatch.delenv("CODE_ENCRYPTION_KEYS")
        get_settings.cache_clear()
        keys._cache.clear()


@pytest.fixture
def encrypted_env(monkeypatch, tmp_path):
    monkeypatch.setenv("CODE_ENCRYPTION_KEYS", Fernet.generate_key().decode())
    keys._cache.clear()
    yield from _env(monkeypatch, tmp_path, "code_" + uuid.uuid4().hex[:12])
    with get_engine().begin() as conn:
        conn.execute(delete(TenantKey).where(TenantKey.tenant_id.like("code_%")))
    keys._cache.clear()


@pytest.mark.integration
def test_the_code_api_writes_only_ciphertext_when_encryption_is_on(encrypted_env, tmp_path) -> None:
    env = encrypted_env
    change = env.change("writer")
    env.write(change, "sales/orders.sql", "SELECT 金额 FROM 订单\n", "writer")
    env.ship(change, "writer")
    assert env.main_text("sales/orders.sql") == "SELECT 金额 FROM 订单\n"
    objects = [p for p in (tmp_path / "code").rglob("*") if p.is_file()]
    assert objects and all(p.read_bytes().startswith(MAGIC) for p in objects)


@pytest.mark.integration
def test_admins_see_the_key_status_and_rotate_it(default_env, monkeypatch) -> None:  # noqa: F811

    env = default_env
    monkeypatch.setenv("CODE_ENCRYPTION_KEYS", Fernet.generate_key().decode())
    get_settings.cache_clear()
    keys._cache.clear()

    def admin(method: str, path: str = "", *, as_admin: bool = True):
        return env.client.request(
            method, f"/api/v1/admin/code-key{path}", headers=env.auth("owner", admin=as_admin)
        )

    with get_engine().begin() as conn:
        conn.execute(delete(TenantKey).where(TenantKey.tenant_id == env.tenant))
    try:
        assert admin("GET", as_admin=False).status_code == 403
        assert admin("GET").json() == {"source": "fernet", "versions": []}
        assert admin("POST", "/rotate").json() == {"version": 1}
        assert admin("POST", "/rotate").json() == {"version": 2}
        assert [v["version"] for v in admin("GET").json()["versions"]] == [1, 2]
    finally:
        with get_engine().begin() as conn:
            conn.execute(delete(TenantKey).where(TenantKey.tenant_id == env.tenant))
        monkeypatch.delenv("CODE_ENCRYPTION_KEYS")
        get_settings.cache_clear()
        keys._cache.clear()


class FakeKms:
    def encrypt(self, KeyId: str, Plaintext: bytes, EncryptionContext: dict) -> dict:  # noqa: N803
        return {"CiphertextBlob": json.dumps([KeyId, EncryptionContext, Plaintext.hex()]).encode()}

    def decrypt(self, CiphertextBlob: bytes, EncryptionContext: dict) -> dict:  # noqa: N803
        key_id, context, plain = json.loads(CiphertextBlob)
        assert context == EncryptionContext
        return {"Plaintext": bytes.fromhex(plain), "KeyId": key_id}


@pytest.mark.integration
def test_master_key_can_move_from_fernet_to_a_cloud_kms(monkeypatch) -> None:
    tenant = "keytest_kms_" + uuid.uuid4().hex[:8]
    fernet = Fernet.generate_key().decode()
    monkeypatch.setattr(keys, "_kms_client", lambda _region, _endpoint: FakeKms())

    def use(masters: str, kms: str) -> None:
        monkeypatch.setenv("CODE_ENCRYPTION_KEYS", masters)
        monkeypatch.setenv("CODE_KMS_KEY_ID", kms)
        get_settings.cache_clear()
        keys._cache.clear()

    def wrapped() -> list[str]:
        with get_engine().connect() as conn:
            return list(
                conn.scalars(select(TenantKey.wrapped).where(TenantKey.tenant_id == tenant))
            )

    try:
        use(fernet, "")
        keyring = keys.keyring(tenant)
        assert keyring is not None
        _version, key = keyring.current()
        assert not wrapped()[0].startswith("kms:")

        use(fernet, "alias/shuzi-code")
        assert keys.rewrap() >= 1
        assert all(w.startswith("kms:") for w in wrapped())
        use("", "alias/shuzi-code")
        keyring = keys.keyring(tenant)
        assert keyring is not None and keyring.key(1) == key
        assert keys.rotate(tenant) == 2 and keyring.current()[0] == 2
        assert all(w.startswith("kms:") for w in wrapped())

        use(fernet, "")
        with pytest.raises(InvalidRequestError, match="CODE_KMS_KEY_ID"):
            keys.keyring(tenant).key(1)  # type: ignore[union-attr]
    finally:
        with get_engine().begin() as conn:
            conn.execute(delete(TenantKey).where(TenantKey.tenant_id == tenant))
        monkeypatch.delenv("CODE_ENCRYPTION_KEYS")
        monkeypatch.delenv("CODE_KMS_KEY_ID")
        get_settings.cache_clear()
        keys._cache.clear()
