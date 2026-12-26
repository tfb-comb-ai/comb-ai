from __future__ import annotations

import hashlib
import json
import uuid

import pytest

from shuzi_assistant import attachment_store, file_store, office_store, store
from shuzi_assistant.auth import Principal
from shuzi_assistant.contracts import OfficeContent
from shuzi_assistant.models import (
    ArtifactRow,
    AttachmentRow,
    EvalRunRow,
    MessageRow,
    SessionRow,
)
from tests.support.office_mcp_errors import tool_error
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app, rpc_body, rpc_headers
from tests.test_branches import submit
from tests.test_chat import ME, build_app, new_session, payload, post, run_db, stored
from tests.test_eval_cases import AMOUNT, REQUEST, Platform, answered, stub_result
from tests.test_skills import md

pytestmark = pytest.mark.integration
API = "/api/v1/assistant"
HOME_ADMIN, FOREIGN_VIEWER, FOREIGN_ADMIN = "tok-admin", "tok-viewer2", "tok-admin2"

SAME_ID = "tok-same-id"


def auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


def make_world(client) -> tuple[uuid.UUID, uuid.UUID]:

    sid = new_session()
    post(client, submit(sid, "第一轮")[0], token="tok-ok")

    async def artifact(s):
        return (await store.create_artifact(s, sid, "report", "默认租户的报告", "SECRET-BODY")).id

    return sid, run_db(artifact)


def make_attachment(sid: uuid.UUID) -> uuid.UUID:

    async def create(s):
        row = await attachment_store.create(
            s,
            ME,
            sid,
            name="默认租户的附件.txt",
            media_type="text/plain",
            data=b"SECRET-BODY",
            text="SECRET-BODY",
            thumbnail=None,
            kind="document",
            source="upload",
        )
        return row.id

    return run_db(create)


THUMB = b"\x89PNG\r\n\x1a\nSECRET-THUMB"


def make_office(sid: uuid.UUID) -> uuid.UUID:

    async def create(s):
        row = await file_store.create_file(s, ME, "sp1", "默认租户的表格", "{}", source="import")
        await file_store.link(s, sid, row.id)
        sha = await office_store.put_blob(s, ME.tenant_id, row.id, b"PK\x03\x04SECRET-BODY")
        await office_store.put_blob(s, ME.tenant_id, row.id, THUMB)
        version = (await store.artifact_versions(s, row.id))[0]
        version.content = OfficeContent(
            format="xlsx", name="默认租户的表格.xlsx", sha256=sha, size=15
        ).model_dump_json()
        return row.id

    return run_db(create)


def session_state(sid: uuid.UUID):
    async def read(s):
        row = await s.get(SessionRow, sid)
        count = len(
            (
                await s.execute(MessageRow.__table__.select().where(MessageRow.session_id == sid))
            ).all()
        )
        arts = len(
            (
                await s.execute(ArtifactRow.__table__.select().where(ArtifactRow.session_id == sid))
            ).all()
        )
        atts = len(
            (
                await s.execute(
                    AttachmentRow.__table__.select().where(AttachmentRow.session_id == sid)
                )
            ).all()
        )
        return (row.title, row.archived_at, row.hidden_at, row.head_message_id, count, arts, atts)

    return run_db(read)


def head_of(sid: uuid.UUID) -> uuid.UUID | None:
    _, session, _ = stored(sid)
    return session.head_message_id


