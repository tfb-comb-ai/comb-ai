from __future__ import annotations

import asyncio
import json
import threading
import time
import uuid

import httpx
import pytest

from shuzi_assistant import office_presence, office_store
from shuzi_assistant.auth import Principal
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app, rpc_body, rpc_headers
from tests.test_chat import ME, build_app, events, payload, post, stored
from tests.test_files import XLSX, auth, create, save

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
FAST = {"file_events_max_seconds": 2.5}


@pytest.fixture
def client(clean_database):
    with serve(make_app([])) as url, build_app(Script(("text", "好")), url, **FAST) as c:
        yield c


@pytest.fixture
def live(clean_database):

    with (
        serve(make_app([])) as url,
        serve(build_app(Script(("text", "好")), url, **FAST).app) as base,
        httpx.Client(base_url=base, timeout=10) as c,
    ):
        yield c


def listen(client, fid, tab, out: list, token="tok-ok"):

    def run():
        with client.stream(
            "GET", f"{API}/files/{fid}/events", params={"client": tab}, headers=auth(token)
        ) as r:
            out.append(("status", r.status_code, r.headers.get("cache-control")))
            for line in r.iter_lines():
                if line.startswith("data: "):
                    out.append(json.loads(line[6:]))

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    return thread


def wait_for(events, predicate, seconds=2.0):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if any(isinstance(e, dict) and predicate(e) for e in events):
            return
        time.sleep(0.05)
    raise AssertionError(f"没等到：{events}")


def test_new_version_and_position_are_pushed_within_a_second(live):
    client = live
    fid = create(client).json()["id"]
    a, b = [], []
    ta = listen(client, fid, "tab-aaaaaaaa", a)
    wait_for(a, lambda e: e["type"] == "hello")
    assert a[0] == ("status", 200, "no-cache, no-transform")
    hello = next(e for e in a if isinstance(e, dict))
    assert hello["version"] == 1 and hello["people"] == []
    tb = listen(client, fid, "tab-bbbbbbbb", b)

    wait_for(a, lambda e: e["type"] == "presence" and len(e["people"]) == 1)
    person = [e for e in a if isinstance(e, dict) and e["type"] == "presence"][-1]["people"][0]
    assert person["client_id"] == "tab-bbbbbbbb" and person["mine"] is True
    assert person["name"] == "张三" and person["kind"] == "user"

    r = client.put(
        f"{API}/files/{fid}/presence",
        json={"client_id": "tab-bbbbbbbb", "position": {"sheet": "Sheet1", "range": "A1:C9"}},
        headers=auth(),
    )
    assert r.status_code == 204, r.text
    wait_for(
        a,
        lambda e: (
            e["type"] == "presence"
            and e["people"]
            and e["people"][0].get("position") == {"sheet": "Sheet1", "range": "A1:C9"}
        ),
    )

    started = time.monotonic()
    assert save(client, fid, XLSX + b"b", base=1).status_code == 200
    wait_for(a, lambda e: e["type"] == "version" and e["version"] == 2, seconds=1.0)
    assert time.monotonic() - started < 1.5
    pushed = next(e for e in a if isinstance(e, dict) and e.get("version") == 2)
    assert pushed["actor_id"] == ME.actor_id and pushed["actor_name"] == "张三"
    assert pushed["source"] == "edit"

    count = sum(1 for e in a if isinstance(e, dict) and e["type"] == "version")
    assert save(client, fid, XLSX + b"bb", base=2).status_code == 200
    wait_for(
        a,
        lambda e: sum(1 for x in a if isinstance(x, dict) and x["type"] == "version") > count,
    )
    ta.join(5)
    tb.join(5)


