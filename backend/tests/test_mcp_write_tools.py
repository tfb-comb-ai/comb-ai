# ruff: noqa: F811  pytest


from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any

import pytest
from sqlalchemy import delete, select, text

from contracts.user import UserTokenCreate
from core.crypto import token_digest
from db.code_models import CodeStash
from db.models import AppUser, SystemAiProvider, UserToken
from db.space_models import SpacePerson
from modules.codebase import mcp_write
from modules.codebase.mcp_tools import MASK, PEOPLE_INFO
from modules.governance import users as user_service
from tests.test_code_apply_dataset import grant_role
from tests.test_code_apply_deploy import apply, current, entry, main_head, named, save_item
from tests.test_code_apply_model import changed_model, live_ready, measures, model_item
from tests.test_code_apply_review import protect
from tests.test_code_deploy import (
    codes,
    env,  # noqa: F401  pytest
    run,
)
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401
)

MCP = "/api/v1/mcp"
USERS = ("owner", "writer", "maint", "reader")


IDS = {"created_by", "approved_by"}
PEOPLE = IDS | {"created_by_name", "approved_by_name"}

NAMES = {"owner": "所有者甲", "writer": "写者乙", "maint": "维护丙", "u-boss-42": "老板丁"}


@pytest.fixture
def people_on(env: Env) -> Iterator[None]:

    with env.factory.begin() as session:
        row = session.get(SystemAiProvider, 1)
        created = row is None
        if row is None:
            row = SystemAiProvider(id=1)
            session.add(row)
        before = bool(row.mcp_people_info)
        row.mcp_people_info = True
        names = {user: session.get(SpacePerson, ("default", user)) for user in NAMES}
        old = {user: p.display_name if p is not None else None for user, p in names.items()}
        for user, person in names.items():
            if person is None:
                session.add(
                    SpacePerson(tenant_id="default", user_id=user, display_name=NAMES[user])
                )
            else:
                person.display_name = NAMES[user]
    try:
        yield
    finally:
        with env.factory.begin() as session:
            row = session.get(SystemAiProvider, 1)
            if created and row is not None:
                session.delete(row)
            elif row is not None:
                row.mcp_people_info = before
            for user, name in old.items():
                person = session.get(SpacePerson, ("default", user))
                if person is None:
                    continue
                if name is None:
                    session.delete(person)
                else:
                    person.display_name = name


@pytest.fixture
def pats(env: Env) -> Iterator[dict[str, str]]:

    created: list[str] = []
    tokens: dict[str, str] = {}
    with env.factory.begin() as session:
        for user in USERS:
            row = session.get(AppUser, user)
            if row is None:
                row = AppUser(id=user, tenant_id="default", code=user, role="viewer")
                session.add(row)
                session.flush()
                created.append(user)
            tokens[user], _ = user_service.create_token(
                session, row, UserTokenCreate(name=f"mcp-{uuid.uuid4().hex[:6]}")
            )
    try:
        yield tokens
    finally:
        with env.factory.begin() as session:
            session.execute(
                delete(UserToken).where(
                    UserToken.token_hash.in_([token_digest(t) for t in tokens.values()])
                )
            )
            if created:
                session.execute(delete(AppUser).where(AppUser.id.in_(created)))


