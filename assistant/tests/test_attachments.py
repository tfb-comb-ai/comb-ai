from __future__ import annotations

import uuid
from urllib.parse import quote

import pytest

from shuzi_assistant import attachment_store
from shuzi_assistant.auth import Principal
from shuzi_assistant.models import AttachmentRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import ME, build_app, new_session, run_db

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
MAX_BYTES = 50 * 1024 * 1024
PNG = b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 4
THUMB = "data:image/png;base64,AAAA"
SECRET = "SECRET-ATTACHMENT-TEXT"


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def client(clean_database):
    with serve(make_app([])) as url, build_app(Script(("text", "好")), url) as c:
        yield c


def upload(client, sid, *, token="tok-ok", name="图.png", data=PNG, media="image/png", **fields):
    form = {"kind": "image", "source": "upload", "text": SECRET, "thumbnail": THUMB} | fields
    return client.post(
        f"{API}/sessions/{sid}/attachments",
        files={"file": (name, data, media)},
        data=form,
        headers=auth(token),
    )


def test_round_trip_keeps_bytes_text_and_never_leaks_them_into_metadata(client):
    sid = new_session()
    created = upload(client, sid, name="营收 报表.png")
    assert created.status_code == 200, created.text
    meta = created.json()
    assert meta == {
        "id": meta["id"],
        "name": "营收 报表.png",
        "media_type": "image/png",
        "size": len(PNG),
        "kind": "image",
        "source": "upload",
        "thumbnail": THUMB,
        "has_text": True,
    }
    base = f"{API}/sessions/{sid}/attachments"
    assert client.get(f"{base}/{meta['id']}", headers=auth()).json() == meta
    listed = client.get(base, headers=auth())
    assert listed.json() == [meta] and SECRET not in listed.text
    raw = client.get(f"{base}/{meta['id']}/raw", headers=auth())
    assert raw.content == PNG and raw.headers["content-type"] == "image/png"
    assert f"filename*=UTF-8''{quote('营收 报表.png')}" in raw.headers["content-disposition"]
    assert client.get(f"{base}/{meta['id']}/text", headers=auth()).json() == {"text": SECRET}

    async def stored(s):
        row = await s.get(AttachmentRow, uuid.UUID(meta["id"]))
        return row.sha256, row.tenant_id, row.owner_id, row.session_id

    import hashlib

    assert run_db(stored) == (hashlib.sha256(PNG).hexdigest(), "default", "u1", sid)


def test_attachment_without_text_or_thumbnail(client):
    sid = new_session()
    got = client.post(
        f"{API}/sessions/{sid}/attachments",
        files={"file": ("a.bin", b"\x00\x01", "application/octet-stream")},
        data={"kind": "binary", "source": "generated"},
        headers=auth(),
    )
    assert got.status_code == 200, got.text
    meta = got.json()
    assert meta["has_text"] is False and meta["thumbnail"] is None and meta["source"] == "generated"
    assert (
        client.get(
            f"{API}/sessions/{sid}/attachments/{meta['id']}/text", headers=auth()
        ).status_code
        == 404
    )


def test_over_50mb_is_413_and_nothing_is_stored(client):
    sid = new_session()
    ok = upload(client, sid, data=b"x" * MAX_BYTES, text="", thumbnail="")
    assert ok.status_code == 200, ok.text[:200]
    big = upload(client, sid, data=b"x" * (MAX_BYTES + 1))
    assert big.status_code == 413, big.text[:200]
    assert len(client.get(f"{API}/sessions/{sid}/attachments", headers=auth()).json()) == 1


@pytest.mark.parametrize(
    "fields",
    [
        {"kind": "video"},
        {"source": "robot"},
        {"text": "字" * 2_000_001},
        {"thumbnail": "d" * 200_001},
    ],
)
def test_invalid_fields_are_422(client, fields):
    sid = new_session()
    assert upload(client, sid, **fields).status_code == 422
    assert client.get(f"{API}/sessions/{sid}/attachments", headers=auth()).json() == []


def test_missing_file_is_422(client):
    sid = new_session()
    got = client.post(
        f"{API}/sessions/{sid}/attachments",
        data={"kind": "image", "source": "upload"},
        headers=auth(),
    )
    assert got.status_code == 422


def test_big_text_within_cap_is_kept(client):
    sid = new_session()
    text = "字" * 2_000_000
    meta = upload(client, sid, text=text).json()
    got = client.get(f"{API}/sessions/{sid}/attachments/{meta['id']}/text", headers=auth())
    assert got.json() == {"text": text}


