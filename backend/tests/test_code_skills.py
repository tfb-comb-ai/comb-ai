# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest

from modules.codebase import skills
from tests.test_code_agents import deploy_main, put
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

SKILL = """---
name: 月报口径
description: 写月报时用：金额含税，按自然月
---

# 月报

先查本月，再和上月比。
"""


def get(e: Env, user: str = "reader"):
    return e.call("POST", "/skills", user)


def test_lists_both_layouts_with_frontmatter_and_exact_shape(env: Env) -> None:
    put(
        env,
        {
            "skills/monthly.md": SKILL,
            "skills/归因/SKILL.md": "没有 frontmatter 的正文",
            "skills/归因/附件.md": "技能目录里的附件不是技能",
            "skills/a/b/SKILL.md": "太深，不算",
            "docs/skills.md": "不在 skills/ 下，不算",
        },
    )
    commit = deploy_main(env)
    got = get(env)
    assert got.status_code == 200, got.text
    assert got.json() == {
        "commit": commit,
        "skills": [
            {
                "path": "skills/monthly.md",
                "name": "月报口径",
                "description": "写月报时用：金额含税，按自然月",
                "text": "# 月报\n\n先查本月，再和上月比。",
                "truncated": False,
            },
            {
                "path": "skills/归因/SKILL.md",
                "name": "归因",
                "description": "",
                "text": "没有 frontmatter 的正文",
                "truncated": False,
            },
        ],
    }

    first = got.json()["skills"][0]["text"]
    assert "---" not in first and "description:" not in first


def test_reads_the_deployed_commit_not_main(env: Env) -> None:
    put(env, {"skills/x.md": "线上那版"})
    deploy_main(env)
    put(env, {"skills/x.md": "主线改了还没部署"})
    assert get(env).json()["skills"][0]["text"] == "线上那版"


def test_nothing_deployed_is_empty(env: Env) -> None:
    put(env, {"skills/x.md": "还没部署"})
    got = get(env)
    assert got.status_code == 200 and got.json() == {"commit": None, "skills": []}


def test_no_repo_reader_gets_403(env: Env) -> None:
    put(env, {"skills/x.md": "x"})
    deploy_main(env)
    assert get(env, "outsider").status_code == 403


def test_other_tenant_cannot_read_space_skills(env: Env) -> None:
    put(env, {"skills/x.md": "本租户的技能"})
    deploy_main(env)
    response = env.client.post(
        f"/api/v1/spaces/{env.sid}/code/skills", headers=env.auth("reader", other_tenant=True)
    )
    assert response.status_code in (403, 404) and "本租户的技能" not in response.text


def test_limits_per_file_total_and_count(env: Env) -> None:
    files = {
        f"skills/s{i:02d}.md": "字" * (skills.FILE_LIMIT + 5) for i in range(skills.MAX_SKILLS + 3)
    }
    put(env, files)
    deploy_main(env)
    body = get(env).json()["skills"]
    assert len(body) == skills.MAX_SKILLS
    assert all(s["truncated"] for s in body)
    assert all(len(s["text"]) <= skills.FILE_LIMIT for s in body)
    assert sum(len(s["text"]) for s in body) == skills.TOTAL_LIMIT

    assert body[-1]["name"] == f"s{skills.MAX_SKILLS - 1:02d}" and body[-1]["text"] == ""


def test_broken_frontmatter_is_just_text() -> None:
    name, description, text = skills.parse("skills/x.md", "---\nname: [坏\n---\n正文")
    assert (name, description) == ("x", "")
    assert text.startswith("---")


def test_skill_paths() -> None:
    assert skills.is_skill_path("skills/a.md")
    assert skills.is_skill_path("skills/a/SKILL.md")
    assert not skills.is_skill_path("skills/a/b.md")
    assert not skills.is_skill_path("skills/a.txt")
    assert not skills.is_skill_path("x/skills/a.md")
