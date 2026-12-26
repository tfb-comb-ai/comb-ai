from __future__ import annotations

import json
import uuid

import pytest
from sqlalchemy import func, select

from shuzi_assistant import attachment_store, store
from shuzi_assistant.models import OfficeBlobRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import ME, build_app, new_session, run_db

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
XLSX = b"PK\x03\x04" + bytes(range(256)) * 8


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def zip_of(size: int) -> bytes:
    return b"PK\x03\x04" + b"z" * (size - 4)


@pytest.fixture
def client(clean_database):
    with serve(make_app([])) as url, build_app(Script(("text", "好")), url) as c:
        yield c


def create(client, *, data=XLSX, token="tok-ok", name="销售.xlsx", **meta):
    body = {"format": "xlsx", "name": name, "title": "销售", "space_id": "sp1"} | meta
    return client.post(
        f"{API}/files",
        files={"file": (name, data, "application/octet-stream")},
        data={"meta": json.dumps(body, default=str)},
        headers=auth(token),
    )


def save(client, fid, data, *, base, edit="edit-0001", token="tok-ok", **meta):
    body = {"base_version": base, "edit_id": edit} | meta
    return client.put(
        f"{API}/files/{fid}",
        files={"file": ("销售.xlsx", data, "application/octet-stream")},
        data={"meta": json.dumps(body)},
        headers=auth(token),
    )


def file_of(client, fid, version, token="tok-ok"):
    return client.get(f"{API}/files/{fid}/versions/{version}/file", headers=auth(token))


def listed(client, space="sp1", token="tok-ok"):
    return client.get(f"{API}/files", params={"space_id": space}, headers=auth(token)).json()


def blobs(aid) -> int:
    async def count(s):
        return await s.scalar(
            select(func.count()).select_from(OfficeBlobRow).where(OfficeBlobRow.artifact_id == aid)
        )

    return run_db(count)


def test_unreachable_space_is_refused(client):

    r = create(client, space_id="sp-out")
    assert r.status_code == 404, r.text
    assert listed(client, "sp-out") == []
    made = client.post(f"{API}/sessions", json={"space_id": "sp-out"}, headers=auth())
    assert made.status_code == 404, made.text
    assert create(client).status_code == 200


def test_upload_needs_no_session(client):
    r = create(client)
    assert r.status_code == 200, r.text
    assert r.json()["kind"] == "office"
    files = listed(client)
    assert [f["id"] for f in files] == [r.json()["id"]]
    assert {k: files[0][k] for k in ("format", "name", "size", "space_id")} == {
        "format": "xlsx",
        "name": "销售.xlsx",
        "size": len(XLSX),
        "space_id": "sp1",
    }
    assert listed(client, space="sp2") == []

    assert r.json()["space_id"] == "sp1"
    assert (
        client.get(f"{API}/files/{r.json()['id']}", headers=auth()).json()["id"] == r.json()["id"]
    )


def test_create_open_save_and_roll_back_keep_every_version(client):
    lossy = [{"feature": "宏 (VBA)", "parts": ["xl/vbaProject.bin"]}]
    created = create(client, lossy=lossy, note="导入")
    assert created.status_code == 200, created.text
    art = created.json()
    assert art["kind"] == "office" and art["latest_version"] == 1
    v1 = json.loads(art["versions"][0]["content"])
    assert v1["format"] == "xlsx" and v1["size"] == len(XLSX) and v1["lossy"] == lossy
    assert art["versions"][0]["source"] == "import"
    assert art["versions"][0]["actor_id"] == ME.actor_id
    raw = file_of(client, art["id"], 1)
    assert raw.status_code == 200 and raw.content == XLSX
    assert raw.headers["content-type"].startswith("application/vnd.openxmlformats")

    edited = XLSX + b"edit-1"
    saved = save(client, art["id"], edited, base=1, saved_as="patch").json()
    assert saved["latest_version"] == 2 and saved["versions"][1]["source"] == "edit"
    assert saved["versions"][1]["actor_id"] == ME.actor_id

    again = save(client, art["id"], XLSX + b"edit-2", base=2).json()
    assert again["latest_version"] == 2
    assert file_of(client, art["id"], 2).content == XLSX + b"edit-2"
    assert blobs(uuid.UUID(art["id"])) == 2

    assert file_of(client, art["id"], 1).content == XLSX

    assert (
        save(client, art["id"], XLSX + b"edit-2", base=2, edit="edit-0002").json()["latest_version"]
        == 2
    )

    back = client.post(
        f"{API}/files/{art['id']}/rollback", json={"version": 1}, headers=auth()
    ).json()
    assert back["latest_version"] == 3 and back["versions"][2]["source"] == "rollback"
    assert file_of(client, art["id"], 3).content == XLSX
    assert blobs(uuid.UUID(art["id"])) == 2

    same = client.post(f"{API}/files/{art['id']}/rollback", json={"version": 1}, headers=auth())
    assert same.json()["latest_version"] == 3

    after = save(client, art["id"], XLSX + b"edit-3", base=3).json()
    assert after["latest_version"] == 4

    marked = client.put(
        f"{API}/files/{art['id']}/versions/2/mark", json={"marked": True}, headers=auth()
    ).json()
    assert [v["marked"] for v in marked["versions"]] == [False, True, False, False]
    assert marked["latest_version"] == 4