def test_presence_needs_read_access_and_bad_positions_are_rejected(client):
    fid = create(client).json()["id"]
    for token in ("tok-other",):
        assert (
            client.get(
                f"{API}/files/{fid}/events", params={"client": "tab-xxxxxxxx"}, headers=auth(token)
            ).status_code
            == 404
        )
        assert (
            client.put(
                f"{API}/files/{fid}/presence",
                json={"client_id": "tab-xxxxxxxx"},
                headers=auth(token),
            ).status_code
            == 404
        )
    bad = client.put(
        f"{API}/files/{fid}/presence",
        json={"client_id": "tab-xxxxxxxx", "position": {"range": "A1'; DROP"}},
        headers=auth(),
    )
    assert bad.status_code == 422
    assert (
        client.get(f"{API}/files/{fid}/events", params={"client": "短"}, headers=auth()).status_code
        == 422
    )


class Wire:
    def __init__(self):
        self.sent = []

    async def publish(self, message):
        self.sent.append(message)


def test_hub_does_not_take_over_a_foreign_tab_and_expires_a_silent_process():
    other = Principal("default", "u9", "viewer", "李四", "tok-x")
    fid = uuid.uuid4()

    async def go():
        hub = office_presence.Hub(None)
        hub.bus = wire = Wire()
        assert hub.join(other, fid, "tab-shared01")
        assert not hub.join(ME, fid, "tab-shared01")
        assert not hub.move(ME, fid, "tab-shared01", {"page": 3})

        hub.receive(
            {
                "t": "p",
                "n": "nodeB",
                "f": str(fid),
                "c": "tab-remote01",
                "tn": "default",
                "a": "u8",
                "nm": "王五",
                "k": "user",
                "pos": None,
            }
        )

        hub.receive(
            {
                "t": "p",
                "n": "nodeB",
                "f": str(fid),
                "c": "tab-remote02",
                "tn": "other",
                "a": "u1",
                "nm": "他租户",
                "k": "user",
                "pos": None,
            }
        )
        listed = [(p.client_id, p.actor_id) for p in hub.people(ME, fid, "tab-mine0001")]
        assert listed == [("tab-remote01", "u8"), ("tab-shared01", "u9")]
        hub.nodes["nodeB"] -= office_presence.NODE_TTL + 1
        hub._drop_node("nodeB")
        assert [p.client_id for p in hub.people(ME, fid, "tab-mine0001")] == ["tab-shared01"]
        await asyncio.sleep(0)
        assert [m["t"] for m in wire.sent] == ["p"]

        for page in (1, 2, 3):
            assert hub.move(other, fid, "tab-shared01", {"page": page})
        await asyncio.sleep(0)
        assert len(wire.sent) == 1
        await asyncio.sleep(office_presence.THROTTLE + 0.1)
        assert [m.get("pos") for m in wire.sent] == [None, {"page": 3}]

    asyncio.run(go())


def test_versions_record_who_saved_and_who_else_was_there(client):
    fid = uuid.UUID(create(client).json()["id"])
    other = Principal("default", "u9", "viewer", "李四", "tok-x")
    hub = client.app.state.office_hub

    client.portal.call(hub.join, other, fid, "tab-lisi0001")
    client.portal.call(hub.join, ME, fid, "tab-mine0001")
    first = save(client, fid, XLSX + b"1", base=1).json()
    v2 = first["versions"][1]
    assert v2["actor_name"] == "张三"
    assert v2["present"] == [{"id": "u9", "name": "李四", "kind": "user"}]

    client.portal.call(hub.join, ME, fid, "ai-test0001", "assistant")
    again = save(client, fid, XLSX + b"2", base=2).json()
    assert again["latest_version"] == 2
    assert again["versions"][1]["present"] == [
        {"id": "u9", "name": "李四", "kind": "user"},
        {"id": "u1", "name": "AI 助手", "kind": "assistant"},
    ]

    rolled = client.post(f"{API}/files/{fid}/rollback", json={"version": 1}, headers=auth()).json()
    assert rolled["versions"][-1]["actor_name"] == "张三"


@pytest.fixture
def pair(clean_database):

    with (
        serve(make_app([])) as url,
        serve(build_app(Script(("text", "好")), url, **FAST).app) as base_a,
        serve(build_app(Script(("text", "好")), url, **FAST).app) as base_b,
        httpx.Client(base_url=base_a, timeout=10) as a,
        httpx.Client(base_url=base_b, timeout=10) as b,
    ):
        yield a, b


