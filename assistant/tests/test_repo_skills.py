from __future__ import annotations

import httpx
import pytest

from shuzi_assistant import repo_skills
from tests.support.scripted_model import Script
from tests.support.servers import serve
from tests.support.stub_mcp import make_app
from tests.test_branches import submit
from tests.test_chat import build_app, new_session, post, stored
from tests.test_skills import BASE, auth, create, instructions, tool_result

SPACE = "s1"
COMMIT = "abcdef1" + "0" * 33
REPO = {
    "path": "skills/rent-roll.md",
    "name": "rent-roll",
    "description": "租金台账怎么核对",
    "text": "先按租约编号对一遍，再看免租期。",
    "truncated": False,
}


def skills_stub(calls: list, status: int = 200, skills: list | None = None):
    def handle(request: httpx.Request) -> httpx.Response | None:
        if request.url.path != f"/api/v1/spaces/{SPACE}/code/skills":
            return None
        calls.append(request.url.path)
        if status != 200:
            return httpx.Response(status, json={"error": {"message": "不行"}})
        return httpx.Response(200, json={"commit": COMMIT, "skills": skills or [REPO]})

    return handle


def test_from_platform_keeps_only_well_formed_skills():
    found, commit = repo_skills.from_platform(
        {
            "commit": COMMIT,
            "skills": [
                REPO,
                {**REPO, "path": "skills/dup.md"},
                {**REPO, "name": "Bad Name"},
                {**REPO, "name": "no-desc", "description": " "},
                {
                    **REPO,
                    "name": "whole-file",
                    "text": "---\nname: whole-file\ndescription: d\n---\n整份文件的正文",
                },  # fmt: skip
                "not-a-dict",
            ],
        }
    )
    assert commit == COMMIT
    assert found == [
        ("rent-roll", "租金台账怎么核对", "先按租约编号对一遍，再看免租期。"),
        ("whole-file", "租金台账怎么核对", "整份文件的正文"),
    ]
    assert repo_skills.from_platform(None) == ([], None)
    assert repo_skills.from_platform({"skills": "x"}) == ([], None)


def test_merge_order_tenant_then_repo_then_personal():
    tenant = [("a", "租户", "t")]
    repo = [("a", "仓库", "r"), ("b", "仓库", "r")]
    personal = [("b", "个人", "p"), ("c", "个人", "p")]
    merged = repo_skills.merge(tenant, repo, personal)
    assert merged == [("a", "租户", "t"), ("b", "仓库", "r"), ("c", "个人", "p")]


@pytest.fixture
def mcp(clean_database):
    with serve(make_app([])) as url:
        yield url


@pytest.mark.integration
def test_repo_skills_join_the_catalog_and_load_skill_reads_them(mcp):
    calls: list = []
    sid = new_session(space_id=SPACE)
    script = Script(("tool", "load_skill", {"name": "rent-roll"}), ("text", "好"))
    with build_app(script, mcp, platform_override=skills_stub(calls)) as client:
        assert post(client, submit(sid, "租金台账怎么核对")[0]).status_code == 200
    assert calls
    assert "rent-roll" in instructions(script, 0)
    assert "先按租约编号对一遍" in tool_result(script, "load_skill")
    assert "先按租约编号对一遍" not in instructions(script, 0)
    messages, _, _ = stored(sid)
    versions = {m.prompt_version for m in messages if m.role == "assistant"}
    assert versions and all(v.endswith(".sabcdef1") for v in versions), versions


@pytest.mark.integration
def test_tenant_skill_wins_a_name_clash(mcp):
    sid = new_session(space_id=SPACE)
    clash = {**REPO, "name": "valuation-glossary", "text": "仓库里的另一份"}
    script = Script(("tool", "load_skill", {"name": "valuation-glossary"}), ("text", "好"))
    with build_app(script, mcp, platform_override=skills_stub([], skills=[clash])) as client:
        made = create(client).json()
        client.patch(f"{BASE}/{made['id']}", json={"enabled": True}, headers=auth("tok-admin"))
        post(client, submit(sid, "估值是什么")[0])
    assert "账面价值是账上的价值" in tool_result(script, "load_skill")
    assert "仓库里的另一份" not in tool_result(script, "load_skill")
    messages, _, _ = stored(sid)
    versions = {m.prompt_version for m in messages if m.role == "assistant"}
    assert versions and not any(".s" in v for v in versions), "被盖掉了就不算用上"


@pytest.mark.integration
@pytest.mark.parametrize("status", [404, 403, 500])
def test_unreadable_repo_skills_are_skipped(mcp, status):
    sid = new_session(space_id=SPACE)
    script = Script(("text", "好"))
    with build_app(script, mcp, platform_override=skills_stub([], status=status)) as client:
        assert post(client, submit(sid, "你好")[0]).status_code == 200
    assert "rent-roll" not in instructions(script, 0)


@pytest.mark.integration
def test_sessions_without_a_space_do_not_ask(mcp):
    calls: list = []
    with build_app(Script(("text", "好")), mcp, platform_override=skills_stub(calls)) as client:
        post(client, submit(new_session(), "你好")[0])
    assert calls == []