def test_stale_base_is_409_and_nothing_is_written(client):
    fid = create(client).json()["id"]
    assert save(client, fid, XLSX + b"a", base=1).status_code == 200
    stale = save(client, fid, XLSX + b"b", base=1, edit="edit-other")
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "EDIT_CONFLICT"
    assert file_of(client, fid, 2).content == XLSX + b"a"


def test_save_does_not_wait_for_a_generating_session(client):
    sid = new_session(space_id="sp1")
    fid = create(client, session_id=str(sid)).json()["id"]

    async def hold(s):
        assert await store.try_acquire_busy(s, sid)

    run_db(hold)
    assert save(client, fid, XLSX + b"a", base=1).status_code == 200


def test_not_a_zip_is_rejected_and_leaves_nothing(client):
    r = create(client, data=b"just text, renamed to .xlsx")
    assert r.status_code == 422, r.text
    assert listed(client) == []
    assert create(client, format="ppt").status_code == 422
    fid = create(client).json()["id"]
    assert save(client, fid, XLSX, base=1, edit="短").status_code == 422


def test_the_same_attachment_is_taken_only_once(client):
    sid = new_session(space_id="sp1")

    async def attach(s):
        row = await attachment_store.create(
            s,
            ME,
            sid,
            name="销售.xlsx",
            media_type="application/octet-stream",
            data=XLSX,
            text=None,
            thumbnail=None,
            kind="document",
            source="upload",
        )
        return row.id

    att = run_db(attach)
    first = create(client, session_id=str(sid), attachment_id=str(att)).json()
    second = create(client, session_id=str(sid), attachment_id=str(att)).json()
    assert first["id"] == second["id"]
    assert json.loads(first["versions"][0]["content"])["from_attachment"] == str(att)
    assert len(listed(client)) == 1

    other = new_session(space_id="sp1")
    assert create(client, session_id=str(other), attachment_id=str(att)).status_code == 404
    assert create(client, attachment_id=str(att)).status_code == 422


def test_created_in_a_session_takes_its_space_and_is_linked(client):
    sid = new_session(space_id="sp9")
    r = create(client, space_id="别的", session_id=str(sid))
    assert r.status_code == 200, r.text
    fid = r.json()["id"]
    arts = client.get(f"{API}/sessions/{sid}/artifacts", headers=auth()).json()
    assert [a["id"] for a in arts] == [fid]
    assert [f["space_id"] for f in listed(client, space="sp9")] == ["sp9"]

    theirs = new_session(space_id="sp9")
    assert create(client, session_id=str(theirs), token="tok-other").status_code == 404
    assert create(client, session_id=str(uuid.uuid4())).status_code == 404
    assert len(listed(client, space="sp9")) == 1