def test_foreign_tenant_cannot_touch_a_session_or_its_artifacts(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, aid = make_world(client)
        att = make_attachment(sid)
        office = make_office(sid)
        before = session_state(sid)
        message = str(head_of(sid))
        routes = [
            ("GET", f"/sessions/{sid}", None),
            ("PUT", f"/sessions/{sid}/head", {"message_id": str(uuid.uuid4())}),
            ("POST", f"/sessions/{sid}/compact", None),
            ("GET", f"/sessions/{sid}/context", None),
            ("PATCH", f"/sessions/{sid}", {"title": "被改了"}),
            ("DELETE", f"/sessions/{sid}", None),
            ("GET", f"/sessions/{sid}/stream", None),
            ("POST", f"/sessions/{sid}/stop", None),
            ("GET", f"/sessions/{sid}/artifacts", None),
            ("GET", f"/sessions/{sid}/artifacts/{aid}", None),
            ("POST", f"/sessions/{sid}/artifacts/{aid}/rollback", {"version": 1}),
            ("PUT", f"/sessions/{sid}/artifacts/{aid}/versions/1/mark", {"marked": True}),
            ("POST", f"/sessions/{sid}/artifacts/{aid}/style", {"style": "dark-board"}),
            (
                "POST",
                f"/sessions/{sid}/artifacts/{aid}/props",
                {"card": "a", "props": {"col": "6"}},
            ),
            (
                "PUT",
                f"/sessions/{sid}/artifacts/{aid}/content",
                {"content": "<p>被改了</p>", "base_version": 1, "edit_id": "edit-0001"},
            ),
            ("GET", f"/sessions/{sid}/artifacts/{aid}/publish-check", None),
            (
                "PUT",
                f"/sessions/{sid}/artifacts/{aid}/saved",
                {"space_id": "sp1", "code": "c", "name": "n", "version": 1},
            ),
            (
                "POST",
                f"/sessions/{sid}/artifacts/import",
                {
                    "title": "页",
                    "html": "<html><body>x</body></html>",
                    "origin": {"space_id": "sp1", "kind": "dataapp", "code": "c", "name": "n"},
                },
            ),
            (
                "POST",
                f"/sessions/{sid}/artifacts/from-attachment",
                {"attachment_id": str(uuid.uuid4()), "title": "页", "html": "<p>x</p>"},
            ),
            ("GET", f"/files/{office}", None),
            ("GET", f"/files/{office}/versions/1/file", None),
            ("GET", f"/files/{office}/previews/{hashlib.sha256(THUMB).hexdigest()}", None),
            ("OFFICE_SAVE", f"/files/{office}", None),
            ("POST", f"/files/{office}/rollback", {"version": 1}),
            ("PUT", f"/files/{office}/versions/1/mark", {"marked": True}),
            ("PATCH", f"/files/{office}", {"title": "x", "pinned": True}),
            ("DELETE", f"/files/{office}", None),
            ("OFFICE_CREATE", "/files", None),
            ("GET", f"/files/{office}/events?client=tab-foreign1", None),
            (
                "PUT",
                f"/files/{office}/presence",
                {"client_id": "tab-foreign1", "position": {"page": 1}},
            ),
            (
                "POST",
                f"/sessions/{sid}/office/{office}/assistant/execute",
                {"message_id": str(uuid.uuid4()), "call_id": "call_1"},
            ),
            (
                "POST",
                f"/sessions/{sid}/office/{office}/assistant/dry-run",
                {"message_id": str(uuid.uuid4()), "call_id": "call_1"},
            ),
            (
                "GET",
                f"/sessions/{sid}/office/{office}/assistant/execution"
                f"?message_id={uuid.uuid4()}&call_id=call_1",
                None,
            ),
            ("POST", f"/sessions/{sid}/office/{office}/bridge/poll?wait=0", {"tab_id": "tab-0001"}),
            (
                "POST",
                f"/sessions/{sid}/office/{office}/bridge/commands/c1/claim",
                {"tab_id": "tab-0001"},
            ),
            (
                "POST",
                f"/sessions/{sid}/office/{office}/bridge/commands/c1/result",
                {"tab_id": "tab-0001", "ok": True},
            ),
            ("GET", f"/sessions/{sid}/attachments", None),
            ("GET", f"/sessions/{sid}/attachments/{att}", None),
            ("GET", f"/sessions/{sid}/attachments/{att}/raw", None),
            ("GET", f"/sessions/{sid}/attachments/{att}/text", None),
            ("UPLOAD", f"/sessions/{sid}/attachments", None),
            ("POST", f"/sessions/{sid}/steer", {"id": "x", "text": "越权插话"}),
            ("DELETE", f"/sessions/{sid}/steer/x", None),
            ("POST", f"/sessions/{sid}/fork", {"message_id": str(head_of(sid))}),
            (
                "POST",
                f"/sessions/{sid}/carry",
                {"from_message_id": str(head_of(sid)), "to_message_id": str(head_of(sid))},
            ),
        ]
        for token in (FOREIGN_VIEWER, FOREIGN_ADMIN, SAME_ID):
            for method, path, body in routes:
                if method in (
                    "OFFICE_SAVE",
                    "OFFICE_CREATE",
                ):
                    meta = (
                        {"base_version": 1, "edit_id": "edit-0001"}
                        if method == "OFFICE_SAVE"
                        else {
                            "format": "xlsx",
                            "name": "x.xlsx",
                            "title": "x",
                            "session_id": str(sid),
                        }
                    )
                    response = client.request(
                        "PUT" if method == "OFFICE_SAVE" else "POST",
                        f"{API}{path}",
                        files={"file": ("x.xlsx", b"PK\x03\x04x", "application/octet-stream")},
                        data={"meta": json.dumps(meta)},
                        headers=auth(token),
                    )
                elif method == "UPLOAD":
                    form = {"kind": "document", "source": "upload"}
                    response = client.post(
                        f"{API}{path}",
                        files={"file": ("x.txt", b"x", "text/plain")},
                        data=form,
                        headers=auth(token),
                    )
                else:
                    response = client.request(
                        method, f"{API}{path}", json=body, headers=auth(token)
                    )
                assert response.status_code == 404, (token, method, path, response.text)
                assert "SECRET-BODY" not in response.text and "第一轮" not in response.text

            for method, path in (
                ("POST", f"/office-pro/sessions/{sid}/files/{office}/open"),
                ("POST", f"/office-pro/files/{office}/open"),
                ("GET", f"/office-pro/sessions/{sid}/files/{office}/edits/pro-{'0' * 32}"),
                ("GET", f"/office-pro/files/{office}/edits/pro-{'0' * 32}"),
            ):
                response = client.request(
                    method,
                    f"{API}{path}",
                    json={"origin": "http://bi.test"} if method == "POST" else None,
                    headers=auth(token),
                )
                assert response.status_code in (404, 409), (token, path, response.text)
                assert "access_token" not in response.text and "SECRET-BODY" not in response.text

            for name, args in (
                ("office_read", {"artifact_id": str(office)}),
                (
                    "office_propose",
                    {
                        "artifact_id": str(office),
                        "base_version": 1,
                        "summary": "越权",
                        "changes": [{"command": "range.setValues", "params": {}}],
                    },
                ),
                ("office_preview", {"proposal_id": message}),
            ):
                response = client.post(
                    f"{API}/office/mcp",
                    json=rpc_body("tools/call", {"name": name, "arguments": args}),
                    headers={**auth(token), **rpc_headers("tools/call", name)},
                )
                assert response.json()["result"]["isError"], (token, name, response.text)

                assert tool_error(response.json()["result"])["code"] == "NOT_FOUND", (token, name)
                assert "SECRET-BODY" not in response.text and "第一轮" not in response.text
            office_files = client.post(
                f"{API}/office/mcp",
                json=rpc_body(
                    "tools/call", {"name": "office_files", "arguments": {"space_id": "sp1"}}
                ),
                headers={**auth(token), **rpc_headers("tools/call", "office_files")},
            ).json()["result"]["structuredContent"]
            assert office_files["files"] == [], token

            for name, args in (
                ("office_read", {"artifact_id": str(office)}),
                ("office_preview", {"proposal_id": message}),
            ):
                response = client.post(
                    f"{API}/mcp",
                    json=rpc_body("tools/call", {"name": name, "arguments": args}),
                    headers={**auth(token), **rpc_headers("tools/call", name)},
                )
                assert response.json()["result"]["isError"], (token, name, response.text)

                assert tool_error(response.json()["result"])["code"] == "NOT_FOUND", (token, name)
            listed = client.get(f"{API}/sessions", headers=auth(token))
            assert listed.status_code == 200 and str(sid) not in listed.text, token

            mine = client.get(f"{API}/artifacts", headers=auth(token))
            assert mine.status_code == 200 and str(aid) not in mine.text, token

            files = client.get(f"{API}/files?space_id=sp1", headers=auth(token))
            assert files.status_code == 200 and files.json() == [], token

            found = client.get(f"{API}/sessions?q=第一轮", headers=auth(token))
            assert found.status_code == 200 and str(sid) not in found.text, token

        for token in (FOREIGN_VIEWER, SAME_ID):
            sent = post(client, payload(sid, "越权提问"), token=token)
            assert sent.status_code == 404, token
    assert session_state(sid) == before
    messages, _, _ = stored(sid)
    assert not any("越权" in str(m.parts) for m in messages)


def test_foreign_tenant_admin_review_sees_nothing(mcp):
    with build_app(Script(("text", "好")), mcp) as client:
        sid, aid = make_world(client)
        admin = f"{API}/admin"

        assert client.get(f"{admin}/sessions/{sid}", headers=auth(HOME_ADMIN)).status_code == 200
        listed = client.get(f"{admin}/sessions", headers=auth(FOREIGN_ADMIN))
        assert listed.status_code == 200 and str(sid) not in listed.text
        for path in (
            f"/sessions/{sid}",
            f"/sessions/{sid}/export",
            f"/sessions/{sid}/artifacts",
            f"/sessions/{sid}/artifacts/{aid}",
        ):
            response = client.get(f"{admin}{path}", headers=auth(FOREIGN_ADMIN))
            assert response.status_code == 404, (path, response.text)
            assert "SECRET-BODY" not in response.text
        log = client.get(f"{admin}/access-log", headers=auth(FOREIGN_ADMIN))
        assert log.status_code == 200 and str(sid) not in log.text

        stats = client.get(f"{admin}/tool-stats", headers=auth(FOREIGN_ADMIN))
        assert stats.status_code == 200 and stats.json() == []

        assert client.get(f"{admin}/sessions", headers=auth(FOREIGN_VIEWER)).status_code == 403


def test_config_writes_do_not_cross_tenants(mcp):

    config = f"{API}/config"
    with build_app(Script(("text", "好")), mcp) as client:
        home, foreign = auth(HOME_ADMIN), auth(FOREIGN_ADMIN)
        assert (
            client.put(
                f"{config}/prompts/tenant", json={"body": "HOME-PROMPT", "note": "a"}, headers=home
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"{config}/settings",
                json={"retention_days": 7, "compliance_hold": True},
                headers=home,
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"{config}/capabilities/tool/cube_query", json={"enabled": False}, headers=home
            ).status_code
            == 200
        )
        skill = client.post(
            f"{config}/skills",
            json={"scope": "tenant", "markdown": md(name="home-only")},
            headers=home,
        )
        assert skill.status_code == 201, skill.text
        skill_id = skill.json()["id"]
        client.patch(f"{config}/skills/{skill_id}", json={"enabled": True}, headers=home)
        assert "home-only" in client.get(f"{config}/skills/menu", headers=home).text

        assert client.get(f"{config}/prompts/tenant", headers=foreign).json()["body"] == ""
        other_settings = client.get(f"{config}/settings", headers=foreign).json()
        assert (
            other_settings["retention_days"] is None and other_settings["compliance_hold"] is False
        )
        caps = {c["key"]: c for c in client.get(f"{config}/capabilities", headers=foreign).json()}
        assert caps["cube_query"]["enabled"] is True
        assert "home-only" not in client.get(f"{config}/skills?scope=tenant", headers=foreign).text
        assert client.get(f"{config}/skills/{skill_id}", headers=foreign).status_code == 404
        assert "home-only" not in client.get(f"{config}/skills/menu", headers=foreign).text
        assert client.delete(f"{config}/skills/{skill_id}", headers=foreign).status_code == 404

        assert (
            client.put(
                f"{config}/prompts/tenant",
                json={"body": "FOREIGN-PROMPT", "note": "b"},
                headers=foreign,
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"{config}/capabilities/tool/report_get", json={"enabled": False}, headers=foreign
            ).status_code
            == 200
        )
        assert client.get(f"{config}/prompts/tenant", headers=home).json()["body"] == "HOME-PROMPT"
        home_caps = {c["key"]: c for c in client.get(f"{config}/capabilities", headers=home).json()}
        assert home_caps["report_get"]["enabled"] is True
        assert home_caps["cube_query"]["enabled"] is False
        assert client.get(f"{config}/settings", headers=home).json()["retention_days"] == 7

        assert "HOME" not in client.get(f"{config}/audit", headers=foreign).text

        assert (
            client.get(f"{config}/prompts/tenant", headers=auth(FOREIGN_VIEWER)).status_code == 403
        )


def test_foreign_tenant_cannot_touch_feedback_eval_cases_or_runs(clean_database):

    platform = Platform()
    script = Script(("tool", "cube_query", REQUEST), ("text", "好"))
    with (
        serve(stub_result({"data": [{"refunds.amount": AMOUNT}], "annotation": {}})) as mcp,
        build_app(script, mcp, query_response=platform) as client,
    ):
        sid, assistant = answered(client)
        message = f"{API}/sessions/{sid}/messages/{assistant.id}/feedback"
        admin = f"{API}/admin"
        drafted = client.post(
            f"{admin}/feedback/{assistant.id}/eval-case", headers=auth(HOME_ADMIN)
        )
        assert drafted.status_code == 201, drafted.text
        case_id = drafted.json()["id"]
        case = {k: drafted.json()[k] for k in ("question", "expects", "query", "phrases")}
        enabled = client.put(
            f"{admin}/eval-cases/{case_id}",
            json={**case, "enabled": True},
            headers=auth(HOME_ADMIN),
        )
        assert enabled.status_code == 200, enabled.text

        async def leave_a_run(s):
            run = EvalRunRow(id=uuid.uuid4(), tenant_id="default", status="done", started_by="a")
            s.add(run)
            return run.id

        run_id = run_db(leave_a_run)

        for token in (FOREIGN_VIEWER, FOREIGN_ADMIN, SAME_ID):
            rated = client.put(message, json={"rating": "up"}, headers=auth(token))
            assert rated.status_code == 404, (token, rated.text)
            assert client.delete(message, headers=auth(token)).status_code == 404, token
        calls_before = len(platform.calls)
        for method, path, body in (
            ("POST", f"/feedback/{assistant.id}/eval-case", None),
            ("PUT", f"/eval-cases/{case_id}", {**case, "question": "被改了"}),
            ("DELETE", f"/eval-cases/{case_id}", None),
            ("POST", f"/eval-cases/{case_id}/recompute", None),
            ("GET", f"/eval-runs/{run_id}", None),
        ):
            response = client.request(
                method, f"{admin}{path}", json=body, headers=auth(FOREIGN_ADMIN)
            )
            assert response.status_code == 404, (method, path, response.text)

        for path in ("/feedback", "/eval-cases", "/eval-runs"):
            listed = client.get(f"{admin}{path}", headers=auth(FOREIGN_ADMIN))
            assert listed.status_code == 200 and listed.json() == [], path

        assert client.post(f"{admin}/eval-runs", headers=auth(FOREIGN_ADMIN)).status_code == 400
        assert len(platform.calls) == calls_before

        mine = client.get(f"{admin}/eval-cases", headers=auth(HOME_ADMIN)).json()
        assert [c["id"] for c in mine] == [case_id] and mine[0]["question"] != "被改了"
        feedback = client.get(f"{admin}/feedback", headers=auth(HOME_ADMIN)).json()
        assert [(f["rating"], f["reason"]) for f in feedback] == [("down", "wrong_number")]


def test_foreign_tenant_cannot_create_list_revoke_or_open_shares(clean_database):

    from tests.test_shares import Platform, create, open_share, seed

    platform = Platform()
    with (
        serve(make_app([])) as mcp,
        build_app(Script(("text", "好")), mcp, platform_override=platform) as client,
    ):
        world = seed()
        made = create(client, world, message_id=str(world["m"][1]))
        assert made.status_code == 201, made.text
        share_id, token = made.json()["id"], made.json()["token"]
        calls_before = len(platform.calls)
        for who in (FOREIGN_VIEWER, FOREIGN_ADMIN, SAME_ID):
            assert create(client, world, token=who).status_code == 404, who
            listed = client.get(f"{API}/sessions/{world['session']}/shares", headers=auth(who))
            assert listed.status_code == 404, who
            revoked = client.delete(f"{API}/shares/{share_id}", headers=auth(who))
            assert revoked.status_code == 404, who
            assert open_share(client, token, opener=who).status_code == 404, who
        assert len(platform.calls) == calls_before

        mine = client.get(
            f"{API}/sessions/{world['session']}/shares", headers=auth("tok-ok")
        ).json()
        assert [(r["id"], r["revoked_at"], r["open_count"]) for r in mine] == [(share_id, None, 0)]


def test_foreign_tenant_with_the_same_user_id_cannot_touch_memories(mcp):

    memories = f"{API}/memories"
    note = {"title": "HOME-NOTE", "description": "d", "body": "HOME-BODY"}
    with build_app(Script(("text", "好")), mcp) as client:
        home, same = auth("tok-ok"), auth(SAME_ID)
        created = client.post(memories, json=note, headers=home)
        assert created.status_code == 201, created.text
        mid = created.json()["id"]
        client.put(f"{memories}/general", json={"body": "HOME-GENERAL"}, headers=home)
        listed = client.get(memories, headers=same).json()
        assert listed["work"] == [] and listed["general"] is None
        for method, path, body in [
            ("put", f"/{mid}", note),
            ("put", f"/{mid}/enabled", {"enabled": False}),
            ("get", f"/{mid}/versions", None),
            ("post", f"/{mid}/rollback", {"version": 1}),
            ("delete", f"/{mid}", None),
        ]:
            response = getattr(client, method)(
                f"{memories}{path}", **({"json": body} if body else {}), headers=same
            )
            assert response.status_code == 404, path
        assert "HOME" not in client.get(f"{API}/config/prompts/user", headers=same).json()["body"]
        mine = client.get(memories, headers=home).json()
        assert mine["work"][0]["body"] == "HOME-BODY" and mine["work"][0]["enabled"] is True
        assert mine["general"]["body"] == "HOME-GENERAL"


def test_foreign_tenant_cannot_apply_a_memory_proposal_from_a_home_session(mcp):

    change = {"action": "general", "ops": [{"op": "append", "text": "HOME-ONLY"}]}
    step = ("tool", "propose_memory", {"summary": "记下", "change": change})
    sid = new_session(space_id="s1")
    with build_app(Script(step, ("text", "")), mcp) as client:
        post(client, submit(sid, "记住")[0], token="tok-ok")
        messages, _, _ = stored(sid)
        [(message_id, call_id)] = [
            (m.id, p["toolCallId"])
            for m in messages
            for p in m.parts
            if p["type"] == "tool-propose_memory"
        ]
        body = {"session_id": str(sid), "message_id": str(message_id), "call_id": call_id}
        for token in (SAME_ID, FOREIGN_ADMIN):
            response = client.post(f"{API}/memories/apply", json=body, headers=auth(token))
            assert response.status_code == 404, token
        assert client.get(f"{API}/memories", headers=auth(SAME_ID)).json()["general"] is None
        assert client.get(f"{API}/memories", headers=auth("tok-ok")).json()["general"] is None


def test_foreign_tenant_admin_cannot_read_or_change_home_members_memory(mcp):

    note = {"title": "HOME-NOTE", "description": "d", "body": "HOME-BODY"}
    admin = f"{API}/admin/memories"
    with build_app(Script(("text", "好")), mcp) as client:
        mid = client.post(f"{API}/memories", json=note, headers=auth("tok-ok")).json()["id"]
        foreign = auth(FOREIGN_ADMIN)
        assert client.get(admin, headers=foreign).json() == []
        opened = client.get(f"{admin}/u1", headers=foreign).json()
        assert opened["work"] == [] and opened["general"] is None and "HOME" not in str(opened)
        for method, path, body in [
            ("put", f"/u1/{mid}", note),
            ("put", f"/u1/{mid}/enabled", {"enabled": False}),
            ("delete", f"/u1/{mid}", None),
        ]:
            response = getattr(client, method)(
                f"{admin}{path}", **({"json": body} if body else {}), headers=foreign
            )
            assert response.status_code == 404, path
        mine = client.get(f"{API}/memories", headers=auth("tok-ok")).json()
        assert mine["work"][0]["enabled"] is True and mine["notice"] is None


def test_foreign_tenant_cannot_preview_or_apply_a_component_proposal_from_a_home_session(mcp):

    from tests.test_custom_components_flow import GAUGE

    step = ("tool", "propose_component", {"summary": "仪表盘", "component": GAUGE})
    sid = new_session(space_id="s1")
    with build_app(Script(step, ("text", "")), mcp) as client:
        post(client, submit(sid, "做一个仪表盘组件")[0], token="tok-ok")
        messages, _, _ = stored(sid)
        [(message_id, call_id)] = [
            (m.id, p["toolCallId"])
            for m in messages
            for p in m.parts
            if p["type"] == "tool-propose_component"
        ]
        body = {"session_id": str(sid), "message_id": str(message_id), "call_id": call_id}
        for token in (SAME_ID, FOREIGN_ADMIN):
            for path in ("apply", "preview"):
                response = client.post(f"{API}/components/{path}", json=body, headers=auth(token))
                assert response.status_code == 404, (token, path)
        done = client.post(f"{API}/components/apply", json=body, headers=auth("tok-ok"))
        assert done.json()["status"] == "applied"

        theirs = new_session(Principal("other", "u1", "viewer", "x", SAME_ID), "s1")
        client.app.state.model_factory = lambda *_: Script(
            ("tool", "page_kit", {}), ("text", "")
        ).model()
        assert post(client, submit(theirs, "看看")[0], token=SAME_ID).status_code == 200
        messages, _, _ = stored(theirs)
        [kit] = [p for m in messages for p in m.parts if p["type"] == "tool-page_kit"]
        lines = kit["output"]["categories"]
        assert not any(line.startswith(("我的组件", "团队组件")) for line in lines)


def test_foreign_tenant_cannot_see_save_or_delete_home_page_templates(mcp):

    page = '<html data-style="light"><body><main class="sz-page">HOME-SKELETON</main></body></html>'
    with build_app(Script(("text", "好")), mcp) as client:
        sid = new_session(space_id="s1")

        async def create(s):
            return (await store.create_artifact(s, sid, "html", "页面", page)).id

        art = run_db(create)
        body = {"session_id": str(sid), "artifact_id": str(art), "name": "HOME"}
        saved = client.post(f"{API}/page-library/templates", json=body, headers=auth("tok-ok"))
        assert saved.status_code == 201, saved.text
        tid = saved.json()["id"]
        for token in (SAME_ID, FOREIGN_ADMIN):
            assert client.get(f"{API}/page-library/templates", headers=auth(token)).json() == []
            again = client.post(f"{API}/page-library/templates", json=body, headers=auth(token))
            assert again.status_code == 404, token
            gone = client.delete(f"{API}/page-library/templates/{tid}", headers=auth(token))
            assert gone.status_code == 404, token
        theirs = new_session(Principal("other", "u1", "viewer", "x", SAME_ID), "s1")
        message, _ = submit(theirs, "照模板做", page_template=tid)
        assert post(client, message, token=SAME_ID).status_code == 422
        mine = client.get(f"{API}/page-library/templates", headers=auth("tok-ok")).json()
        assert [t["id"] for t in mine] == [tid] and "HOME-SKELETON" in mine[0]["html"]
