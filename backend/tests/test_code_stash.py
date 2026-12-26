from __future__ import annotations

import threading

import pytest
from sqlalchemy import func, select

from db.code_models import CodeRepo, CodeStash
from tests.test_code_apply_model import (
    apply_model,
    changed_model,
    live_ready,
    model_item,
    record_of,
)
from tests.test_code_apply_model import env as deploy_env  # noqa: F401  pytest
from tests.test_code_deploy import codes, run, ship
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
    env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration

PATH = "/stash/model/finance"


def put(e: Env, body: dict, user: str = "owner", path: str = PATH):
    return e.call("PUT", path, user, json=body)


def test_only_i_can_read_my_stash_and_tabs_do_not_overwrite_each_other(env: Env) -> None:  # noqa: F811
    env.ok("GET", "")
    first = put(env, {"definition": {"name": "一"}, "base": {"model.yaml": "b1"}})
    assert first.status_code == 200, first.text
    one = first.json()["revision"]
    assert first.json()["base"] == {"model.yaml": "b1"}
    assert env.ok("GET", PATH)["definition"] == {"name": "一"}
    assert env.ok("GET", PATH, "writer") is None, "别人读不到我的暂存"
    assert env.call("GET", PATH, "reader").status_code == 403, "只能看的人没有暂存"

    for stale in (None, one - 1):
        conflict = put(env, {"definition": {"name": "别处"}, "expected_revision": stale})
        assert conflict.status_code == 409, conflict.text
        error = conflict.json()["error"]
        assert error["code"] == "STASH_CONFLICT"
        assert error["params"]["stash"]["definition"] == {"name": "一"}
    second = put(env, {"definition": {"name": "二"}, "expected_revision": one}).json()
    assert second["revision"] > one
    assert put(env, {"definition": {"name": "三"}, "expected_revision": one}).status_code == 409
    assert env.ok("GET", PATH)["definition"] == {"name": "二"}

    assert env.call("DELETE", PATH).status_code == 204
    assert env.ok("GET", PATH) is None


def test_two_tabs_writing_at_once_one_wins(env: Env) -> None:  # noqa: F811
    env.ok("GET", "")
    start = put(env, {"definition": {"name": "起点"}}).json()["revision"]
    gate = threading.Barrier(2)
    codes_: list[int] = []

    def write(name: str) -> None:
        gate.wait(timeout=30)
        body = {"definition": {"name": name}, "expected_revision": start}
        codes_.append(put(env, body).status_code)

    workers = [threading.Thread(target=write, args=(n,)) for n in ("甲", "乙")]
    for w in workers:
        w.start()
    for w in workers:
        w.join(timeout=60)
    assert sorted(codes_) == [200, 409], codes_
    assert env.ok("GET", PATH)["revision"] > start