def test_owner_quota_is_per_space_and_names_the_file(clean_database):
    with (
        serve(make_app([])) as url,
        build_app(Script(("text", "好")), url, office_owner_bytes=3000) as c,
    ):
        assert create(c, data=zip_of(1200)).status_code == 200
        second = create(c, data=zip_of(1200) + b"2")
        assert second.status_code == 200
        third = create(c, data=zip_of(1200) + b"3", name="第三个.xlsx")
        assert third.status_code == 413, third.text
        assert third.json()["error"]["code"] == "FILES_FULL"
        assert "第三个.xlsx" in third.json()["error"]["message"]
        assert len(listed(c)) == 2

        over = save(c, second.json()["id"], zip_of(1200) + b"x", base=1)
        assert over.status_code == 413 and over.json()["error"]["code"] == "FILES_FULL"
        assert create(c, data=zip_of(1200), space_id="sp2").status_code == 200
        assert create(c, data=zip_of(1200), token="tok-other").status_code == 200

        sid = new_session(space_id="sp1")
        att = c.post(
            f"{API}/sessions/{sid}/attachments",
            files={"file": ("a.bin", b"12345", "application/octet-stream")},
            data={"kind": "binary", "source": "upload"},
            headers=auth(),
        )
        assert att.status_code == 200, att.text


@pytest.mark.parametrize("token", ["tok-other", "tok-viewer2", "tok-admin2", "tok-same-id"])
def test_other_user_or_tenant_cannot_touch_it(client, token):
    fid = create(client).json()["id"]
    assert file_of(client, fid, 1, token=token).status_code == 404
    assert save(client, fid, XLSX + b"x", base=1, token=token).status_code == 404
    assert client.get(f"{API}/files/{fid}", headers=auth(token)).status_code == 404
    assert (
        client.post(
            f"{API}/files/{fid}/rollback", json={"version": 1}, headers=auth(token)
        ).status_code
        == 404
    )
    assert (
        client.put(
            f"{API}/files/{fid}/versions/1/mark", json={"marked": True}, headers=auth(token)
        ).status_code
        == 404
    )
    assert listed(client, token=token) == []
    assert file_of(client, fid, 1).content == XLSX


def test_rename_and_pin_change_only_the_list(client):

    old = create(client, name="a.xlsx").json()["id"]
    new = create(client, name="b.xlsx").json()["id"]
    assert [f["id"] for f in listed(client)] == [new, old]
    before = client.get(f"{API}/files/{old}", headers=auth()).json()

    r = client.patch(
        f"{API}/files/{old}", json={"title": "  改过的名字 ", "pinned": True}, headers=auth()
    )
    assert r.status_code == 200, r.text
    assert r.json()["title"] == "改过的名字"
    assert r.json()["latest_version"] == before["latest_version"]
    assert r.json()["updated_at"] == before["updated_at"]
    files = listed(client)
    assert [f["id"] for f in files] == [old, new]
    assert [f["pinned"] for f in files] == [True, False]

    assert (
        client.patch(f"{API}/files/{old}", json={"pinned": False}, headers=auth()).status_code
        == 200
    )
    assert [f["id"] for f in listed(client)] == [new, old]
    assert listed(client)[1]["title"] == "改过的名字"
    assert (
        client.patch(f"{API}/files/{old}", json={"title": "   "}, headers=auth()).status_code == 422
    )
    assert client.patch(f"{API}/files/{old}", json={"title": ""}, headers=auth()).status_code == 422
    assert (
        client.patch(
            f"{API}/files/{uuid.uuid4()}", json={"pinned": True}, headers=auth()
        ).status_code
        == 404
    )


def test_session_scoped_writes_refuse_office(client):

    sid = new_session(space_id="sp1")
    fid = create(client, session_id=str(sid)).json()["id"]
    base = f"{API}/sessions/{sid}/artifacts/{fid}"
    assert client.get(base, headers=auth()).status_code == 200
    assert client.post(f"{base}/rollback", json={"version": 1}, headers=auth()).status_code == 404
    assert (
        client.put(f"{base}/versions/1/mark", json={"marked": True}, headers=auth()).status_code
        == 404
    )
    page = client.put(
        f"{base}/content",
        json={"content": "<p>x</p>", "base_version": 1, "edit_id": "edit-0001"},
        headers=auth(),
    )
    assert page.status_code == 422

    async def report(s):
        return (await store.create_artifact(s, sid, "report", "报告", "正文")).id

    rid = run_db(report)
    assert file_of(client, rid, 1).status_code == 404
    assert client.get(f"{API}/files/{rid}", headers=auth()).status_code == 404


