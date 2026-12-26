from __future__ import annotations

import pytest

from shuzi_assistant import file_store, office_store, store
from shuzi_assistant.auth import Principal
from tests.test_chat import ME, new_session, run_db

pytestmark = pytest.mark.integration
OTHER_USER = Principal("default", "u2", "viewer", "李四", "tok-other")
OTHER_TENANT = Principal("t2", "u1", "viewer", "同号的人", "tok-same-id")


def make(space: str | None, title: str = "销售", p: Principal = ME):
    async def create(s):
        return (await file_store.create_file(s, p, space, title, "{}", source="import")).id

    return run_db(create)


def test_file_is_reachable_only_by_owner_and_by_linking_session(clean_database):
    fid, sid = make("sp1"), new_session(space_id="sp1")

    async def check(s):
        assert (await file_store.get_file(s, ME, fid)).id == fid
        assert await file_store.get_file(s, OTHER_USER, fid) is None
        assert await file_store.get_file(s, OTHER_TENANT, fid) is None
        assert await store.get_artifact(s, sid, fid) is None, "没引用的会话读不到"
        assert not await file_store.linked(s, sid, fid)
        await file_store.link(s, sid, fid)
        await file_store.link(s, sid, fid)
        assert await file_store.linked(s, sid, fid)
        assert (await store.get_artifact(s, sid, fid)).id == fid
        assert fid in {r.id for r in await store.list_artifacts(s, sid)}

    run_db(check)


def test_first_version_records_who_saved_it(clean_database):
    fid = make("sp1")

    async def check(s):
        versions = await store.artifact_versions(s, fid)
        assert [(v.version, v.actor_id, v.source) for v in versions] == [(1, "u1", "import")]

    run_db(check)


def test_listing_by_space_includes_spaceless_files(clean_database):
    a, b, c = make("sp1", "A"), make(None, "B"), make("sp2", "C")
    make("sp1", "别人的", OTHER_USER)

    async def check(s):
        assert {r.id for r in await file_store.list_files(s, ME, "sp1")} == {a, b}
        assert {r.id for r in await file_store.list_files(s, ME, "sp2")} == {b, c}
        assert {r.id for r in await file_store.list_files(s, ME, None)} == {b}

    run_db(check)


def test_space_mismatch_only_when_both_set_and_different():
    assert file_store.space_mismatch("sp1", "sp2") is True
    assert file_store.space_mismatch("sp1", "sp1") is False
    assert file_store.space_mismatch(None, "sp2") is False
    assert file_store.space_mismatch("sp1", None) is False


def test_hidden_file_is_gone_for_owner_but_listed_for_review(clean_database):
    fid, sid = make("sp1"), new_session(space_id="sp1")

    async def check(s):
        await file_store.link(s, sid, fid)
        assert await file_store.delete_file(s, ME, fid, hold=True) is True
        assert await file_store.get_file(s, ME, fid) is None
        assert await file_store.list_files(s, ME, "sp1") == []
        assert await store.get_artifact(s, sid, fid) is None
        assert fid not in {r.id for r in await store.list_artifacts(s, sid)}
        assert fid in {r.id for r in await store.list_artifacts(s, sid, hidden=True)}
        assert await file_store.delete_file(s, ME, fid, hold=True) is False, "已经删过"

    run_db(check)


def test_delete_without_hold_removes_file_bytes_and_links(clean_database):
    fid, sid = make("sp1"), new_session(space_id="sp1")

    async def check(s):
        await file_store.link(s, sid, fid)
        sha = await office_store.put_blob(s, ME.tenant_id, fid, b"PK\x03\x04abc")
        assert await file_store.delete_file(s, OTHER_USER, fid, hold=False) is False, "别人删不了"
        assert await file_store.delete_file(s, ME, fid, hold=False) is True
        await s.flush()
        assert await office_store.read_blob(s, ME.tenant_id, fid, sha) is None
        assert not await file_store.linked(s, sid, fid)
        assert fid not in {r.id for r in await store.list_artifacts(s, sid, hidden=True)}

    run_db(check)


def test_blob_is_scoped_by_tenant(clean_database):
    fid = make("sp1")

    async def check(s):
        sha = await office_store.put_blob(s, ME.tenant_id, fid, b"PK\x03\x04abc")
        assert await office_store.put_blob(s, ME.tenant_id, fid, b"PK\x03\x04abc") == sha
        assert await office_store.read_blob(s, ME.tenant_id, fid, sha) == b"PK\x03\x04abc"
        assert await office_store.read_blob(s, OTHER_TENANT.tenant_id, fid, sha) is None

    run_db(check)


def test_owner_bytes_sums_blobs_per_space(clean_database):
    a, b, c = make("sp1", "A"), make("sp1", "B"), make("sp2", "C")
    other = make("sp1", "别人的", OTHER_USER)

    async def check(s):
        await office_store.put_blob(s, ME.tenant_id, a, b"PK\x03\x04" + b"a" * 996)
        await office_store.put_blob(s, ME.tenant_id, b, b"PK\x03\x04" + b"b" * 996)
        await office_store.put_blob(s, ME.tenant_id, c, b"PK\x03\x04" + b"c" * 96)
        await office_store.put_blob(s, ME.tenant_id, other, b"PK\x03\x04" + b"d" * 496)
        assert await file_store.owner_bytes(s, ME, "sp1") == 2000
        assert await file_store.owner_bytes(s, ME, "sp2") == 100
        assert await file_store.owner_bytes(s, OTHER_USER, "sp1") == 500

    run_db(check)


def test_copy_of_attachment_finds_only_my_file(clean_database):
    import uuid

    att = uuid.uuid4()

    async def check(s):
        row = await file_store.create_file(
            s, ME, "sp1", "销售", f'{{"from_attachment": "{att}"}}', source="import"
        )
        assert (await file_store.copy_of_attachment(s, ME, att)).id == row.id
        assert await file_store.copy_of_attachment(s, OTHER_USER, att) is None
        assert await file_store.copy_of_attachment(s, ME, uuid.uuid4()) is None

    run_db(check)


def test_hidden_files_do_not_count_toward_the_quota(clean_database):

    kept, hidden = make("sp1", "留着的"), make("sp1", "删掉的")

    async def check(s):
        await office_store.put_blob(s, ME.tenant_id, kept, b"PK\x03\x04" + b"a" * 96)
        await office_store.put_blob(s, ME.tenant_id, hidden, b"PK\x03\x04" + b"b" * 896)
        assert await file_store.owner_bytes(s, ME, "sp1") == 1000
        await file_store.delete_file(s, ME, hidden, hold=True)
        assert await file_store.owner_bytes(s, ME, "sp1") == 100

    run_db(check)


def test_forked_conversation_keeps_the_file_references(clean_database):

    a, gone = make("sp1", "A"), make("sp1", "删掉的")
    old, new = new_session(space_id="sp1"), new_session(space_id="sp1")

    async def check(s):
        await file_store.link(s, old, a)
        await file_store.link(s, old, gone)
        await file_store.delete_file(s, ME, gone, hold=True)
        await file_store.copy_links(s, old, new)
        await file_store.copy_links(s, old, new)
        assert {r.id for r in await store.list_artifacts(s, new)} == {a}
        assert not await file_store.linked(s, new, gone)

    run_db(check)
