# ruff: noqa: F811  pytest


from __future__ import annotations

import pytest
from sqlalchemy import select

from db.code_models import CodeRef, CodeRepo
from modules.codebase import agents, deploy
from modules.codebase.service import MAIN
from tests.test_code_repository import Env, env  # noqa: F401  pytest

pytestmark = pytest.mark.integration

MODEL = "name: 演示\n"
DATASET = "name: 销售\ntables: []\n"


def put(env: Env, files: dict[str, str]) -> None:
    change = env.change("maint", "写项目说明")
    for path, text in files.items():
        env.write(change, path, text, "maint")
    env.ship(change, "maint")


def deploy_main(e: Env) -> str:

    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == e.sid))
        main = session.scalar(
            select(CodeRef.commit_sha).where(CodeRef.repo_id == repo.id, CodeRef.name == MAIN)
        )
        deploy.ensure_environment(session, repo).deployed_commit = main
        return main


def chain(e: Env, user: str = "reader", **body):
    return e.call("POST", "/agents", user, json={"objects": [], "directories": [], **body})


def test_chain_runs_from_the_root_to_the_objects_directory(env: Env) -> None:
    put(
        env,
        {
            "AGENTS.md": "全局口径：金额含税",
            "模型/AGENTS.md": "模型口径：毛利 = 收入 - 成本",
            "模型/demo/model.yaml": MODEL,
            "别的/AGENTS.md": "不在这条链上",
        },
    )
    commit = deploy_main(env)
    got = chain(env, objects=[{"kind": "model", "code": "demo"}])
    assert got.status_code == 200, got.text
    body = got.json()
    assert body["commit"] == commit and body["truncated"] is False
    assert [f["path"] for f in body["files"]] == ["AGENTS.md", "模型/AGENTS.md"]
    assert body["files"][1]["content"] == "模型口径：毛利 = 收入 - 成本"
    assert all(len(f["blob"]) >= 40 for f in body["files"])

    only_root = chain(env, objects=[{"kind": "model", "code": "nope"}]).json()
    assert [f["path"] for f in only_root["files"]] == ["AGENTS.md"]
    by_dir = chain(env, directories=["别的"]).json()
    assert [f["path"] for f in by_dir["files"]] == ["AGENTS.md", "别的/AGENTS.md"]


def test_reads_the_deployed_commit_not_main(env: Env) -> None:
    put(env, {"AGENTS.md": "线上那版"})
    deploy_main(env)
    put(env, {"AGENTS.md": "主线改了还没部署"})
    assert chain(env).json()["files"][0]["content"] == "线上那版"


def test_nothing_deployed_is_empty_not_an_error(env: Env) -> None:
    put(env, {"AGENTS.md": "还没部署"})
    got = chain(env)
    assert got.status_code == 200 and got.json() == {
        "commit": None,
        "files": [],
        "truncated": False,
    }


def test_no_repo_reader_gets_403(env: Env) -> None:
    put(env, {"AGENTS.md": "x"})
    deploy_main(env)
    assert chain(env, "outsider").status_code == 403


def test_other_tenant_cannot_read_project_notes(env: Env) -> None:
    put(env, {"AGENTS.md": "本租户的口径"})
    deploy_main(env)
    response = env.client.post(
        f"/api/v1/spaces/{env.sid}/code/agents",
        headers=env.auth("reader", other_tenant=True),
        json={"objects": [], "directories": []},
    )
    assert response.status_code in (403, 404) and "本租户的口径" not in response.text


def test_big_files_are_truncated_and_the_total_is_capped(env: Env) -> None:
    files = {"AGENTS.md": "根" * (agents.FILE_LIMIT + 10)}
    for name in ("a", "a/b", "a/b/c"):
        files[f"{name}/AGENTS.md"] = name[-1] * (agents.FILE_LIMIT - 1)
    put(env, files)
    deploy_main(env)
    body = chain(env, directories=["a/b/c"]).json()
    root = body["files"][0]
    assert root["truncated"] and len(root["content"]) <= agents.FILE_LIMIT + 40
    assert sum(len(f["content"]) for f in body["files"]) <= agents.TOTAL_LIMIT + 40
    assert body["truncated"] is True, "合计超了：后面的不给，并标明"


def test_chain_dirs_puts_the_root_first() -> None:
    assert agents.chain_dirs("") == [""]
    assert agents.chain_dirs("a/b") == ["", "a", "a/b"]