def test_old_office_routes_are_gone(client):
    sid = new_session(space_id="sp1")
    fid = create(client, session_id=str(sid)).json()["id"]
    gone = client.post(
        f"{API}/sessions/{sid}/office",
        files={"file": ("a.xlsx", XLSX, "application/octet-stream")},
        data={"meta": json.dumps({"format": "xlsx", "name": "a.xlsx", "title": "a"})},
        headers=auth(),
    )
    assert gone.status_code in (404, 405)
    assert (
        client.get(f"{API}/sessions/{sid}/office/{fid}/versions/1/file", headers=auth()).status_code
        == 404
    )


def test_deleting_a_conversation_keeps_its_files(client):

    sid = new_session(space_id="sp1")
    fid = create(client, session_id=str(sid)).json()["id"]
    assert client.delete(f"{API}/sessions/{sid}", headers=auth()).status_code == 204
    assert file_of(client, fid, 1).content == XLSX
    assert [f["id"] for f in listed(client)] == [fid]


def test_delete_really_deletes_without_hold(client):
    sid = new_session(space_id="sp1")
    fid = create(client, session_id=str(sid)).json()["id"]
    assert client.delete(f"{API}/files/{fid}", headers=auth("tok-other")).status_code == 404
    assert client.delete(f"{API}/files/{fid}", headers=auth()).status_code == 204
    assert client.get(f"{API}/files/{fid}", headers=auth()).status_code == 404
    assert file_of(client, fid, 1).status_code == 404
    assert listed(client) == []
    assert client.get(f"{API}/sessions/{sid}/artifacts", headers=auth()).json() == []
    assert blobs(uuid.UUID(fid)) == 0
    assert client.delete(f"{API}/files/{fid}", headers=auth()).status_code == 404


def test_delete_under_hold_hides_and_review_still_sees_versions(client):
    sid = new_session(space_id="sp1")
    fid = create(client, session_id=str(sid)).json()["id"]
    admin = auth("tok-admin")
    hold = client.put(f"{API}/config/settings", json={"compliance_hold": True}, headers=admin)
    assert hold.status_code == 200, hold.text
    assert client.delete(f"{API}/files/{fid}", headers=auth()).status_code == 204

    assert listed(client) == []
    assert client.get(f"{API}/files/{fid}", headers=auth()).status_code == 404
    assert file_of(client, fid, 1).status_code == 404
    assert save(client, fid, XLSX + b"x", base=1).status_code == 404
    assert client.get(f"{API}/sessions/{sid}/artifacts", headers=auth()).json() == []
    assert client.delete(f"{API}/files/{fid}", headers=auth()).status_code == 404

    review = f"{API}/admin/sessions/{sid}/artifacts"
    assert [a["id"] for a in client.get(review, headers=admin).json()] == [fid]
    detail = client.get(f"{review}/{fid}", headers=admin)
    assert detail.status_code == 200 and len(detail.json()["versions"]) == 1
    assert blobs(uuid.UUID(fid)) == 1


MD = "# 周会纪要\n\n- 第一条：营收 ¥1,234\n- 第二条\n".encode()


def test_markdown_is_kept_as_my_file_and_saved_as_text(client):

    r = create(client, data=MD, name="纪要.md", format="md", title="纪要")
    assert r.status_code == 200, r.text
    fid = r.json()["id"]
    assert [(f["format"], f["name"]) for f in listed(client)] == [("md", "纪要.md")]
    got = file_of(client, fid, 1)
    assert got.content == MD
    assert got.headers["content-type"].startswith("text/markdown")
    more = MD + "- 第三条\n".encode()
    assert save(client, fid, more, base=1).status_code == 200
    assert file_of(client, fid, 2).content == more


def test_markdown_must_be_utf8_and_office_must_still_be_a_zip(client):
    bad = create(client, data=b"\xff\xfe\x00bad", name="坏.md", format="md", title="坏")
    assert bad.status_code == 422
    assert "UTF-8" in bad.text

    assert create(client, data=MD, name="假.xlsx").status_code == 422
    assert listed(client) == []
    md = create(client, data=MD, name="纪要.md", format="md", title="纪要").json()["id"]

    assert save(client, md, b"\xff\xfe", base=1).status_code == 422
    xlsx = create(client).json()["id"]
    assert save(client, xlsx, MD, base=1).status_code == 422
