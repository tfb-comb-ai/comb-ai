from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.errors import ConflictError
from core.settings import get_settings
from db.code_models import CodeRef, CodeRepo
from modules.codebase import service
from modules.governance.execution import bind_controlled_sessions
from modules.governance.tokens import Principal, issue_token

pytestmark = pytest.mark.integration


class Env:
    def __init__(self, client: TestClient, tenant: str, factory) -> None:
        self.client = client
        self.tenant = tenant
        self.factory = factory
        self.sid = ""

    def auth(
        self, user: str = "owner", *, other_tenant: bool = False, scopes=(), admin: bool = False
    ) -> dict:
        token = issue_token(
            actor_type="user",
            actor_id=user,
            role="admin" if admin else "viewer",
            tenant_id=self.tenant + ("_other" if other_tenant else ""),
            scopes=scopes,
        )
        return {"Authorization": "Bearer " + token}

    def call(self, method: str, path: str, user: str = "owner", *, admin: bool = False, **kwargs):
        return self.client.request(
            method,
            f"/api/v1/spaces/{self.sid}/code{path}",
            headers=self.auth(user, admin=admin),
            **kwargs,
        )

    def ok(self, method: str, path: str, user: str = "owner", *, admin: bool = False, **kwargs):
        response = self.call(method, path, user, admin=admin, **kwargs)
        assert response.status_code in (200, 201, 202, 204), response.text
        return response.json() if response.content else None

    def change(self, user: str, title: str = "改动") -> str:
        return self.ok("POST", "/changes", user, json={"title": title})["id"]

    def save(self, change: str, path: str, content: str, user: str, expected=None):
        return self.call(
            "PUT",
            f"/changes/{change}/files",
            user,
            json={"path": path, "content": content, "expected_blob": expected},
        )

    def write(self, change: str, path: str, content: str, user: str) -> dict:

        current = self.call("GET", "/file", user, params={"path": path, "change": change})
        expected = current.json()["blob"] if current.status_code == 200 else None
        response = self.save(change, path, content, user, expected)
        assert response.status_code == 200, response.text
        return response.json()

    def ship(
        self, change: str, author: str, approver: str = "maint", merger: str = "maint"
    ) -> dict:
        self.ok("POST", f"/changes/{change}/submit", author)
        self.ok("POST", f"/changes/{change}/reviews", approver, json={"state": "approved"})
        return self.ok("POST", f"/changes/{change}/merge", merger)

    def main_text(self, path: str) -> str:
        return self.ok("GET", "/file", params={"path": path})["content"]


def _env(monkeypatch, tmp_path, tenant: str):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    monkeypatch.setenv("CODE_STORE_ROOT", str(tmp_path / "code"))
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    bind_controlled_sessions(factory)
    app = create_app()

    def session_dependency():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = session_dependency
    with TestClient(app) as client:
        e = Env(client, tenant, factory)
        space = client.post(
            "/api/v1/spaces",
            json={"kind": "team", "name": "代码仓库"},
            headers=e.auth(scopes=("spaces.create",)),
        )
        assert space.status_code == 201, space.text
        e.sid = space.json()["id"]
        roles = {}

        builds = [
            f"{module}.{action}"
            for module in ("reports", "models", "datasets", "tables", "workflows")
            for action in ("view", "create", "edit", "delete", "manage")
        ]

        views = ["datasets.view", "tables.view", "workflows.view"]
        for name, action in (
            ("读者", "code.view"),
            ("编写者", "code.edit"),
            ("维护者", "code.review"),
        ):
            created = client.post(
                f"/api/v1/spaces/{e.sid}/roles",
                headers=e.auth(),
                json={"name": name, "actions": [action, *(builds if name != "读者" else views)]},
            )
            assert created.status_code == 201, created.text
            roles[action] = created.json()["id"]
        for user, action in (
            ("reader", "code.view"),
            ("writer", "code.edit"),
            ("writer2", "code.edit"),
            ("maint", "code.review"),
            ("maint2", "code.review"),
            ("outsider", None),
        ):
            client.get("/api/v1/spaces", headers=e.auth(user))
            invited = client.put(
                f"/api/v1/spaces/{e.sid}/members/{user}",
                headers=e.auth(),
                json={"actions": [], "role_ids": [roles[action]] if action else []},
            )
            assert invited.status_code == 200, invited.text

        protected = client.put(
            f"/api/v1/spaces/{e.sid}/code/settings",
            headers=e.auth(),
            json={
                "required_approvals": 1,
                "require_code_owner_review": True,
                "allow_self_approval": True,
            },
        )
        assert protected.status_code == 200, protected.text
        yield e
    with engine.begin() as conn:
        if tenant == "default":
            purge_projections(conn, e.sid)

            conn.execute(text("DELETE FROM task_run WHERE space_id = :s"), {"s": e.sid})
            conn.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": e.sid})
        else:
            for table in ("task_run", "workspace", "workspace_person"):
                conn.execute(
                    text(f"DELETE FROM {table} WHERE tenant_id IN (:a, :b)"),
                    {"a": tenant, "b": tenant + "_other"},
                )
    engine.dispose()
    get_settings.cache_clear()


