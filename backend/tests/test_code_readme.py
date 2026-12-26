# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest

from modules.codebase import readme
from modules.codebase.codecs import report_id
from tests.test_code_agents import deploy_main, put
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

APP = {"报表/月报/dataapp.yaml": "name: 月报\n", "报表/月报/index.html": "<html></html>\n"}


def get(e: Env, user: str = "reader"):
    return e.call("GET", "/readme", user)


def test_readme_reads_the_deployed_commit_not_main(env: Env) -> None:
    put(env, {"README.md": "线上那版"})
    commit = deploy_main(env)
    put(env, {"README.md": "主线改了还没部署"})
    body = get(env).json()
    assert body == {"commit": commit, "content": "线上那版", "truncated": False}


def test_readme_resolves_report_links_and_drops_unknown_ones(env: Env) -> None:
    put(
        env,
        APP
        | {
            "README.md": "[月报](report:dataapp/月报) [没有](report:chart/nope) "
            "[外链](https://example.com)"
        },
    )
    deploy_main(env)
    expected = (
        f"[月报](/reports?file={report_id(env.sid, 'dataapp', '月报')}) 没有 "
        "[外链](https://example.com)"
    )
    assert get(env).json()["content"] == expected


def test_readme_is_empty_when_nothing_is_deployed(env: Env) -> None:
    put(env, {"README.md": "还没部署"})
    assert get(env).json() == {"commit": None, "content": "", "truncated": False}


def test_readme_is_empty_when_the_deployed_commit_has_none(env: Env) -> None:
    put(env, APP)
    commit = deploy_main(env)
    assert get(env).json() == {"commit": commit, "content": "", "truncated": False}


def test_readme_requires_repo_view(env: Env) -> None:
    put(env, {"README.md": "x"})
    deploy_main(env)
    assert get(env, "outsider").status_code == 403


def test_readme_is_truncated_at_8000_chars(env: Env) -> None:
    put(env, {"README.md": "说" * (readme.FILE_LIMIT + 10)})
    deploy_main(env)
    body = get(env).json()
    assert body["truncated"] is True
    assert len(body["content"]) <= readme.FILE_LIMIT + 40


def test_resolve_links_keeps_other_links() -> None:
    reports = {("dashboard", "总览"): "id-1"}
    text = "[总览](report:dashboard/总览) [坏](report:dashboard/没有) [文档](/docs) ![图](a.png)"
    assert readme.resolve_links(text, reports) == (
        "[总览](/reports?file=id-1) 坏 [文档](/docs) ![图](a.png)"
    )
