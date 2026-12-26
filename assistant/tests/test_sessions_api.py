from __future__ import annotations

import json
import uuid

import pytest
from sqlalchemy import func, select

from shuzi_assistant.models import MessageRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import (
    AMOUNT,
    QUERY,
    RESULT,
    build_app,
    payload,
    post,
    run_db,
)

pytestmark = pytest.mark.integration
BASE = "/api/v1/assistant/sessions"


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([], call_result={"content": [], "structuredContent": RESULT})) as url:
        yield url


def create(client, token: str = "tok-ok") -> str:
    response = client.post(BASE, json={}, headers=auth(token))
    assert response.status_code == 201
    return response.json()["id"]


def test_create_list_get_roundtrip(mcp):
    with build_app(Script(QUERY, ("text", "华东最高")), mcp) as client:
        sid = create(client)
        assert [s["id"] for s in client.get(BASE, headers=auth()).json()] == [sid]
        post(client, payload(uuid.UUID(sid)))
        detail = client.get(f"{BASE}/{sid}", headers=auth()).json()
    assert detail["session"]["id"] == sid and detail["session"]["title"] == "各区域营收"
    assert [m["role"] for m in detail["messages"]][0] == "user"
    tool = next(p for m in detail["messages"] for p in m["parts"] if p["type"] == "tool-cube_query")
    assert tool["output"]["rowCount"] == 2 and tool["input"] == {"model_id": "valuation"}


def test_get_session_never_contains_query_result_rows(mcp):
    with build_app(Script(QUERY, ("text", "好")), mcp) as client:
        sid = create(client)
        post(client, payload(uuid.UUID(sid)))
        text = client.get(f"{BASE}/{sid}", headers=auth()).text
    assert AMOUNT not in text


def test_patch_rename_marks_user_title_and_archive_hides_from_default_list(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        sid = create(client)
        renamed = client.patch(f"{BASE}/{sid}", json={"title": "季度复盘"}, headers=auth()).json()
        assert (renamed["title"], renamed["title_source"]) == ("季度复盘", "user")
        client.patch(f"{BASE}/{sid}", json={"archived": True}, headers=auth())
        assert client.get(BASE, headers=auth()).json() == []
        archived = client.get(BASE, params={"archived": "true"}, headers=auth()).json()
        assert [s["id"] for s in archived] == [sid] and archived[0]["archived"] is True
        client.patch(f"{BASE}/{sid}", json={"archived": False}, headers=auth())
        assert [s["id"] for s in client.get(BASE, headers=auth()).json()] == [sid]
        assert client.patch(f"{BASE}/{sid}", json={}, headers=auth()).status_code == 422


def test_delete_removes_messages(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = create(client)
        post(client, payload(uuid.UUID(sid)))
        assert client.delete(f"{BASE}/{sid}", headers=auth()).status_code == 204
        assert client.get(f"{BASE}/{sid}", headers=auth()).status_code == 404

    async def count(s):
        return await s.scalar(
            select(func.count())
            .select_from(MessageRow)
            .where(MessageRow.session_id == uuid.UUID(sid))
        )

    assert run_db(count) == 0


def test_search_matches_title_and_message_text(mcp):
    with build_app(Script(("text", "回款不错")), mcp) as client:
        titled, spoken = create(client), create(client)
        client.patch(f"{BASE}/{titled}", json={"title": "上月营收对比"}, headers=auth())
        post(client, payload(uuid.UUID(spoken), "华东区回款情况"))
        ids = lambda q: [s["id"] for s in client.get(BASE, params={"q": q}, headers=auth()).json()]  # noqa: E731
        assert ids("营收") == [titled] and ids("回款") == [spoken] and ids("不存在") == []


def test_other_users_and_unauthenticated_get_404_or_401(mcp):
    with build_app(Script(("text", "x")), mcp) as client:
        sid = create(client)
        theirs = auth("tok-other")
        assert client.get(f"{BASE}/{sid}", headers=theirs).status_code == 404
        assert (
            client.patch(f"{BASE}/{sid}", json={"title": "改"}, headers=theirs).status_code == 404
        )
        assert client.delete(f"{BASE}/{sid}", headers=theirs).status_code == 404
        assert client.get(BASE, headers=theirs).json() == []
        assert client.get(BASE).status_code == 401

        assert client.get(f"{BASE}/{sid}", headers=auth()).status_code == 200
        assert json.loads(client.get(BASE, headers=auth()).text)[0]["id"] == sid


def test_a_session_is_generating_while_it_holds_the_busy_lock(mcp):

    from datetime import datetime, timedelta, timezone

    from sqlalchemy import update

    from shuzi_assistant import store
    from shuzi_assistant.models import SessionRow

    with build_app(Script(("text", "好")), mcp) as client:
        sid = uuid.UUID(create(client))

        def generating() -> bool:
            listed = {s["id"]: s for s in client.get(BASE, headers=auth()).json()}
            assert (
                client.get(f"{BASE}/{sid}", headers=auth()).json()["session"]["generating"]
                == (listed[str(sid)]["generating"])
            )
            return listed[str(sid)]["generating"]

        assert generating() is False

        async def acquire(s):
            return await store.try_acquire_busy(s, sid)

        assert run_db(acquire) is True
        assert generating() is True

        async def release(s):
            await store.release_busy(s, sid)

        run_db(release)
        assert generating() is False

        async def expired(s):
            await s.execute(
                update(SessionRow)
                .where(SessionRow.id == sid)
                .values(busy_until=datetime.now(timezone.utc) - timedelta(seconds=1))
            )

        run_db(expired)
        assert generating() is False