def test_a_revision_from_a_deleted_stash_never_matches_a_new_one(
    env: Env,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    import secrets

    starts, real = iter([1000, 5000]), secrets.randbelow
    monkeypatch.setattr(secrets, "randbelow", lambda n: next(starts) if n == 2**30 else real(n))
    env.ok("GET", "")
    held = [put(env, {"definition": {"name": "起点"}}).json()["revision"]]
    for n in range(3):
        body = {"definition": {"name": f"改{n}"}, "expected_revision": held[-1]}
        held.append(put(env, body).json()["revision"])
    assert env.call("DELETE", PATH).status_code == 204
    mine = put(env, {"definition": {"name": "A 接着改"}}).json()["revision"]
    for _ in range(3):
        body = {"definition": {"name": "A 接着改"}, "expected_revision": mine}
        mine = put(env, body).json()["revision"]
    for stale in held:
        refused = put(env, {"definition": {"name": "B"}, "expected_revision": stale})
        assert refused.status_code == 409, (stale, mine)
    assert env.ok("GET", PATH)["definition"] == {"name": "A 接着改"}


def test_limits_and_kinds(env: Env) -> None:  # noqa: F811
    env.ok("GET", "")
    big = put(env, {"definition": {"x": "a" * (2 * 1024 * 1024)}})
    assert big.status_code == 400 and "2 MB" in big.text
    assert env.ok("GET", PATH) is None
    assert put(env, {"definition": {}}, path="/stash/chart/alpha").status_code == 400


def test_a_space_without_a_repo_gets_none_and_no_repo(env: Env) -> None:  # noqa: F811
    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "没有仓库的空间"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    sid = created.json()["id"]
    url = f"/api/v1/spaces/{sid}/code{PATH}"
    got = env.client.get(url, headers=env.auth())
    assert got.status_code == 200 and got.json() is None
    saved = env.client.put(url, headers=env.auth(), json={"definition": {}})
    assert saved.status_code == 404
    with env.factory() as session:
        session.info["tenant_id"] = env.tenant
        assert session.scalar(select(CodeRepo).where(CodeRepo.space_id == sid)) is None


def test_a_stash_is_not_in_git(env: Env) -> None:  # noqa: F811

    repo = env.ok("GET", "")
    tree = env.ok("GET", "/tree")
    problems = env.ok("GET", "/problems")
    put(env, {"definition": {"name": "暂存"}})
    assert env.ok("GET", "")["head"] == repo["head"]
    assert env.ok("GET", "/tree") == tree
    assert env.ok("GET", "/problems")["problems"] == problems["problems"]
    assert env.ok("GET", "/draft") is None


def stash_of(e: Env, finance: str) -> dict | None:
    return e.ok("GET", f"/stash/model/{finance}")


def test_a_successful_apply_clears_the_stash(deploy_env: Env) -> None:  # noqa: F811
    e = deploy_env
    live_ready(e)
    _, finance = codes(e)
    item = model_item(e)
    assert (
        e.call(
            "PUT", f"/stash/model/{finance}", json={"definition": item["definition"]}
        ).status_code
        == 200
    )
    record = apply_model(e, item).json()
    assert stash_of(e, finance) is not None, "排队 / 编译期间留着"
    assert run(e, record["deployment_id"]).status == "succeeded"
    assert stash_of(e, finance) is None


def test_edits_after_clicking_apply_survive_and_failures_keep_it(deploy_env: Env) -> None:  # noqa: F811
    e = deploy_env
    live_ready(e)
    _, finance = codes(e)
    url = f"/stash/model/{finance}"
    first = e.ok("PUT", url, json={"definition": {"v": 1}})["revision"]
    record = apply_model(e, model_item(e)).json()

    e.ok("PUT", url, json={"definition": {"v": 2}, "expected_revision": first})
    assert run(e, record["deployment_id"]).status == "succeeded"
    assert record_of(e, record["id"])["state"] == "applied"
    assert stash_of(e, finance)["definition"] == {"v": 2}

    failed = apply_model(e, model_item(e, changed_model(e, "n3"))).json()
    from tests.test_code_deploy import model

    ship(e, [("model", finance, model(e) | {"name": "别人改的"}, {})])
    assert run(e, failed["deployment_id"]).status == "failed"
    assert stash_of(e, finance)["definition"] == {"v": 2}
    with e.factory() as session:
        session.info["tenant_id"] = e.tenant
        assert session.scalar(select(func.count()).select_from(CodeStash)) >= 1


def test_i_can_list_my_stashes_and_only_mine(env: Env) -> None:  # noqa: F811

    env.ok("GET", "")
    assert env.ok("GET", "/stash") == []
    put(env, {"definition": {"name": "一"}, "base": {"model.yaml": "b1"}})
    put(env, {"definition": {"name": "新流程"}, "base": {}}, path="/stash/workflow/fresh")
    put(env, {"definition": {"name": "别人的"}, "base": {}}, user="writer", path="/stash/table/t")
    mine = env.ok("GET", "/stash")
    assert sorted((s["kind"], s["code"]) for s in mine) == [
        ("model", "finance"),
        ("workflow", "fresh"),
    ]
    assert [s["code"] for s in env.ok("GET", "/stash", "writer")] == ["t"]
    assert env.call("GET", "/stash", "reader").status_code == 403


def test_people_who_set_row_policies_see_new_models_in_anyones_stash(env: Env) -> None:  # noqa: F811

    env.ok("GET", "")
    put(
        env,
        {"definition": {"name": "新模型"}, "base": {}},
        user="writer",
        path="/stash/model/fresh_m",
    )
    put(
        env,
        {"definition": {"name": "改动"}, "base": {"model.yaml": "b"}},
        path="/stash/model/old_m",
    )
    listed = env.ok("GET", "/row-policy-candidates")
    assert [(m["code"], m["name"], m["user_id"]) for m in listed] == [
        ("fresh_m", "新模型", "writer")
    ]
    assert "definition" not in listed[0]
    assert env.call("GET", "/row-policy-candidates", "reader").status_code == 403