@pytest.mark.parametrize("token", ["tok-other", "tok-viewer2", "tok-admin2", "tok-same-id"])
def test_other_user_or_tenant_cannot_touch_it(client, token):

    sid = new_session()
    meta = upload(client, sid).json()
    base = f"{API}/sessions/{sid}/attachments"
    for method, path in (
        ("GET", ""),
        ("GET", f"/{meta['id']}"),
        ("GET", f"/{meta['id']}/raw"),
        ("GET", f"/{meta['id']}/text"),
    ):
        got = client.request(method, f"{base}{path}", headers=auth(token))
        assert got.status_code == 404, (token, path, got.text)
        assert SECRET not in got.text and "营收" not in got.text
    assert upload(client, sid, token=token).status_code == 404
    assert len(client.get(base, headers=auth()).json()) == 1


def test_attachment_is_only_reachable_through_its_own_session(client):
    first, second = new_session(), new_session()
    meta = upload(client, first).json()
    base = f"{API}/sessions/{second}/attachments"
    assert client.get(base, headers=auth()).json() == []
    for path in ("", "/raw", "/text"):
        assert client.get(f"{base}/{meta['id']}{path}", headers=auth()).status_code == 404

    assert upload(client, uuid.uuid4()).status_code == 404
    got = client.get(f"{API}/sessions/{first}/attachments/{uuid.uuid4()}", headers=auth())
    assert got.status_code == 404


def test_store_filters_on_tenant_owner_and_session_every_time(client):

    sid = new_session()
    meta = upload(client, sid).json()
    aid = uuid.UUID(meta["id"])
    cases = {
        "same_id_other_tenant": Principal("other", "u1", "viewer", "x", "t"),
        "other_user": Principal("default", "u2", "viewer", "x", "t"),
        "admin_same_tenant": Principal("default", "admin1", "admin", "x", "t"),
    }

    async def probe(s):
        got = {"owner": await attachment_store.get(s, ME, sid, aid)}
        for name, who in cases.items():
            got[name] = await attachment_store.get(s, who, sid, aid)
        got["wrong_session"] = await attachment_store.get(s, ME, uuid.uuid4(), aid)
        got["list_other"] = await attachment_store.list_for_session(s, cases["other_user"], sid)
        got["read_other"] = await attachment_store.read_bytes(s, cases["other_user"], sid, aid)
        return got

    got = run_db(probe)
    assert got.pop("owner") is not None
    assert got.pop("list_other") == []
    assert all(v is None for v in got.values()), got


def test_deleting_the_session_takes_attachments_with_it(client):
    sid = new_session()
    meta = upload(client, sid).json()
    assert client.delete(f"{API}/sessions/{sid}", headers=auth()).status_code == 204

    async def count(s):
        return len((await s.execute(AttachmentRow.__table__.select())).all())

    assert run_db(count) == 0
    assert (
        client.get(f"{API}/sessions/{sid}/attachments/{meta['id']}", headers=auth()).status_code
        == 404
    )


@pytest.mark.parametrize(
    ("sent", "stored"),
    [
        ("text/plain; charset=utf-8", "text/plain"),
        ("Image/PNG", "image/png"),
        ("not a media type", "application/octet-stream"),
    ],
)
def test_media_type_is_normalised(client, sent, stored):
    sid = new_session()
    meta = upload(client, sid, name="a.txt", data=b"hi", media=sent, kind="document").json()
    assert meta["media_type"] == stored
    raw = client.get(f"{API}/sessions/{sid}/attachments/{meta['id']}/raw", headers=auth())
    assert raw.content == b"hi" and raw.headers["content-type"].startswith(stored)
    assert raw.headers["x-content-type-options"] == "nosniff"


def test_a_session_has_a_total_size_cap(clean_database):

    with (
        serve(make_app([])) as url,
        build_app(Script(("text", "好")), url, attachment_session_bytes=len(PNG) * 2) as c,
    ):
        sid, other = new_session(), new_session()
        assert upload(c, sid).status_code == 200
        assert upload(c, sid).status_code == 200
        over = upload(c, sid)
        assert (
            over.status_code == 413 and over.json()["error"]["code"] == "SESSION_ATTACHMENTS_FULL"
        )
        assert len(c.get(f"{API}/sessions/{sid}/attachments", headers=auth()).json()) == 2
        assert upload(c, other).status_code == 200


@pytest.mark.parametrize(
    "thumbnail", ["javascript:alert(1)", "https://evil.example/x.png", "data:text/html,<script>"]
)
def test_a_thumbnail_that_is_not_an_image_data_uri_is_dropped(client, thumbnail):

    sid = new_session()
    created = upload(client, sid, thumbnail=thumbnail)
    assert created.status_code == 200 and created.json()["thumbnail"] is None
    assert upload(client, sid, thumbnail=THUMB).json()["thumbnail"] == THUMB
