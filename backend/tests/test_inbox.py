# ruff: noqa: F811  pytest


from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, event, select, update
from sqlalchemy.orm import Session

from db.code_models import (
    CodeApply,
    CodeDeployment,
    CodeRepo,
    CodeReviewRecord,
    CodeStash,
    FactoryImportSeed,
)
from db.models import OidcProvider, SsoPendingClaim
from modules.codebase import deploy, service
from tests.test_code_apply_deploy import live_ready as reports_live
from tests.test_code_apply_deploy import save_item
from tests.test_code_apply_review import protect, submit
from tests.test_code_approval import approve, requested, send_back
from tests.test_code_deploy import env as deploy_env  # noqa: F401  pytest
from tests.test_code_publish import LOOSE, publish
from tests.test_code_repository import (
    Env,
    default_env,  # noqa: F401  pytest
    env,  # noqa: F401  pytest
)

pytestmark = pytest.mark.integration

FINANCE = {"kind": "model", "code": "finance", "op": "save"}
SALARY = {"kind": "dataset", "code": "salary", "op": "delete", "name": "工资表"}
TREND = {"kind": "chart", "code": "trend", "op": "save", "name": "走势"}


def inbox(e: Env, user: str, *, admin: bool = False, other_tenant: bool = False) -> list[dict]:
    response = e.client.get(
        "/api/v1/inbox", headers=e.auth(user, admin=admin, other_tenant=other_tenant)
    )
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-store"
    return response.json()["items"]


def kinds(items: list[dict]) -> list[tuple[str, str]]:
    return sorted((i["kind"], i["id"]) for i in items)


def second_space(e: Env, members: dict[str, list[str]], name: str = "第二个空间") -> Env:

    created = e.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": name},
        headers=e.auth(scopes=("spaces.create",)),
    )
    assert created.status_code == 201, created.text
    other = Env(e.client, e.tenant, e.factory)
    other.sid = created.json()["id"]
    for user, actions in members.items():
        invite(other, user, actions)
    other.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 1})
    return other


def invite(e: Env, user: str, actions: list[str]) -> None:

    role = e.client.post(
        f"/api/v1/spaces/{e.sid}/roles",
        headers=e.auth(),
        json={"name": uuid.uuid4().hex[:8], "actions": actions},
    )
    assert role.status_code == 201, role.text
    response = e.client.put(
        f"/api/v1/spaces/{e.sid}/members/{user}",
        headers=e.auth(),
        json={"actions": [], "role_ids": [role.json()["id"]]},
    )
    assert response.status_code == 200, response.text


@contextmanager
def writing(e: Env) -> Iterator[Session]:
    with e.factory.begin() as session:
        session.info["tenant_id"] = e.tenant
        yield session


def repo_id(e: Env) -> str:
    with writing(e) as session:
        return session.scalar(select(CodeRepo.id).where(CodeRepo.space_id == e.sid))


def add_apply(e: Env, user: str, state: str, resources=None, *, ago=timedelta(0), **extra) -> str:
    at = datetime.now(timezone.utc) - ago
    row = CodeApply(
        id=str(uuid.uuid4()),
        tenant_id=e.tenant,
        repo_id=repo_id(e),
        created_by=user,
        idempotency_key=str(uuid.uuid4()),
        base_commit="0" * 40,
        resources=resources or [FINANCE],
        state=state,
        created_at=at,
        finished_at=at,
        **extra,
    )
    with writing(e) as session:
        session.add(row)
    return row.id


def add_stash(e: Env, user: str) -> None:
    with writing(e) as session:
        session.add(
            CodeStash(
                id=str(uuid.uuid4()),
                tenant_id=e.tenant,
                repo_id=repo_id(e),
                user_id=user,
                kind="model",
                code="finance",
                definition={},
            )
        )


def test_requests_from_every_space_i_can_approve_in(env: Env) -> None:
    other = second_space(env, {"maint": ["code.review"], "writer": ["code.edit"]})
    here, there = requested(env), requested(other)
    items = inbox(env, "maint")
    assert kinds(items) == sorted([("approve", here), ("approve", there)])
    by_id = {i["id"]: i for i in items}
    assert by_id[there]["space_id"] == other.sid and by_id[there]["space_name"] == "第二个空间"
    assert by_id[here]["source"] == "publish" and by_id[here]["actor"] == "writer"

    approve(other, there, "maint")
    assert kinds(inbox(env, "maint")) == [("approve", here)]


def test_only_spaces_where_i_may_approve(env: Env) -> None:

    other = second_space(env, {"maint2": ["code.edit"], "writer": ["code.edit"]})
    here, _there = requested(env), requested(other)
    for user in ("maint", "maint2"):
        assert kinds(inbox(env, user)) == [("approve", here)], user
    for user in ("writer", "reader", "outsider"):
        assert inbox(env, user) == [], user