@pytest.fixture
def env(monkeypatch, tmp_path):
    yield from _env(monkeypatch, tmp_path, "code_" + uuid.uuid4().hex[:12])


def purge_projections(conn, space_id: str) -> None:

    from sqlalchemy import delete, update

    from db.models import (
        CollectionJob,
        CollectionOutput,
        CollectionReference,
        CollectionRevision,
        CollectionSnapshot,
        DatasetCollection,
        DataVersion,
        SemanticModel,
        SemanticModelRelease,
        TableAsset,
    )
    from db.recycle_models import RecycleEntry
    from db.version_references import VersionReference

    def ids(model, column="id"):
        table = model.__table__
        return select(table.c[column]).where(table.c.space_id == space_id)

    collections = [c for (c,) in conn.execute(ids(DatasetCollection))]
    from modules.data_platform.materialize import internal_asset_id

    produced = [
        internal_asset_id(cid, table.get("id", ""))
        for cid, draft in conn.execute(
            select(DatasetCollection.__table__.c.id, DatasetCollection.__table__.c.draft).where(
                DatasetCollection.__table__.c.id.in_(collections)
            )
        )
        for table in (draft or {}).get("tables") or []
    ]
    models = [m for (m,) in conn.execute(ids(SemanticModel))]
    assets = [
        a
        for (a,) in conn.execute(
            select(TableAsset.__table__.c.id).where(
                TableAsset.__table__.c.owner_dataset_id.in_(collections)
                | TableAsset.__table__.c.id.in_(produced)
            )
        )
    ]
    entries = select(RecycleEntry.__table__.c.id).where(
        RecycleEntry.__table__.c.resource_id.in_(collections + models)
    )
    for model, column in (
        (CollectionSnapshot, "collection_id"),
        (CollectionOutput, "collection_id"),
        (CollectionJob, "collection_id"),
        (CollectionRevision, "collection_id"),
        (CollectionReference, "collection_id"),
    ):
        table = model.__table__
        conn.execute(delete(table).where(table.c[column].in_(collections)))
    versions = VersionReference.__table__
    conn.execute(delete(versions).where(versions.c.owner_id.in_(entries)))
    conn.execute(delete(versions).where(versions.c.source_id.in_(assets)))
    conn.execute(delete(DataVersion.__table__).where(DataVersion.__table__.c.source_id.in_(assets)))
    conn.execute(delete(TableAsset.__table__).where(TableAsset.__table__.c.id.in_(assets)))
    conn.execute(
        delete(RecycleEntry.__table__).where(
            RecycleEntry.__table__.c.resource_id.in_(collections + models)
        )
    )
    conn.execute(
        delete(DatasetCollection.__table__).where(DatasetCollection.__table__.c.id.in_(collections))
    )
    models_table, releases = SemanticModel.__table__, SemanticModelRelease.__table__
    conn.execute(
        update(models_table).where(models_table.c.id.in_(models)).values(published_release_id=None)
    )
    conn.execute(delete(releases).where(releases.c.model_id.in_(models)))
    conn.execute(delete(models_table).where(models_table.c.id.in_(models)))


