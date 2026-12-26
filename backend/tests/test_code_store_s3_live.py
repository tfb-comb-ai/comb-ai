from __future__ import annotations

import contextlib
import os
import uuid
from urllib.parse import parse_qs, urlparse

import pytest

from modules.repository import engine
from modules.repository.store import MAGIC, open_store

URL = os.environ.get("SHUZI_TEST_S3_URL", "")
pytestmark = pytest.mark.skipif(
    not URL, reason="opt-in：设置 SHUZI_TEST_S3_URL 指向一个 S3 兼容存储"
)


class FixedKeyring:
    def current(self) -> tuple[int, bytes]:
        return 1, b"k" * 32

    def key(self, version: int) -> bytes:
        return b"k" * 32


def _client():  # type: ignore[no-untyped-def]
    import boto3

    parsed = urlparse(URL)
    query = {k: v[0] for k, v in parse_qs(parsed.query).items()}
    endpoint = query.get("endpoint_override")
    scheme = query.get("scheme", "https")
    client = boto3.client(
        "s3",
        endpoint_url=f"{scheme}://{endpoint}" if endpoint else None,
        region_name=query.get("region", "us-east-1"),
    )
    with contextlib.suppress(Exception):
        client.create_bucket(Bucket=parsed.netloc)
    return client, parsed.netloc, parsed.path.strip("/")


def test_objects_round_trip_on_s3_without_directory_markers() -> None:
    client, bucket, prefix = _client()
    repo = "r" + uuid.uuid4().hex[:8]
    store = open_store(URL, "t1", repo)
    blob = engine.put_blob(store, "SELECT 金额 FROM 订单\n".encode())
    head = engine.create_commit(
        store,
        tree=engine.write_tree(store, {"sales/orders.sql": blob}),
        parents=[],
        author="a <a>",
        message="m",
    )
    again = open_store(URL, "t1", repo)
    assert engine.get_blob(again, engine.files_at(again, head)["sales/orders.sql"]) == (
        "SELECT 金额 FROM 订单\n".encode()
    )
    assert len(set(again)) == 4
    keys = [
        item["Key"]
        for item in client.list_objects_v2(
            Bucket=bucket, Prefix=f"{prefix}/tenants/t1/repos/{repo}/"
        ).get("Contents", [])
    ]

    assert len(keys) == 4 and not [k for k in keys if k.endswith("/")]


def test_encrypted_objects_on_s3_are_ciphertext() -> None:
    client, bucket, prefix = _client()
    repo = "r" + uuid.uuid4().hex[:8]
    store = open_store(URL, "t1", repo, FixedKeyring())
    sha = engine.put_blob(store, b"secret sql\n")
    raw = client.get_object(
        Bucket=bucket, Key=f"{prefix}/tenants/t1/repos/{repo}/objects/{sha[:2]}/{sha[2:]}"
    )["Body"].read()
    assert raw.startswith(MAGIC) and b"secret" not in raw
    assert engine.get_blob(open_store(URL, "t1", repo, FixedKeyring()), sha) == b"secret sql\n"