def test_another_tenant_sees_nothing(env: Env) -> None:
    requested(env)
    with writing(env) as session:
        session.add(
            FactoryImportSeed(
                repo_id=repo_id(env),
                kind="table",
                code="t",
                table_id="",
                tenant_id=env.tenant,
                fingerprint="x",
                file=b"",
                import_id="i",
            )
        )
    assert inbox(env, "maint", admin=True, other_tenant=True) == []
    assert inbox(env, "owner", other_tenant=True) == []


def test_revoked_permission_takes_effect_at_once(env: Env) -> None:
    other = second_space(env, {"maint2": ["code.review"], "writer": ["code.edit"]})
    there = requested(other)
    assert kinds(inbox(env, "maint2")) == [("approve", there)]
    invite(other, "maint2", ["code.edit"])
    assert inbox(env, "maint2") == []
    invite(other, "maint2", ["code.review"])
    removed = env.client.delete(
        f"/api/v1/spaces/{other.sid}/members/maint2", headers=env.auth("owner")
    )
    assert removed.status_code in (200, 204), removed.text
    assert inbox(env, "maint2") == []


def test_what_i_already_approved_is_not_waiting_for_me(env: Env) -> None:
    env.ok("PUT", "/settings", json={**LOOSE, "required_approvals": 2})
    change = requested(env)
    approve(env, change, "maint")
    assert inbox(env, "maint") == []
    assert kinds(inbox(env, "maint2")) == [("approve", change)]


def test_my_own_request_follows_the_self_approval_rule(env: Env) -> None:
    env.ok(
        "PUT", "/settings", json={**LOOSE, "required_approvals": 1, "allow_self_approval": False}
    )
    change = requested(env, "maint")
    assert inbox(env, "maint") == []
    assert kinds(inbox(env, "maint2")) == [("approve", change)]


def test_a_request_touching_what_i_cannot_see_is_not_listed(env: Env) -> None:

    other = second_space(env, {"maint": ["code.review"], "writer": ["code.edit"]})
    hidden = add_apply(other, "writer", "pending_review", [SALARY, TREND])
    shown = add_apply(other, "writer", "pending_review")
    assert kinds(inbox(env, "maint")) == [("approve", shown)], "只看得到其中一份也不列"
    assert {i["id"]: i["title"] for i in inbox(env, "owner")} == {
        hidden: "工资表、走势",
        shown: "finance",
    }


def test_my_own_request_stops_naming_what_i_can_no_longer_see(env: Env) -> None:

    other = second_space(env, {"writer": ["code.edit"]})
    add_apply(other, "writer", "returned", [SALARY, TREND])
    copied = [{**SALARY, "title": "复制：工资表"}]
    add_apply(other, "writer", "returned", copied, note="复制自 wages")
    assert {i["title"] for i in inbox(env, "writer")} == {"salary、走势", "复制自 wages"}
    invite(other, "writer", ["code.edit", "datasets.view"])
    assert {i["title"] for i in inbox(env, "writer")} == {"工资表、走势", "复制：工资表"}


@pytest.mark.parametrize("broken", ["open", "read"])
def test_an_unreadable_repository_only_hides_its_own_request(
    env: Env, monkeypatch, broken: str
) -> None:

    members = {"maint": ["code.review"], "writer": ["code.edit"]}
    bad, good = second_space(env, members), second_space(env, members, "第三个空间")
    lost, shown, here = requested(bad), requested(good), requested(env)
    everything = [("approve", change) for change in (lost, shown, here)]
    assert kinds(inbox(env, "maint")) == sorted(everything)
    target, real = repo_id(bad), service._store

    def store(repo):
        if repo.id != target:
            return real(repo)
        if broken == "open":
            raise KeyError("存储打不开")
        return object()

    with monkeypatch.context() as patched:
        patched.setattr(service, "_store", store)
        assert kinds(inbox(env, "maint")) == sorted(everything[1:])

        assert ("approve", lost) in kinds(inbox(env, "owner"))
    assert kinds(inbox(env, "maint")) == sorted(everything), "读得到了就回来"


def test_an_apply_request_is_listed_until_it_is_approved(env: Env) -> None:
    change = add_apply(env, "writer", "pending_review", note="改了口径", request={"secret": "x"})
    item = inbox(env, "maint")[0]
    assert (item["kind"], item["source"], item["id"]) == ("approve", "apply", change)
    assert item["title"] == "改了口径" and "request" not in item
    assert inbox(env, "writer") == [], "自己的申请不是等自己批"