@pytest.fixture
def default_env(monkeypatch, tmp_path):

    yield from _env(monkeypatch, tmp_path, "default")


def test_change_flow_from_save_to_merge(env: Env) -> None:
    repo = env.ok("GET", "", "reader")
    assert repo["level"] == "view" and repo["protected"]
    assert [f["path"] for f in env.ok("GET", "/tree", "reader")["files"]] == ["shuzi.yaml"]
    assert env.call("POST", "/changes", "reader", json={"title": "x"}).status_code == 403
    assert env.call("GET", "", "outsider").status_code == 403

    change = env.change("writer", "新增查询")
    saved = env.save(change, "sales/orders.sql", "select 1\r\n", "writer")
    assert saved.status_code == 200, saved.text
    assert saved.json()["content"] == "select 1\n"

    assert env.save(change, "sales/orders.sql", "select 2\n", "writer2").status_code == 409
    tree = env.ok("GET", "/tree", "writer", params={"change": change})["files"]
    entry = next(f for f in tree if f["path"] == "sales/orders.sql")
    assert entry["status"] == "added" and entry["uncommitted"]

    detail = env.ok("POST", f"/changes/{change}/submit", "writer")
    assert detail["status"] == "review" and detail["pending_files"] == 0
    assert [c["path"] for c in detail["changes"]] == ["sales/orders.sql"]
    assert env.call("POST", f"/changes/{change}/merge", "writer").status_code == 409
    assert (
        env.call(
            "POST", f"/changes/{change}/reviews", "writer", json={"state": "approved"}
        ).status_code
        == 403
    )
    approved = env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    assert approved["mergeability"]["can_merge"], approved["mergeability"]

    env.write(change, "sales/orders.sql", "select 3\n", "writer")
    stale = env.ok("POST", f"/changes/{change}/commit", "writer", json={"message": "再改一次"})
    assert stale["mergeability"]["approvals"] == 0 and not stale["mergeability"]["can_merge"]
    assert [r["current"] for r in stale["reviews"]] == [False]
    env.ok("POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"})
    merged = env.ok("POST", f"/changes/{change}/merge", "maint")
    assert merged["status"] == "merged" and merged["merge_commit"]
    assert env.main_text("sales/orders.sql") == "select 3\n"
    history = env.ok("GET", "/history", "reader")
    assert history[0]["message"] == "合并变更：新增查询" and len(history[0]["parents"]) == 2
    commit = env.ok("GET", f"/commits/{history[0]['sha']}", "reader")
    assert [c["path"] for c in commit["changes"]] == ["sales/orders.sql"]
    with env.factory() as session:
        actions = session.execute(
            text("SELECT action FROM audit_log WHERE resource = :r ORDER BY id"), {"r": change}
        ).scalars()
        assert "code.change.merge" in list(actions)


def test_a_brand_new_space_does_not_require_approval_so_editors_can_apply(env: Env) -> None:

    made = env.client.post(
        "/api/v1/spaces",
        json={"kind": "team", "name": "新空间默认"},
        headers=env.auth(scopes=("spaces.create",)),
    )
    assert made.status_code == 201, made.text
    sid = made.json()["id"]
    try:
        summary = env.client.get(f"/api/v1/spaces/{sid}/code", headers=env.auth())
        assert summary.status_code == 200, summary.text
        body = summary.json()
        assert body["protected"] is False and body["apply_ready"] is True, body
        assert body["protection"]["required_approvals"] == 0
    finally:
        with env.factory.begin() as session:
            session.execute(text("DELETE FROM workspace WHERE id = :s"), {"s": sid})


def test_new_repository_lets_a_single_analyst_approve_and_merge_their_own_change(
    env: Env,
) -> None:

    own = env.change("maint")
    env.write(own, "a.sql", "select 1\n", "maint")
    env.ok("POST", f"/changes/{own}/submit", "maint")
    approved = env.ok("POST", f"/changes/{own}/reviews", "maint", json={"state": "approved"})
    assert approved["mergeability"]["can_merge"], approved["mergeability"]
    assert env.ok("POST", f"/changes/{own}/merge", "maint")["status"] == "merged"
    drafted = env.change("writer")
    env.write(drafted, "b.sql", "select 2\n", "writer")
    env.ok("POST", f"/changes/{drafted}/submit", "writer")
    assert (
        env.call(
            "POST", f"/changes/{drafted}/reviews", "writer", json={"state": "approved"}
        ).status_code
        == 403
    )


