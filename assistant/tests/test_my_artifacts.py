from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone

import pytest

from shuzi_assistant import store
from shuzi_assistant.models import QueryRunRow, SessionRow
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_chat import build_app, new_session, run_db

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
AMOUNT = "565503.71"
PAGE = "<html><body><h1>收入</h1><section data-card='a'>运行时取数</section></body></html>"


def auth(token: str = "tok-ok") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def make_artifact(sid: uuid.UUID, title: str, content: str = PAGE, kind: str = "html", **kw):
    async def create(s):
        return (await store.create_artifact(s, sid, kind, title, content, **kw)).id

    return run_db(create)


def remember_query(sid: uuid.UUID, rows: list[dict]) -> None:

    async def add(s):
        s.add(
            QueryRunRow(
                session_id=sid,
                query_id=f"q-{uuid.uuid4().hex[:8]}",
                request={},
                columns=[],
                row_count=len(rows),
                llm_text=json.dumps({"data": rows}),
                executed_at=datetime.now(timezone.utc),
            )
        )

    run_db(add)


def set_session(sid: uuid.UUID, **values) -> None:
    async def update(s):
        row = await s.get(SessionRow, sid)
        for key, value in values.items():
            setattr(row, key, value)

    run_db(update)


def test_lists_my_artifacts_across_conversations_newest_first(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        first = new_session(space_id="sp1")
        second = new_session(space_id="sp1")
        legacy = new_session()
        elsewhere = new_session(space_id="sp2")
        set_session(first, title="九月复盘")
        a = make_artifact(first, "九月收入页")
        b = make_artifact(second, "区域报告", "# 报告", kind="report")
        c = make_artifact(legacy, "老页面")
        d = make_artifact(elsewhere, "别的空间的页面")
        listed = client.get(f"{API}/artifacts", headers=auth())
        assert listed.status_code == 200, listed.text
        ids = [item["id"] for item in listed.json()]
        assert ids == [str(d), str(c), str(b), str(a)]
        top = listed.json()[-1]
        assert top["session_id"] == str(first) and top["session_title"] == "九月复盘"
        assert top["space_id"] == "sp1" and top["latest_version"] == 1 and top["saved_to"] is None
        in_space = client.get(f"{API}/artifacts?space_id=sp1", headers=auth()).json()
        assert {item["id"] for item in in_space} == {str(a), str(b), str(c)}

        found = client.get(f"{API}/artifacts?q=复盘", headers=auth()).json()
        assert [item["id"] for item in found] == [str(a)]


def test_hidden_conversations_office_files_and_other_people_are_not_listed(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        hidden = new_session(space_id="sp1")
        make_artifact(sid, "我的页面")
        make_artifact(hidden, "被删掉的对话里的页面")

        set_session(hidden, hidden_at=datetime.now(timezone.utc))
        titles = [i["title"] for i in client.get(f"{API}/artifacts", headers=auth()).json()]
        assert titles == ["我的页面"]

        for token in ("tok-other", "tok-admin2", "tok-viewer2"):
            response = client.get(f"{API}/artifacts", headers=auth(token))
            assert response.status_code == 200 and response.json() == [], token


def test_publish_check_lists_numbers_the_page_copied_from_the_conversation(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        remember_query(sid, [{"v.region": "华东", "v.amount": AMOUNT}])
        good = make_artifact(sid, "运行时取数", PAGE)
        bad = make_artifact(sid, "写死了", "<html><body><b>565,503.710</b></body></html>")
        url = f"{API}/sessions/{sid}/artifacts/{{}}/publish-check"
        clean = client.get(url.format(good), headers=auth())
        assert clean.status_code == 200 and clean.json() == {"hardcoded": [], "space_id": "sp1"}
        dirty = client.get(url.format(bad), headers=auth()).json()
        assert dirty["hardcoded"] == ["565,503.710"]

        origin = {"space_id": "sp1", "kind": "dataapp", "code": "c", "name": "n"}
        old = f"<html><body><b>{AMOUNT}</b></body></html>"
        copy = make_artifact(sid, "副本", old, origin=origin)
        assert client.get(url.format(copy), headers=auth()).json()["hardcoded"] == []
        report = make_artifact(sid, "报告", "# r", kind="report")
        assert client.get(url.format(report), headers=auth()).status_code == 422
        for token in ("tok-other", "tok-admin2"):
            assert client.get(url.format(bad), headers=auth(token)).status_code == 404


def test_mark_saved_records_where_the_page_went(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="sp1")
        aid = make_artifact(sid, "收入页")
        url = f"{API}/sessions/{sid}/artifacts/{aid}/saved"
        body = {"space_id": "sp1", "code": "income", "name": "收入页", "version": 1}
        saved = client.put(url, json=body, headers=auth())
        assert saved.status_code == 200, saved.text
        mark = saved.json()["saved_to"]
        assert mark["code"] == "income" and mark["kind"] == "dataapp" and mark["state"] == "live"
        assert mark["version"] == 1 and mark["saved_at"]

        listed = client.get(f"{API}/artifacts", headers=auth()).json()
        assert listed[0]["saved_to"]["code"] == "income"
        in_session = client.get(f"{API}/sessions/{sid}/artifacts", headers=auth()).json()
        assert in_session[0]["saved_to"]["name"] == "收入页"

        again = client.put(url, json={**body, "state": "draft"}, headers=auth())
        assert again.json()["saved_to"]["state"] == "draft"

        other = client.put(url, json={**body, "space_id": "sp2"}, headers=auth())
        assert other.status_code == 422 and other.json()["error"]["code"] == "SPACE_MISMATCH"
        assert client.put(url, json={**body, "version": 2}, headers=auth()).status_code == 422
        for token in ("tok-other", "tok-admin2"):
            assert client.put(url, json=body, headers=auth(token)).status_code == 404
        report = make_artifact(sid, "报告", "# r", kind="report")
        not_page = client.put(
            f"{API}/sessions/{sid}/artifacts/{report}/saved", json=body, headers=auth()
        )
        assert not_page.status_code == 422