def test_queries_do_not_grow_with_spaces(env: Env) -> None:
    def count(user: str) -> int:
        seen: list[str] = []
        engine = env.factory.kw["bind"]

        def listen(_c, _cur, statement, *_rest) -> None:
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", listen)
        try:
            inbox(env, user)
        finally:
            event.remove(engine, "before_cursor_execute", listen)
        return len(seen)

    members = {"maint": ["code.review"], "writer": ["code.edit"]}
    requested(second_space(env, members))
    inbox(env, "maint")
    before = count("maint")
    for index in range(4):
        requested(second_space(env, members, f"空间{index}"))
    assert len(inbox(env, "maint")) == 5
    assert count("maint") == before


def test_a_returned_publish_request_goes_away_once_requested_again(env: Env) -> None:
    change = requested(env)
    assert send_back(env, change, "maint", "口径写错了").status_code == 200
    item = inbox(env, "writer")[0]
    assert (item["kind"], item["source"], item["id"]) == ("returned", "publish", change)
    assert item["detail"] == "口径写错了" and item["actor"] == "maint"
    assert inbox(env, "maint") == [], "退回之后不再等审批人"
    env.write(change, "notes.md", "v2\n", "writer")
    assert kinds(inbox(env, "writer")) == [("returned", change)], "改了还没再申请：还没处理完"
    publish(env, change, "writer")
    assert inbox(env, "writer") == []


def test_an_old_returned_publish_request_stops_too(env: Env) -> None:

    change = requested(env)
    send_back(env, change, "maint")
    with writing(env) as session:
        session.execute(
            update(CodeReviewRecord)
            .where(CodeReviewRecord.change_id == change)
            .values(created_at=datetime.now(timezone.utc) - timedelta(days=15))
        )
    assert inbox(env, "writer") == []


def test_a_discarded_returned_draft_is_handled(env: Env) -> None:
    change = requested(env)
    send_back(env, change, "maint")
    env.ok("DELETE", "/draft", "writer")
    assert inbox(env, "writer") == []


def test_a_returned_apply_goes_away_once_submitted_again(deploy_env: Env) -> None:
    reports_live(deploy_env)
    protect(deploy_env)
    first = submit(deploy_env, [save_item(deploy_env, "alpha", "甲·退回")]).json()
    deploy_env.ok("POST", f"/applies/{first['id']}/return", "maint", json={"comment": "名字不对"})
    item = inbox(deploy_env, "writer")[0]
    assert (item["kind"], item["source"], item["id"]) == ("returned", "apply", first["id"])
    assert item["detail"] == "名字不对"
    assert inbox(deploy_env, "writer2") == []
    submit(deploy_env, [save_item(deploy_env, "alpha", "甲·再来")])
    assert inbox(deploy_env, "writer") == []


def test_returned_model_counts_as_handled_when_the_edit_is_thrown_away(env: Env) -> None:
    add_stash(env, "writer")
    row = add_apply(env, "writer", "returned", error="不对")
    assert kinds(inbox(env, "writer")) == [("returned", row)]
    with writing(env) as session:
        session.execute(delete(CodeStash).where(CodeStash.user_id == "writer"))
    assert inbox(env, "writer") == []


def test_old_returns_stop_like_the_banner_in_the_editor(env: Env) -> None:
    add_stash(env, "writer")
    add_apply(env, "writer", "returned", ago=timedelta(days=15))
    assert inbox(env, "writer") == []


def test_a_failed_model_apply_waits_until_applied_again(env: Env) -> None:

    row = add_apply(env, "writer", "failed", error="编译失败", ago=timedelta(minutes=5))
    assert inbox(env, "writer") == []
    add_stash(env, "writer")
    item = inbox(env, "writer")[0]
    assert (item["kind"], item["id"], item["detail"]) == ("failed", row, "编译失败")
    assert inbox(env, "writer2") == [], "只给自己"
    add_apply(env, "writer", "queued")
    assert inbox(env, "writer") == []


def test_a_failed_delete_is_not_revived_by_an_unrelated_edit(env: Env) -> None:

    add_apply(env, "writer", "failed", [{**FINANCE, "op": "delete"}], error="还有报表引用")
    add_stash(env, "writer")
    assert inbox(env, "writer") == []


def test_old_failures_stop_like_old_returns(env: Env) -> None:

    add_stash(env, "writer")
    add_apply(env, "writer", "failed", error="编译失败", ago=timedelta(days=15))
    assert inbox(env, "writer") == []


def failed_deployment(e: Env, commit: str, by: str, trigger: str | None) -> str:
    with writing(e) as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == e.sid))
        environment = deploy.ensure_environment(session, repo)
        for row in session.scalars(
            select(CodeDeployment).where(CodeDeployment.environment_id == environment.id)
        ):
            row.status = "cancelled"
        row = CodeDeployment(
            id=str(uuid.uuid4()),
            tenant_id=e.tenant,
            environment_id=environment.id,
            commit_sha=commit,
            status="failed",
            error="副本没跟上",
            state={"trigger": trigger} if trigger else {},
            created_by=by,
            created_at=datetime.now(timezone.utc) + timedelta(seconds=1),
            finished_at=datetime.now(timezone.utc),
        )
        session.add(row)
        session.flush()
        return row.id