def test_self_approval_and_requested_changes_block_merge(env: Env) -> None:
    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 1,
            "require_code_owner_review": True,
            "allow_self_approval": False,
        },
    )
    change = env.change("maint")
    env.write(change, "a.sql", "select 1\n", "maint")
    env.ok("POST", f"/changes/{change}/submit", "maint")
    assert (
        env.call(
            "POST", f"/changes/{change}/reviews", "maint", json={"state": "approved"}
        ).status_code
        == 403
    )
    blocked = env.ok(
        "POST", f"/changes/{change}/reviews", "maint2", json={"state": "changes_requested"}
    )
    assert "有评审人要求修改" in blocked["mergeability"]["reasons"]

    ok = env.ok("POST", f"/changes/{change}/reviews", "maint2", json={"state": "approved"})
    assert ok["mergeability"]["can_merge"], ok["mergeability"]

    env.ok(
        "PUT",
        "/settings",
        json={
            "required_approvals": 0,
            "require_code_owner_review": False,
            "allow_self_approval": False,
        },
    )
    assert env.call("PUT", "/settings", "maint", json={"required_approvals": 0}).status_code == 403
    free = env.change("writer")
    env.write(free, "b.sql", "select 2\n", "writer")
    env.ok("POST", f"/changes/{free}/commit", "writer", json={})
    assert env.ok("POST", f"/changes/{free}/merge", "writer")["status"] == "merged"


def test_codeowners_are_read_from_main_not_from_the_change(env: Env) -> None:
    group = env.client.post(
        f"/api/v1/spaces/{env.sid}/groups",
        headers=env.auth(),
        json={"name": "文档组", "role_ids": [], "member_ids": ["maint2"]},
    )
    assert group.status_code == 201, group.text
    gid = group.json()["id"]
    setup = env.change("writer")
    env.write(setup, "CODEOWNERS", f"# 负责人\n/secure/ user:owner\ndocs/ group:{gid}\n", "writer")
    env.ship(setup, "writer")

    sneaky = env.change("writer")
    env.write(sneaky, "secure/x.sql", "select 1\n", "writer")
    env.write(sneaky, "CODEOWNERS", "/secure/ user:maint\n", "writer")
    env.ok("POST", f"/changes/{sneaky}/submit", "writer")
    detail = env.ok("POST", f"/changes/{sneaky}/reviews", "maint", json={"state": "approved"})
    assert detail["mergeability"]["owners_missing"] == ["secure/x.sql"]
    assert env.call("POST", f"/changes/{sneaky}/merge", "maint").status_code == 409
    owner = env.ok("POST", f"/changes/{sneaky}/reviews", "owner", json={"state": "approved"})
    assert owner["mergeability"]["can_merge"], owner["mergeability"]

    docs = env.change("writer")
    env.write(docs, "docs/readme.md", "# 说明\n", "writer")
    env.ok("POST", f"/changes/{docs}/submit", "writer")
    first = env.ok("POST", f"/changes/{docs}/reviews", "maint", json={"state": "approved"})
    assert first["mergeability"]["owners_missing"] == ["docs/readme.md"]
    second = env.ok("POST", f"/changes/{docs}/reviews", "maint2", json={"state": "approved"})
    assert second["mergeability"]["can_merge"], second["mergeability"]