def test_two_processes_see_each_others_presence_and_versions(pair):
    a, b = pair
    fid = create(a).json()["id"]
    got_a, got_b = [], []
    ta = listen(a, fid, "tab-aaaaaaaa", got_a)
    wait_for(got_a, lambda e: e["type"] == "hello")
    tb = listen(b, fid, "tab-bbbbbbbb", got_b)

    wait_for(got_a, lambda e: e["type"] == "presence" and len(e["people"]) == 1)
    hello_b = next(
        e
        for e in got_b
        if isinstance(e, dict) and e["type"] in ("hello", "presence") and e["people"]
    )
    assert hello_b["people"][0]["client_id"] == "tab-aaaaaaaa"

    r = a.put(
        f"{API}/files/{fid}/presence",
        json={"client_id": "tab-bbbbbbbb", "position": {"page": 7}},
        headers=auth(),
    )
    assert r.status_code == 204, r.text
    wait_for(
        got_a,
        lambda e: (
            e["type"] == "presence"
            and e["people"]
            and e["people"][0].get("position") == {"page": 7}
        ),
    )

    started = time.monotonic()
    assert save(b, fid, XLSX + b"b", base=1).status_code == 200
    wait_for(got_a, lambda e: e["type"] == "version" and e["version"] == 2, seconds=1.0)
    assert time.monotonic() - started < 1.0
    ta.join(5)
    tb.join(5)


def test_save_on_a_version_rewritten_elsewhere_is_a_conflict(client):
    fid = create(client).json()["id"]
    v2 = save(client, fid, XLSX + b"a", base=1, edit="edit-aaaa").json()
    sha_a = json.loads(v2["versions"][1]["content"])["sha256"]

    save(client, fid, XLSX + b"aa", base=2, edit="edit-aaaa")
    late = save(client, fid, XLSX + b"b", base=2, edit="edit-bbbb", base_sha256=sha_a)
    assert late.status_code == 409 and late.json()["error"]["code"] == "EDIT_CONFLICT"

    now = json.loads(
        client.get(f"{API}/files/{fid}", headers=auth()).json()["versions"][1]["content"]
    )
    ok = save(client, fid, XLSX + b"b", base=2, edit="edit-bbbb", base_sha256=now["sha256"])
    assert ok.status_code == 200 and ok.json()["latest_version"] == 3
    assert office_store.digest(XLSX + b"aa") == now["sha256"]


def test_mcp_session_is_marked_links_are_absolute_and_receipts_get_no_reply(clean_database):
    from tests.test_office_ai import upload_free
    from tests.test_office_craft import CHANGES

    with (
        serve(make_app([])) as url,
        build_app(Script(), url, console_base_url="https://bi.example.com/") as client,
    ):

        class Missing:
            mode = None

        client.app.state.craft_executor = Missing()
        aid = upload_free(client, "sp1")
        body = rpc_body(
            "tools/call",
            {
                "name": "office_propose",
                "arguments": {
                    "artifact_id": aid,
                    "base_version": 1,
                    "summary": "加合计",
                    "changes": CHANGES,
                },
            },
        )
        headers = {**auth(), **rpc_headers("tools/call", "office_propose")}
        out = client.post(f"{API}/office/mcp", json=body, headers=headers).json()["result"][
            "structuredContent"
        ]
        sid = uuid.UUID(out["session_id"])
        assert out["approve_url"] == f"https://bi.example.com/?session={sid}"
        listed = client.get(f"{API}/sessions", headers=auth()).json()
        assert [s["origin"] for s in listed if s["id"] == str(sid)] == ["office_mcp"]

        receipt = '[[edit-receipt]]{"call":"x","items":[]}'
        r = post(client, payload(sid, receipt))
        assert r.status_code == 200, r.text
        messages, _, _ = stored(sid)
        assert messages[-1].role == "user" and messages[-1].parts[0]["text"] == receipt
        assert not [e for e in events(r) if e.get("type") in ("error", "text-delta")]