def test_a_failed_publish_is_shown_to_its_author_until_it_is_live(env: Env) -> None:

    change = requested(env)
    merged = approve(env, change, "maint")["merge_commit"]
    row = failed_deployment(env, merged, "maint", "merge")
    item = inbox(env, "writer")[0]
    assert (item["kind"], item["source"], item["id"]) == ("failed", "publish", row)
    assert item["detail"] == "副本没跟上"
    assert inbox(env, "maint") == [] and inbox(env, "reader") == []
    with writing(env) as session:
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        deploy.ensure_environment(session, repo).deployed_commit = merged
    assert inbox(env, "writer") == [], "之后上线了就处理完了"


def test_a_newer_deployment_clears_the_failure(env: Env) -> None:
    merged = approve(env, requested(env), "maint")["merge_commit"]
    row = failed_deployment(env, merged, "owner", None)
    assert ("failed", row) in kinds(inbox(env, "owner")), "自己点的部署失败归点的人"
    with writing(env) as session:
        old = session.get(CodeDeployment, row)
        session.add(
            CodeDeployment(
                id=str(uuid.uuid4()),
                tenant_id=env.tenant,
                environment_id=old.environment_id,
                commit_sha=merged,
                created_by="owner",
                created_at=old.created_at + timedelta(seconds=1),
            )
        )
    assert inbox(env, "owner") == [] and inbox(env, "writer") == []


def add_seed(e: Env, code: str, **extra) -> None:
    with writing(e) as session:
        session.add(
            FactoryImportSeed(
                repo_id=repo_id(e),
                kind="table",
                code=code,
                table_id="",
                tenant_id=e.tenant,
                fingerprint="x",
                file=b"",
                import_id="i",
                **extra,
            )
        )


def test_unused_import_data_is_admin_only(env: Env) -> None:
    add_seed(env, "one")
    add_seed(env, "two")
    add_seed(env, "staged", staged=True)
    add_seed(env, "used", used_at=datetime.now(timezone.utc))
    for user in ("owner", "maint", "writer"):
        assert inbox(env, user) == [], user
    items = inbox(env, "boss", admin=True)
    assert [(i["kind"], i["space_id"], i["count"]) for i in items] == [("import_data", env.sid, 2)]


def test_an_admin_does_not_see_other_peoples_personal_space_content(env: Env) -> None:
    spaces = env.client.get("/api/v1/spaces", headers=env.auth("writer")).json()
    mine = Env(env.client, env.tenant, env.factory)
    mine.sid = next(s["id"] for s in spaces if s["kind"] == "personal")
    mine.ok("GET", "", "writer")
    add_seed(mine, "private")
    add_apply(mine, "writer", "failed")
    assert inbox(env, "boss", admin=True) == []


def test_sso_pending_is_for_the_platform_admin_only(default_env: Env, env: Env) -> None:
    provider = f"inbox{uuid.uuid4().hex[:8]}"
    with writing(default_env) as session:
        waiting = len(
            list(
                session.scalars(select(SsoPendingClaim).where(SsoPendingClaim.status == "pending"))
            )
        )
        session.add(
            OidcProvider(
                id=provider,
                tenant_id="default",
                display_name="飞书",
                issuer="https://idp.example.com",
                client_id="c",
                client_secret_enc="",
            )
        )
        session.flush()
        session.add(
            SsoPendingClaim(
                tenant_id="default",
                provider_id=provider,
                issuer="https://idp.example.com",
                subject="u1",
                reason="match_ambiguous",
            )
        )
    try:
        found = [i for i in inbox(default_env, "boss", admin=True) if i["kind"] == "sso_pending"]
        assert [(i["space_id"], i["count"]) for i in found] == [(None, waiting + 1)]
        assert not [i for i in inbox(default_env, "owner") if i["kind"] == "sso_pending"]
        assert inbox(env, "boss", admin=True) == [], "别的租户的管理员不是平台管理员"
    finally:
        with writing(default_env) as session:
            session.execute(delete(OidcProvider).where(OidcProvider.id == provider))


def test_asking_does_not_create_a_repo(env: Env) -> None:
    created = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "没有仓库"},
        headers=env.auth(scopes=("spaces.create",)),
    ).json()
    inbox(env, "owner")
    with env.factory() as session:
        assert session.scalar(select(CodeRepo).where(CodeRepo.space_id == created["id"])) is None