def test_update_from_main_conflicts_can_be_resolved_or_aborted(env: Env) -> None:
    seed = env.change("writer")
    env.write(seed, "f.sql", "a\nb\nc\n", "writer")
    env.ship(seed, "writer")
    ours = env.change("writer")
    other = env.change("writer2")
    aborted = env.change("writer2")
    env.write(ours, "f.sql", "a\nOURS\nc\n", "writer")
    env.write(aborted, "f.sql", "a\nABORT\nc\n", "writer2")
    env.write(other, "f.sql", "a\nMAIN\nc\n", "writer2")
    env.ship(other, "writer2")

    updated = env.ok("POST", f"/changes/{ours}/update", "writer")
    assert updated["updating"] and updated["conflicts"] == ["f.sql"]
    marked = env.ok("GET", "/file", "writer", params={"path": "f.sql", "change": ours})
    assert "<<<<<<< 当前变更" in marked["content"] and ">>>>>>> 主线" in marked["content"]
    assert env.call("POST", f"/changes/{ours}/commit", "writer", json={}).status_code == 409
    env.save(ours, "f.sql", "a\nRESOLVED\nc\n", "writer", marked["blob"])
    resolved = env.ok("POST", f"/changes/{ours}/commit", "writer", json={})
    assert not resolved["updating"] and resolved["conflicts"] == []
    head = env.ok("GET", "/history", "writer", params={"change": ours})[0]
    assert len(head["parents"]) == 2
    env.ok("POST", f"/changes/{ours}/submit", "writer")
    env.ok("POST", f"/changes/{ours}/reviews", "maint", json={"state": "approved"})
    env.ok("POST", f"/changes/{ours}/merge", "maint")
    assert env.main_text("f.sql") == "a\nRESOLVED\nc\n"

    before = env.ok("GET", f"/changes/{aborted}", "writer2")
    conflicted = env.ok("POST", f"/changes/{aborted}/update", "writer2")
    assert conflicted["updating"]
    back = env.ok("POST", f"/changes/{aborted}/abort-update", "writer2")
    assert not back["updating"] and back["pending_files"] == 0 and back["conflicts"] == []

    assert back["head"] != before["head"]
    content = env.ok("GET", "/file", "writer2", params={"path": "f.sql", "change": aborted})
    assert content["content"] == "a\nABORT\nc\n"


def test_branch_pointer_moves_only_from_the_revision_that_was_read(env: Env) -> None:
    env.ok("GET", "")
    with env.factory.begin() as session:
        session.info["tenant_id"] = env.tenant
        repo = session.scalar(select(CodeRepo).where(CodeRepo.space_id == env.sid))
        ref = session.scalar(select(CodeRef).where(CodeRef.repo_id == repo.id))
        stale = CodeRef(
            repo_id=ref.repo_id,
            name=ref.name,
            tenant_id=ref.tenant_id,
            commit_sha=ref.commit_sha,
            revision=ref.revision,
            updated_by="x",
        )
        actor = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=env.tenant)
        service._move_ref(session, repo, ref, "1" * 40, actor)
        with pytest.raises(ConflictError):
            service._move_ref(session, repo, stale, "2" * 40, actor)
        session.rollback()


def test_unsafe_input_is_rejected(env: Env) -> None:
    change = env.change("writer")
    for bad in ("../x.sql", "/abs.sql", "a/.git/config", "a//b.sql", "a\\b.sql"):
        assert env.save(change, bad, "x\n", "writer").status_code == 400, bad
    assert env.save(change, "bin.dat", "a\x00b", "writer").status_code == 400
    leaked = env.save(change, "conn.yaml", "password: 'supersecret123'\n", "writer")
    assert leaked.status_code == 400 and "supersecret123" not in leaked.text
    reference = env.save(change, "conn.yaml", "password: '{{ secret.db }}'\n", "writer")
    assert reference.status_code == 200, reference.text
    env.write(change, "dir/a.sql", "x\n", "writer")
    assert env.save(change, "dir", "x\n", "writer").status_code == 400
    assert env.call("GET", "/commits/..%2F..%2Fetc", "writer").status_code == 404
    escaped = env.call(
        "GET", "/file", "writer", params={"path": "a", "commit": "../../../etc/passwd"}
    )
    assert escaped.status_code == 404
    assert env.call("GET", "", "owner").status_code == 200
    other = env.client.get(f"/api/v1/spaces/{env.sid}/code", headers=env.auth(other_tenant=True))
    assert other.status_code == 404