def rpc(
    e: Env, token: str, method: str, params: dict | None = None, headers: dict | None = None
) -> dict[str, Any]:
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    headers = {"Authorization": f"Bearer {token}", **(headers or {})}
    response = e.client.post(MCP, json=body, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["result"]


def tool(e: Env, token: str, tool_name: str, /, **arguments: Any) -> dict[str, Any]:
    return rpc(
        e, token, "tools/call", {"name": tool_name, "arguments": {"space_id": e.sid, **arguments}}
    )


def ok(result: dict[str, Any]) -> dict[str, Any]:
    assert result.get("isError") is not True, result
    return json.loads(result["content"][0]["text"])


def failed(result: dict[str, Any]) -> str:
    assert result.get("isError") is True, result
    return result["content"][0]["text"]


def login(e: Env, user: str = "owner") -> str:
    return e.auth(user)["Authorization"].split(" ", 1)[1]


def audited(e: Env, action: str) -> list[dict]:
    with e.factory() as session:
        return [
            r[0]
            for r in session.execute(
                text("SELECT detail FROM audit_log WHERE action = :a ORDER BY id"), {"a": action}
            )
        ]


def test_a_model_change_goes_through_stash_check_and_apply(env: Env, pats) -> None:

    live_ready(env)
    _, finance = codes(env)
    token = pats["owner"]
    read = ok(tool(env, token, "code_get", kind="model", code=finance))
    assert read["source"] == "live"
    measure = {
        "op": "add",
        "path": "/native/cubes/0/measures/-",
        "value": {"name": "n2", "type": "count"},
    }
    saved = ok(
        tool(env, token, "code_save", kind="model", code=finance, ops=[measure], base=read["base"])
    )
    assert saved["saved_to"] == "stash" and saved["revision"] >= 1
    assert "n2" not in measures(env), "存暂存不上线"

    stash = env.ok("GET", f"/stash/model/{finance}")
    assert [m["name"] for m in stash["definition"]["native"]["cubes"][0]["measures"]][-1] == "n2"
    again = ok(tool(env, token, "code_get", kind="model", code=finance, change="stash"))
    assert again["source"] == "stash" and again["revision"] == saved["revision"]

    blind = tool(
        env, token, "code_save", kind="model", code=finance, ops=[measure], base=read["base"]
    )
    assert "unapplied edits" in failed(blind)

    checked = ok(tool(env, token, "code_apply_check", kind="model", code=finance))
    assert checked["blockers"] == [] and checked["check_id"]
    head = main_head(env)
    applied = ok(
        tool(env, token, "code_apply", kind="model", code=finance, check_id=checked["check_id"])
    )
    assert applied["state"] == "queued" and applied["deployment_id"], applied
    assert not PEOPLE & set(applied), "应用记录不带人员信息"
    assert main_head(env) == head, "排队期间主线不动"

    retried = ok(
        tool(env, token, "code_apply", kind="model", code=finance, check_id=checked["check_id"])
    )
    assert retried["id"] == applied["id"]
    assert run(env, applied["deployment_id"]).status == "succeeded"
    status = ok(tool(env, token, "code_apply_status", apply_id=applied["id"]))
    assert status["state"] == "applied", status["error"]
    assert not PEOPLE & set(status), "应用记录不带人员信息"

    assert applied["apply_id"] == applied["id"] == status["apply_id"]
    assert ok(tool(env, token, "code_apply_status", id=applied["id"]))["state"] == "applied"
    unknown = failed(tool(env, token, "code_apply_status", kind="model", code=finance))
    assert "accepted: apply_id" in unknown, unknown
    assert "n2" in measures(env)
    message = env.ok("GET", f"/commits/{status['candidate_commit']}")["message"]
    assert message.endswith("\n\nMCP-Client: pat"), message
    assert env.call("GET", f"/stash/model/{finance}").json() is None, "上线后清掉暂存"
    assert {"kind": "model", "code": finance, "review": False, "client": "pat"} in audited(
        env, "code.apply.mcp"
    )


def test_a_report_is_saved_into_my_draft_and_applied_from_it(env: Env, pats) -> None:

    live_ready(env)
    token = pats["owner"]
    read = ok(tool(env, token, "code_get", kind="chart", code="alpha"))
    saved = ok(
        tool(
            env,
            token,
            "code_save",
            kind="chart",
            code="alpha",
            definition=named(env, "甲·MCP"),
            name="甲·MCP",
            base=read["base"],
        )
    )
    assert saved["saved_to"] == "draft"
    assert entry(env, "alpha").name != "甲·MCP", "存草稿不上线"
    applied = ok(tool(env, token, "code_apply", kind="chart", code="alpha"))
    assert applied["state"] == "applied", applied["error"]
    assert entry(env, "alpha").name == "甲·MCP"
    draft = env.ok("GET", "/draft")
    assert not any(i["code"] == "alpha" for i in (draft or {}).get("items", [])), "草稿里不再有它"
    message = env.ok("GET", f"/commits/{applied['candidate_commit']}")["message"]
    assert "MCP-Client: pat" in message

    assert "code_save first" in failed(tool(env, token, "code_apply", kind="chart", code="alpha"))


def test_in_a_review_space_apply_becomes_a_request(env: Env, pats) -> None:
    live_ready(env)
    protect(env)
    token = pats["writer"]
    read = ok(tool(env, token, "code_get", kind="chart", code="alpha"))
    ok(
        tool(
            env,
            token,
            "code_save",
            kind="chart",
            code="alpha",
            definition=named(env, "甲·待批"),
            name="甲·待批",
            base=read["base"],
        )
    )
    pending = ok(tool(env, token, "code_apply", kind="chart", code="alpha"))
    assert pending["state"] == "pending_review", pending
    assert entry(env, "alpha").name != "甲·待批", "提交审批不生效"
    assert "_trailers" not in (pending["request"] or {}), "内部记的尾行不对外显示"
    assert not PEOPLE & set(pending), "申请人编号 / 名字不给外部 AI 客户端"
    approved = env.ok("POST", f"/applies/{pending['id']}/approve", "maint", json={})
    assert approved["state"] == "applied", approved["error"]
    assert entry(env, "alpha").name == "甲·待批"
    message = env.ok("GET", f"/commits/{approved['candidate_commit']}")["message"]
    assert "MCP-Client: pat" in message


def test_without_the_model_edit_permission_apply_is_refused_but_the_stash_is_mine(
    env: Env, pats
) -> None:

    live_ready(env)
    grant_role(env, "writer", "report_viewer")
    _, finance = codes(env)
    token = pats["writer"]
    read = ok(tool(env, token, "code_get", kind="model", code=finance))
    saved = ok(
        tool(
            env,
            token,
            "code_save",
            kind="model",
            code=finance,
            ops=[{"op": "replace", "path": "/name", "value": "改名"}],
            base=read["base"],
        )
    )
    assert saved["saved_to"] == "stash"
    assert "models.edit" in failed(tool(env, token, "code_apply_check", kind="model", code=finance))
    refused = tool(env, token, "code_apply", kind="model", code=finance, check_id="x" * 16)
    assert "models.edit" in failed(refused)


def test_login_tokens_never_see_or_call_the_write_tools(env: Env, pats) -> None:

    live_ready(env)
    names = {t["name"] for t in rpc(env, login(env), "tools/list")["tools"]}
    assert "code_get" in names and not names & mcp_write.NAMES
    with_pat = {t["name"] for t in rpc(env, pats["owner"], "tools/list")["tools"]}
    assert with_pat >= mcp_write.NAMES
    listed = {t["name"]: t for t in rpc(env, pats["owner"], "tools/list")["tools"]}
    assert listed["code_apply"]["annotations"]["destructiveHint"] is True
    assert listed["code_save"]["annotations"]["readOnlyHint"] is False
    assert listed["code_apply_status"]["annotations"]["readOnlyHint"] is True
    _, finance = codes(env)
    read = ok(tool(env, login(env), "code_get", kind="model", code=finance))
    refused = tool(
        env, login(env), "code_save", kind="model", code=finance, ops=[], base=read["base"]
    )
    assert "propose_edit" in failed(refused)
    with env.factory() as session:
        assert session.scalar(select(CodeStash).where(CodeStash.code == finance)) is None


def test_a_stash_left_behind_an_apply_says_it_is_stale_and_can_be_redone_on_live(
    env: Env, pats
) -> None:

    live_ready(env)
    _, finance = codes(env)
    token = pats["owner"]

    def add(name: str) -> list[dict]:
        return [
            {
                "op": "add",
                "path": "/native/cubes/0/measures/-",
                "value": {"name": name, "type": "count"},
            }
        ]

    read = ok(tool(env, token, "code_get", kind="model", code=finance))
    ok(tool(env, token, "code_save", kind="model", code=finance, ops=add("n2"), base=read["base"]))
    checked = ok(tool(env, token, "code_apply_check", kind="model", code=finance))
    applied = ok(
        tool(env, token, "code_apply", kind="model", code=finance, check_id=checked["check_id"])
    )
    mine = ok(tool(env, token, "code_get", kind="model", code=finance, change="stash"))
    assert "stale" not in mine
    ok(
        tool(
            env,
            token,
            "code_save",
            kind="model",
            code=finance,
            ops=add("n3"),
            base=mine["base"],
            revision=mine["revision"],
        )
    )
    assert run(env, applied["deployment_id"]).status == "succeeded"
    assert "n2" in measures(env)

    stale = ok(tool(env, token, "code_get", kind="model", code=finance, change="stash"))
    assert stale["stale"] is True and f"revision={stale['revision']}" in stale["note"]
    assert "older live version" in failed(
        tool(env, token, "code_apply_check", kind="model", code=finance)
    )

    more = ok(
        tool(
            env,
            token,
            "code_save",
            kind="model",
            code=finance,
            ops=add("n4"),
            base=stale["base"],
            revision=stale["revision"],
        )
    )
    assert more["stale"] is True and f"revision={more['revision']}" in more["note"]
    stale = more

    live = ok(tool(env, token, "code_get", kind="model", code=finance))
    redone = ok(
        tool(
            env,
            token,
            "code_save",
            kind="model",
            code=finance,
            ops=add("n3"),
            base=live["base"],
            revision=stale["revision"],
        )
    )
    assert redone["saved_to"] == "stash" and redone["base"] == live["base"]
    assert ok(tool(env, token, "code_apply_check", kind="model", code=finance))["blockers"] == []


def test_masked_secrets_and_stale_bases_are_refused(env: Env, pats) -> None:
    live_ready(env)
    _, finance = codes(env)
    token = pats["owner"]
    read = ok(tool(env, token, "code_get", kind="model", code=finance))
    masked = changed_model(env) | {"description": MASK}
    refused = tool(
        env, token, "code_save", kind="model", code=finance, definition=masked, base=read["base"]
    )
    assert "still contains the mask" in failed(refused)
    stale = {path: "0" * 40 for path in read["base"]}
    refused = tool(
        env,
        token,
        "code_save",
        kind="model",
        code=finance,
        definition=changed_model(env),
        base=stale,
    )
    assert "base does not match" in failed(refused)
    with env.factory() as session:
        assert session.scalar(select(CodeStash).where(CodeStash.code == finance)) is None

    assert "code_save first" in failed(
        tool(env, token, "code_apply_check", kind="model", code=finance)
    )
    assert model_item(env)["base"] == read["base"]
    assert current(env, finance, "model")["definition"]["name"] != MASK


def _save_report(e: Env, token: str, code: str, name: str) -> dict[str, Any]:
    read = ok(tool(e, token, "code_get", kind="chart", code=code))
    return ok(
        tool(
            e,
            token,
            "code_save",
            kind="chart",
            code=code,
            definition=named(e, name),
            name=name,
            base=read["base"],
        )
    )


def test_a_stale_draft_copy_never_reverts_someone_elses_live_change(env: Env, pats) -> None:

    live_ready(env)
    token = pats["owner"]
    _save_report(env, token, "alpha", "甲·草稿")
    theirs = apply(env, [save_item(env, "alpha", "甲·别人线上改的")], user="maint")
    assert theirs.status_code == 200 and theirs.json()["state"] == "applied", theirs.text
    refused = tool(env, token, "code_apply", kind="chart", code="alpha")
    assert "behind the live version" in failed(refused)
    assert entry(env, "alpha").name == "甲·别人线上改的", "别人的改动还在"

    other = apply(env, [save_item(env, "gamma", "丙·别人线上改的")], user="maint")
    assert other.status_code == 200 and other.json()["state"] == "applied", other.text
    read = ok(tool(env, token, "code_get", kind="chart", code="gamma"))
    refused = tool(
        env,
        token,
        "code_save",
        kind="chart",
        code="gamma",
        definition=named(env, "丙·我的"),
        name="丙·我的",
        base=read["base"],
    )
    assert "behind the live version" in failed(refused)


def test_applying_again_after_a_revert_really_applies(env: Env, pats) -> None:

    live_ready(env)
    token = pats["owner"]
    _save_report(env, token, "alpha", "甲·一")
    first = ok(tool(env, token, "code_apply", kind="chart", code="alpha"))
    assert first["state"] == "applied" and entry(env, "alpha").name == "甲·一"
    reverted = env.ok("POST", f"/applies/{first['id']}/revert", json={"discard_draft": False})
    assert reverted, reverted
    assert entry(env, "alpha").name != "甲·一"
    _save_report(env, token, "alpha", "甲·一")
    second = ok(tool(env, token, "code_apply", kind="chart", code="alpha"))
    assert second["id"] != first["id"] and second["state"] == "applied", second
    assert entry(env, "alpha").name == "甲·一"


@pytest.mark.parametrize("marker", [{"X-Shuzi-Via": "assistant"}, {"X-Shuzi-Space": "any-space"}])
def test_the_assistant_never_gets_write_tools_even_with_a_pat(env: Env, pats, marker) -> None:

    live_ready(env)
    token = pats["owner"]
    names = {t["name"] for t in rpc(env, token, "tools/list", headers=marker)["tools"]}
    assert "code_get" in names and not names & mcp_write.NAMES
    _, finance = codes(env)
    body = {"name": "code_save", "arguments": {"kind": "model", "code": finance, "base": {}}}
    refused = rpc(env, token, "tools/call", body, headers=marker)
    assert "propose_edit" in failed(refused)
    with env.factory() as session:
        assert session.scalar(select(CodeStash).where(CodeStash.code == finance)) is None


def test_the_client_name_cannot_forge_commit_trailers() -> None:
    session = SimpleNamespace(
        info={mcp_write.VIA: {"client": "坏客户端\n\nAI-Assisted: 伪造\x00" + "x" * 300}}
    )
    [line] = mcp_write._trailer(session)  # type: ignore[arg-type]
    assert "\n" not in line and "\x00" not in line and len(line) <= 100
    assert line.startswith("MCP-Client: 坏客户端 AI-Assisted: 伪造")


@pytest.mark.parametrize(
    ("ops", "expected"),
    [
        (
            [{"op": "add", "path": "/a/-", "value": 3}],
            {"a": [1, 2, 3], "s": "select x", "k": "secret"},
        ),
        (
            [{"op": "add", "path": "/a/0", "value": 0}],
            {"a": [0, 1, 2], "s": "select x", "k": "secret"},
        ),
        ([{"op": "remove", "path": "/a/1"}], {"a": [1], "s": "select x", "k": "secret"}),
        ([{"op": "replace", "path": "/s", "value": "y"}], {"a": [1, 2], "s": "y", "k": "secret"}),
        (
            [{"op": "replace_text", "path": "/s", "old": "x", "new": "$1 z"}],
            {"a": [1, 2], "s": "select $1 z", "k": "secret"},
        ),
        (
            [{"op": "add", "path": "/n~1m", "value": 1}],
            {"a": [1, 2], "s": "select x", "k": "secret", "n/m": 1},
        ),
    ],
)
def test_ops_apply_onto_the_real_definition(ops, expected) -> None:
    source = {"a": [1, 2], "s": "select x", "k": "secret"}
    assert mcp_write.apply_ops(source, ops) == expected
    assert source == {"a": [1, 2], "s": "select x", "k": "secret"}, "入参不变"


@pytest.mark.parametrize(
    ("ops", "says"),
    [
        ([{"op": "remove", "path": "/nope"}], "does not exist"),
        ([{"op": "replace_text", "path": "/s", "old": "zzz", "new": "y"}], "not found"),
        ([{"op": "replace_text", "path": "/s", "old": "e", "new": "y"}], "more than once"),
        ([{"op": "add", "path": "/__proto__/x", "value": 1}], "forbidden key"),
        ([{"op": "move", "path": "/s"}], "op must be"),
        ([{"op": "remove", "path": "/a/01"}], "Invalid index"),
        ([{"op": "remove", "path": "/a/²"}], "Invalid index"),
        ([{"op": "remove", "path": "/a/²/x"}], "does not exist"),
        ([], "ops is empty"),
    ],
)
def test_ops_that_cannot_apply_say_why(ops, says) -> None:
    from contracts.errors import InvalidRequestError

    with pytest.raises(InvalidRequestError, match=says):
        mcp_write.apply_ops({"a": [1, 2], "s": "select e e"}, ops)


def _record(**extra: Any) -> Any:
    from datetime import datetime, timezone

    from contracts.code import CodeApplyAhead, CodeApplyProgress, CodeApplyRecord

    return CodeApplyRecord(
        id="a1",
        state="queued",
        base_commit="0" * 40,
        resources=[],
        created_by="u-123",
        created_by_name="钟某",
        approved_by="maint",
        created_at=datetime.now(timezone.utc),
        progress=CodeApplyProgress(
            stage="waiting",
            ahead=[
                CodeApplyAhead(type="apply", id="a0", title="改模型", created_by_name="李某"),
                CodeApplyAhead(type="apply", id="a9", title="改报表", created_by_name="owner"),
            ],
            ahead_total=2,
        ),
        request={"items": [{"definition": {"password": "hunter2xyz123"}}]},
        **extra,
    )


def test_apply_records_drop_people_and_mask_the_request(env: Env, pats) -> None:

    with env.factory() as session:
        out = mcp_write._public_apply(session, _record(), tenant_id="default")
    text_ = json.dumps(out, ensure_ascii=False)
    for leaked in ("u-123", "钟某", "maint", "李某", "hunter2xyz123"):
        assert leaked not in text_, leaked
    assert not PEOPLE & set(out)
    assert out["progress"]["ahead"] == [
        {"type": "apply", "id": "a0", "title": "改模型"},
        {"type": "apply", "id": "a9", "title": "改报表"},
    ]
    assert out["progress"]["ahead_total"] == 2
    assert out["request"]["items"][0]["definition"]["password"] == MASK


def test_apply_records_give_names_but_never_ids_when_people_info_is_on(
    env: Env, pats, people_on
) -> None:

    with env.factory() as session:
        session.info[PEOPLE_INFO] = True
        out = mcp_write._public_apply(session, _record(), tenant_id="default")
    assert not IDS & set(out), "用户编号无论开关都不给"
    assert out["created_by_name"] == "钟某"
    assert out["approved_by_name"] == NAMES["maint"], "审批人只有编号：查出姓名再给"
    assert out["progress"]["ahead"] == [
        {"type": "apply", "id": "a0", "title": "改模型", "created_by_name": "李某"},
        {"type": "apply", "id": "a9", "title": "改报表"},
    ]
    text_ = json.dumps(out, ensure_ascii=False)
    assert "u-123" not in text_ and '"maint"' not in text_ and "hunter2xyz123" not in text_

    with env.factory() as session:
        session.info[PEOPLE_INFO] = True
        out = mcp_write._public_apply(
            session, _record().model_copy(update={"created_by_name": "u-123"}), tenant_id="default"
        )
    assert "created_by_name" not in out


def test_people_info_switch_reaches_code_apply_through_the_route(env: Env, pats, people_on) -> None:

    live_ready(env)
    protect(env)
    token = pats["writer"]
    read = ok(tool(env, token, "code_get", kind="chart", code="alpha"))
    ok(
        tool(
            env,
            token,
            "code_save",
            kind="chart",
            code="alpha",
            definition=named(env, "甲·开关"),
            name="甲·开关",
            base=read["base"],
        )
    )
    pending = ok(tool(env, token, "code_apply", kind="chart", code="alpha"))
    assert pending["state"] == "pending_review", pending
    assert not IDS & set(pending)
    assert pending["created_by_name"] == NAMES["writer"]
    env.ok("POST", f"/applies/{pending['id']}/approve", "maint", json={})
    status = ok(tool(env, token, "code_apply_status", apply_id=pending["id"]))
    assert status["state"] == "approved", status
    assert not IDS & set(status)
    assert status["approved_by_name"] == NAMES["maint"]
    assert '"writer"' not in json.dumps(status) and '"maint"' not in json.dumps(status)


TABLE_WITH_OWNER = (
    "name: 原始订单\nowner: u-boss-42\nprimary_key:\n- id\ncolumns:\n"
    "  id:\n    type: string\n    nullable: false\n"
)


def test_code_get_hides_the_table_owner_and_a_full_write_back_keeps_it(env: Env, pats) -> None:

    token = pats["owner"]
    draft = env.ok("POST", "/draft", "owner")["id"]
    env.write(draft, "raw/table.yaml", TABLE_WITH_OWNER, "owner")
    read = ok(tool(env, token, "code_get", kind="table", code="raw", change="draft"))
    assert "owner_id" not in read["definition"] and "u-boss-42" not in json.dumps(read)
    saved = ok(
        tool(
            env,
            token,
            "code_save",
            kind="table",
            code="raw",
            definition=read["definition"] | {"name": "原始订单表", "owner_id": "intruder"},
            base=read["base"],
        )
    )
    assert saved["saved_to"] == "draft", saved
    text_ = env.ok("GET", "/file", params={"path": "raw/table.yaml", "change": draft})["content"]
    assert "原始订单表" in text_ and "owner: u-boss-42" in text_ and "intruder" not in text_

    env.write(draft, "raw2/table.yaml", TABLE_WITH_OWNER.replace("owner: u-boss-42\n", ""), "owner")
    read = ok(tool(env, token, "code_get", kind="table", code="raw2", change="draft"))
    ok(
        tool(
            env,
            token,
            "code_save",
            kind="table",
            code="raw2",
            definition=read["definition"] | {"owner_id": "intruder"},
            base=read["base"],
        )
    )
    text_ = env.ok("GET", "/file", params={"path": "raw2/table.yaml", "change": draft})["content"]
    assert "intruder" not in text_


def test_code_get_gives_the_table_owner_name_when_people_info_is_on(
    env: Env, pats, people_on
) -> None:

    token = pats["owner"]
    draft = env.ok("POST", "/draft", "owner")["id"]
    env.write(draft, "raw/table.yaml", TABLE_WITH_OWNER, "owner")
    read = ok(tool(env, token, "code_get", kind="table", code="raw", change="draft"))
    assert read["definition"]["owner_name"] == NAMES["u-boss-42"]
    assert "owner_id" not in read["definition"] and "u-boss-42" not in json.dumps(read)
    ok(
        tool(
            env,
            token,
            "code_save",
            kind="table",
            code="raw",
            definition=read["definition"] | {"name": "原始订单表"},
            base=read["base"],
        )
    )
    text_ = env.ok("GET", "/file", params={"path": "raw/table.yaml", "change": draft})["content"]
    assert "原始订单表" in text_ and "owner: u-boss-42" in text_ and "owner_name" not in text_


@pytest.mark.parametrize("kind", ["model", "dataset", "workflow", "table"])
def test_a_view_only_member_mistyping_a_code_gets_not_found(env: Env, pats, kind: str) -> None:

    text_ = failed(tool(env, pats["reader"], "code_get", kind=kind, code="no_such_code_x"))
    assert text_.startswith(f"No {kind} with code 'no_such_code_x'."), text_
    assert "code_list" in text_ and "code.edit" not in text_, text_
    assert "stash" not in text_ and "unapplied" not in text_, text_


def test_a_new_table_saved_through_mcp_ignores_the_owner(env: Env, pats) -> None:

    token = pats["owner"]
    code = f"mcp_new_{uuid.uuid4().hex[:6]}"
    definition = {
        "id": code,
        "name": "新表",
        "owner_id": "intruder",
        "owner_name": "冒名",
        "primary_key": ["id"],
        "columns": [{"column": "id", "type": "string", "nullable": False}],
    }
    saved = ok(
        tool(env, token, "code_save", kind="table", code=code, definition=definition, base={})
    )
    if saved["saved_to"] == "stash":
        stored = env.ok("GET", f"/stash/table/{code}")["definition"]
        assert stored.get("owner_id") is None and "owner_name" not in stored, stored

        missing = failed(tool(env, token, "code_get", kind="table", code=code))
        assert 'change="stash"' in missing, missing
        assert ok(tool(env, token, "code_get", kind="table", code=code, change="stash"))

        other = failed(tool(env, pats["reader"], "code_get", kind="table", code=code))
        assert other.startswith(f"No table with code {code!r}."), other
        assert "stash" not in other and "unapplied" not in other, other
    else:
        draft = env.ok("POST", "/draft", "owner")["id"]
        text_ = env.ok("GET", "/file", params={"path": f"{code}/table.yaml", "change": draft})[
            "content"
        ]
        assert "intruder" not in text_ and "冒名" not in text_, text_


def test_a_new_dataset_saved_through_mcp_without_id_gets_its_code_as_id(
    env: Env, pats, monkeypatch
) -> None:

    from modules.codebase import mcp_write

    monkeypatch.setattr(mcp_write, "_target", lambda *_a: "stash")
    token = pats["owner"]
    code = f"mcp_ds_{uuid.uuid4().hex[:6]}"
    saved = ok(
        tool(
            env,
            token,
            "code_save",
            kind="dataset",
            code=code,
            definition={"name": "新数据集", "tables": []},
            base={},
        )
    )
    assert saved["saved_to"] == "stash", saved
    assert env.ok("GET", f"/stash/dataset/{code}")["definition"]["id"] == code


@pytest.mark.parametrize("switch", ["off", "on"])
def test_code_get_does_not_read_codeowners(env: Env, pats, switch, request) -> None:

    if switch == "on":
        request.getfixturevalue("people_on")
    token = pats["owner"]
    draft = env.ok("POST", "/draft", "owner")["id"]
    env.write(draft, "CODEOWNERS", "模型/ user:u-boss-42\n", "owner")
    for path in ("CODEOWNERS", "sub/CODEOWNERS"):
        message = failed(tool(env, token, "code_get", kind="doc", code=path, change="draft"))
        assert f"No file {path} in the repository" in message, message
        assert "u-boss-42" not in message


def test_code_save_with_an_empty_definition_says_the_argument_was_probably_dropped(
    env: Env, pats
) -> None:
    message = failed(
        tool(env, pats["owner"], "code_save", kind="model", code="m_empty", definition={}, base={})
    )
    assert "empty" in message and "dropped" in message
