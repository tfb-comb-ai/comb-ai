from __future__ import annotations

import io
from collections.abc import Iterator
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from sqlalchemy import delete, event, func, select, update

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import CubeModelArtifact, DataVersion, IdentityKey, LandingJob, SemanticModel
from db.row_policy_models import RowPolicy
from db.space_models import SpaceMember
from modules.governance import identity_keys
from modules.governance.tokens import issue_token
from tests import test_row_policy_values as base
from tests.test_row_policy_values import TENANT, Env

env = base.env
pytestmark = pytest.mark.integration
URL = "/api/v1/row-policies"


def headers(actor: str, role: str = "viewer") -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=actor, role=role, tenant_id=TENANT)
    return {"Authorization": "Bearer " + token}


@pytest.fixture
def api(env: Env, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    with TestClient(app) as client:
        yield client
    get_settings.cache_clear()


def body(env: Env, **extra: object) -> dict:
    return {
        "space_id": env.space.id,
        "name": "基金项目公司权限",
        "dataset_id": env.table.id,
        "user_column": "person",
        "value_column": "company",
        **extra,
    }


def test_只有管理行权限的人能建_成员能看(env: Env, api: TestClient) -> None:
    owner, member = env.space.owner_id, env.users["zhang"].id
    assert api.post(URL, json=body(env), headers=headers(member)).status_code == 403
    created = api.post(URL, json=body(env), headers=headers(owner))
    assert created.status_code == 200, created.text
    listed = api.get(URL, params={"space_id": env.space.id}, headers=headers(member))
    assert [p["id"] for p in listed.json()] == [created.json()["id"]]
    env.s.execute(
        update(SpaceMember)
        .where(SpaceMember.space_id == env.space.id, SpaceMember.user_id == member)
        .values(actions=["rowpolicy.manage"])
    )
    second = api.post(URL, json=body(env, name="第二条"), headers=headers(member))
    assert second.status_code == 200, second.text


def test_平台规则只有管理员能管(env: Env, api: TestClient) -> None:
    env.table.space_id = None
    env.s.flush()
    platform = body(env, space_id=None)
    assert api.post(URL, json=platform, headers=headers("someone")).status_code == 403
    assert api.post(URL, json=platform, headers=headers("root", "admin")).status_code == 200


def test_数据集要同空间_列要存在(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    bad = api.post(URL, json=body(env, user_column="工号"), headers=headers(owner))
    assert bad.status_code == 400 and "工号" in bad.text
    env.table.space_id = None
    env.s.flush()
    assert api.post(URL, json=body(env), headers=headers(owner)).status_code == 400


def test_乐观锁与被用着不能删(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    save = {k: v for k, v in body(env).items() if k != "space_id"}
    stale = api.put(
        f"{URL}/{created['id']}", json={**save, "expected_revision": 0}, headers=headers(owner)
    )
    assert stale.status_code == 409
    ok = api.put(
        f"{URL}/{created['id']}",
        json={**save, "name": "改名", "expected_revision": 1},
        headers=headers(owner),
    )
    assert ok.status_code == 200 and ok.json()["revision"] == 2
    model_id = f"m_{uuid4().hex[:8]}"
    env.s.add(
        SemanticModel(
            id=model_id,
            tenant_id=TENANT,
            space_id=env.space.id,
            revision=1,
            draft={
                "id": model_id,
                "name": "m",
                "row_policy": {"policy_id": created["id"], "member": "company.id"},
            },
        )
    )
    env.s.flush()
    used = api.delete(f"{URL}/{created['id']}", headers=headers(owner))
    assert used.status_code == 409 and model_id in used.text


def test_规则带模型清单_权限表名_数据版本(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    env.publish([(f"zhangsan{env.tag}", "C1")])
    env.s.execute(
        update(DataVersion)
        .where(DataVersion.source_id == env.table.id, DataVersion.is_current)
        .values(row_counts={env.table.table_name: 7})
    )
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    model_id = f"m_{uuid4().hex[:8]}"
    choice = {"policy_id": created["id"], "member": "company.id"}
    model = SemanticModel(
        id=model_id,
        tenant_id=TENANT,
        space_id=env.space.id,
        revision=1,
        draft={"id": model_id, "name": "基金模型", "row_policy": choice},
    )
    env.s.add(model)
    env.s.flush()

    def mine() -> dict:
        listed = api.get(URL, params={"space_id": env.space.id}, headers=headers(owner))
        return next(p for p in listed.json() if p["id"] == created["id"])

    row = mine()
    assert row["used_by"] == [model_id]
    assert row["used_by_detail"] == [
        {"id": model_id, "name": "基金模型", "member": "company.id", "live": False}
    ]

    for suffix, scope in (("env", {"environment_id": "env_test"}), ("plat", {"space_id": None})):
        env.s.add(
            SemanticModel(
                id=f"{model_id}__{suffix}",
                tenant_id=TENANT,
                **{"space_id": env.space.id, **scope},
                revision=1,
                draft={"id": f"{model_id}__{suffix}", "name": "拷贝", "row_policy": choice},
            )
        )
    env.s.flush()
    assert mine()["used_by"] == [model_id]
    assert row["dataset_name"] == env.table.name
    assert row["data_version"]["version_id"] == "v1"
    assert row["data_version"]["rows"] == 7
    assert row["data_version"]["created_at"]
    assert row["owner_dataset_id"] is None
    assert row["data_version"]["source"] is None

    env.s.add(
        LandingJob(
            dataset_id=env.table.id,
            source="upload",
            mode="full",
            actor_id=owner,
            status="success",
            version_id="v1",
        )
    )
    env.s.flush()
    assert mine()["data_version"]["source"] == "upload"

    env.table.owner_dataset_id = "coll_owner"
    env.s.flush()
    row = mine()
    assert row["owner_dataset_id"] == "coll_owner"
    assert row["data_version"]["source"] == "dataset"
    env.table.owner_dataset_id = None
    env.s.flush()

    artifact = CubeModelArtifact(
        id=f"art_{uuid4().hex[:8]}",
        model_key="k",
        semantic_revision="r",
        source_id=model_id,
        version_id="v1",
        definition={"row_policy": {"policy_id": created["id"], "member": "company.code"}},
        model={},
    )
    env.s.add(artifact)
    model.published_artifact_id = artifact.id
    env.s.flush()
    assert mine()["used_by_detail"] == [
        {"id": model_id, "name": "基金模型", "member": "company.code", "live": True}
    ]


def test_报告和列推荐(env: Env, api: TestClient) -> None:
    owner, t = env.space.owner_id, env.tag
    env.publish([(f"zhangsan{t}", "C1"), ("查无此人", "C2")])
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    report = api.get(f"{URL}/{created['id']}/report", headers=headers(owner)).json()
    assert (report["effective_rows"], report["unmatched_total"]) == (1, 1)
    suggested = api.post(
        f"{URL}/suggest-columns", json={"dataset_id": env.table.id}, headers=headers(owner)
    ).json()
    assert suggested["columns"] == ["person", "company"]
    assert (suggested["user"][0]["column"], suggested["user"][0]["user_match"]) == (
        "person",
        "code",
    )


def test_上传新版本只入队_不写数据平面(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    env.s.add(
        LandingJob(
            dataset_id=env.table.id, source="upload", mode="full", actor_id=owner, status="success"
        )
    )
    env.s.flush()
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.append(["person", "company"])
    sheet.append([f"zhangsan{env.tag}", "C9"])
    raw = io.BytesIO()
    book.save(raw)
    response = api.post(
        f"{URL}/{created['id']}/upload",
        files={"file": ("perm.xlsx", raw.getvalue())},
        headers=headers(owner),
    )
    assert response.status_code == 202, response.text
    jobs = env.s.scalar(
        select(func.count()).select_from(LandingJob).where(LandingJob.dataset_id == env.table.id)
    )
    assert jobs == 2


def _permission_book(rows: int, tag: str) -> bytes:
    book = Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.append(["person", "company"])
    for i in range(rows):
        sheet.append([f"p{i}{tag}", "C9"])
    raw = io.BytesIO()
    book.save(raw)
    return raw.getvalue()


def test_个人空间的权限表上传新版本也判断配额(env: Env, api: TestClient) -> None:

    from db.models import SystemLogRetention
    from db.space_models import Space

    owner = env.space.owner_id
    env.s.add(
        LandingJob(
            dataset_id=env.table.id, source="upload", mode="full", actor_id=owner, status="success"
        )
    )
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    env.s.execute(update(Space).where(Space.id == env.space.id).values(kind="personal"))
    quota = env.s.get(SystemLogRetention, 1)
    if quota is None:
        quota = SystemLogRetention(id=1, updated_by="t")
        env.s.add(quota)
    quota.personal_table_rows_max = 2
    env.s.flush()

    def upload(rows: int) -> object:
        return api.post(
            f"{URL}/{created['id']}/upload",
            files={"file": ("perm.xlsx", _permission_book(rows, env.tag))},
            headers=headers(owner),
        )

    def jobs() -> list[LandingJob]:
        return list(
            env.s.scalars(
                select(LandingJob).where(
                    LandingJob.dataset_id == env.table.id, LandingJob.status == "queued"
                )
            )
        )

    over = upload(3)
    assert over.status_code == 413, over.text
    assert over.json()["error"]["params"] == {"kind": "rows", "used": 0, "incoming": 3, "limit": 2}
    assert jobs() == []
    ok = upload(2)
    assert ok.status_code == 202, ok.text

    assert [j.request.get("row_count") for j in jobs()] == [2]


def add_key(env: Env, key_id: str, *, default: bool = False, tenant: str = TENANT) -> None:
    with identity_keys.in_tenant(env.s, tenant):
        env.s.add(
            IdentityKey(
                tenant_id=tenant,
                id=key_id,
                name=key_id,
                is_default=default,
                created_by="t",
                updated_by="t",
            )
        )


def test_新建规则不传匹配方式_用租户默认键(env: Env, api: TestClient) -> None:
    add_key(env, "emp", default=True)
    created = api.post(URL, json=body(env), headers=headers(env.space.owner_id))
    assert created.status_code == 200, created.text
    assert created.json()["user_match"] == "emp"


def test_新建规则不传匹配方式_没有默认键就用_code(env: Env, api: TestClient) -> None:
    add_key(env, "emp")
    created = api.post(URL, json=body(env), headers=headers(env.space.owner_id))
    assert created.status_code == 200, created.text
    assert created.json()["user_match"] == "code"


def test_显式选键和内置匹配照旧可存(env: Env, api: TestClient) -> None:
    add_key(env, "emp")
    owner = env.space.owner_id
    for match in ("emp", "email", "name", "code"):
        created = api.post(URL, json=body(env, user_match=match), headers=headers(owner))
        assert created.status_code == 200, created.text
        assert created.json()["user_match"] == match


def test_规则选的键不存在_422(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    unknown = api.post(URL, json=body(env, user_match="nope"), headers=headers(owner))
    assert unknown.status_code == 422 and "nope" in unknown.text


def test_规则选别的租户的键_422(env: Env, api: TestClient) -> None:
    add_key(env, "foreign", tenant=f"other_{env.tag}")
    owner = env.space.owner_id
    created = api.post(URL, json=body(env, user_match="foreign"), headers=headers(owner))
    assert created.status_code == 422, created.text
    assert env.s.scalars(select(RowPolicy).where(RowPolicy.user_match == "foreign")).all() == []


def test_形状不对的匹配方式_422(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    for bad in ("Emp", "1abc", "has space", "x" * 33):
        response = api.post(URL, json=body(env, user_match=bad), headers=headers(owner))
        assert response.status_code == 422, bad


def test_修改规则时匹配方式不传就保持原样_传了要校验(env: Env, api: TestClient) -> None:
    add_key(env, "emp")
    owner = env.space.owner_id
    created = api.post(URL, json=body(env, user_match="emp"), headers=headers(owner)).json()
    save = {k: v for k, v in body(env).items() if k != "space_id"}
    kept = api.put(
        f"{URL}/{created['id']}", json={**save, "expected_revision": 1}, headers=headers(owner)
    )
    assert kept.status_code == 200 and kept.json()["user_match"] == "emp", kept.text
    bad = api.put(
        f"{URL}/{created['id']}",
        json={**save, "user_match": "nope", "expected_revision": 2},
        headers=headers(owner),
    )
    assert bad.status_code == 422
    assert (
        api.put(
            f"{URL}/{created['id']}",
            json={**save, "user_match": "email", "expected_revision": 2},
            headers=headers(owner),
        ).json()["user_match"]
        == "email"
    )


def test_报告接口带出冲突与重复(env: Env, api: TestClient) -> None:
    add_key(env, "emp")
    for who in ("li", "zhang"):
        env.users[who].manual_keys = {"emp": "same"}
    env.s.flush()
    env.publish([("same", "C1")])
    owner = env.space.owner_id
    created = api.post(URL, json=body(env, user_match="emp"), headers=headers(owner)).json()
    report = api.get(f"{URL}/{created['id']}/report", headers=headers(owner)).json()
    assert [u["reason"] for u in report["unmatched"]] == ["duplicate"]


def test_规则表单的权限键清单_默认键在前_只给本租户_登录用户都能读(
    env: Env, api: TestClient
) -> None:
    add_key(env, "emp")
    add_key(env, "hr", default=True)
    add_key(env, "foreign", tenant=f"other_{env.tag}")

    response = api.get(f"{URL}/identity-keys", headers=headers(env.users["li"].id))
    assert response.status_code == 200, response.text
    assert [(k["id"], k["is_default"]) for k in response.json()] == [("hr", True), ("emp", False)]
    assert api.get(f"{URL}/identity-keys").status_code in (401, 403)


def test_换匹配方式前先看会失去和获得哪些人(env: Env, api: TestClient) -> None:
    t, owner = env.tag, env.space.owner_id
    add_key(env, "emp")
    env.users["zhang"].manual_keys = {"emp": f"zhangsan{t}"}
    env.users["wang1"].manual_keys = {"emp": f"gx{t}"}

    env.s.flush()
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "C2"), (f"gx{t}", "C3")])
    created = api.post(URL, json=body(env, user_match="code"), headers=headers(owner)).json()
    change = api.get(
        f"{URL}/{created['id']}/match-change", params={"user_match": "emp"}, headers=headers(owner)
    )
    assert change.status_code == 200, change.text
    assert change.json() == {
        "user_match": "emp",
        "before_people": 2,
        "after_people": 2,
        "lost": 1,
        "gained": 1,
        "lost_names": [f"李四{t}"],
        "gained_names": [f"王五{t}"],
        "problem": None,
        "scope": None,
    }

    again = api.get(f"{URL}", params={"space_id": env.space.id}, headers=headers(owner)).json()
    assert [p["user_match"] for p in again] == ["code"]


def test_换成同一种匹配方式_没有变化(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    env.publish([(f"zhangsan{env.tag}", "C1")])
    created = api.post(URL, json=body(env, user_match="code"), headers=headers(owner)).json()
    change = api.get(
        f"{URL}/{created['id']}/match-change", params={"user_match": "code"}, headers=headers(owner)
    ).json()
    assert (change["lost"], change["gained"], change["before_people"]) == (0, 0, 1)


def test_匹配方式变化只给有管理行权限的人_键要存在(env: Env, api: TestClient) -> None:
    owner, member = env.space.owner_id, env.users["zhang"].id
    env.publish([(f"zhangsan{env.tag}", "C1")])
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    path = f"{URL}/{created['id']}/match-change"
    assert api.get(path, params={"user_match": "email"}, headers=headers(member)).status_code == 403
    assert api.get(path, params={"user_match": "nope"}, headers=headers(owner)).status_code == 422
    assert api.get(path, headers=headers(owner)).status_code == 422


def test_匹配报告和匹配方式比较是只读的_不锁空间行_归档的空间也能看(
    env: Env, api: TestClient
) -> None:

    owner, member = env.space.owner_id, env.users["zhang"].id
    env.publish([(f"zhangsan{env.tag}", "C1")])
    created = api.post(URL, json=body(env), headers=headers(owner)).json()
    report_url = f"{URL}/{created['id']}/report"
    change_url = f"{URL}/{created['id']}/match-change"

    statements: list[str] = []

    def capture(conn, cursor, statement, parameters, context, executemany) -> None:  # noqa: ANN001
        statements.append(statement)

    bind = env.s.get_bind()
    event.listen(bind, "before_cursor_execute", capture)
    try:
        assert api.get(report_url, headers=headers(owner)).status_code == 200
        assert (
            api.get(change_url, params={"user_match": "code"}, headers=headers(owner)).status_code
            == 200
        )
        assert not [s for s in statements if "FOR UPDATE" in s]

        statements.clear()
        updated = api.delete(f"{URL}/{created['id']}", headers=headers(owner))
        assert updated.status_code == 204, updated.text
        assert [s for s in statements if "FOR UPDATE" in s and "FROM workspace" in s]
    finally:
        event.remove(bind, "before_cursor_execute", capture)

    again = api.post(URL, json=body(env), headers=headers(owner)).json()
    for url, extra in (
        (f"{URL}/{again['id']}/report", {}),
        (f"{URL}/{again['id']}/match-change", {"user_match": "code"}),
    ):
        assert api.get(url, params=extra, headers=headers(member)).status_code == 403

    env.space.archived = True
    env.s.flush()
    assert api.get(f"{URL}/{again['id']}/report", headers=headers(owner)).status_code == 200
    assert api.delete(f"{URL}/{again['id']}", headers=headers(owner)).status_code == 409


def test_按人查行权限_值_看全部_没对上(env: Env, api: TestClient) -> None:

    owner, t = env.space.owner_id, env.tag
    u = {k: env.users[k].id for k in ("zhang", "li", "wang1", "wang2")}
    for key in ("li", "wang1"):
        env.s.add(SpaceMember(space_id=env.space.id, user_id=u[key], actions=[]))
    env.s.flush()
    env.publish([(f"zhangsan{t}", "C2"), (f"zhangsan{t}", "C1"), (f"王五{t}", "C3")])
    by_code = env.policy("code")
    by_code.name = "A 按工号"
    by_name = env.policy("name")
    by_name.name = "B 按名字"
    by_name.unrestricted_members = [{"kind": "user", "id": u["li"]}]
    env.s.flush()

    def person(who: str, actor: str | None = None) -> object:
        return api.get(
            f"{URL}/person",
            params={"space_id": env.space.id, "user_id": u[who]},
            headers=headers(actor or owner),
        )

    assert person("li", actor=u["zhang"]).status_code == 403, "要管理行权限"

    def rows(who: str) -> list[tuple]:
        got = person(who)
        assert got.status_code == 200, got.text
        return [(r["name"], r["status"], r["values"], r["reason"]) for r in got.json()]

    assert rows("zhang") == [
        ("A 按工号", "values", ["C1", "C2"], None),
        ("B 按名字", "unmatched", [], "not_in_table"),
    ]
    assert rows("li") == [
        ("A 按工号", "unmatched", [], "not_in_table"),
        ("B 按名字", "all", [], None),
    ]
    assert rows("wang1") == [
        ("A 按工号", "unmatched", [], "not_in_table"),
        ("B 按名字", "unmatched", [], "ambiguous_name"),
    ]
    assert [r["status"] for r in person("wang2").json()] == ["not_member", "not_member"]
    missing = api.get(
        f"{URL}/person",
        params={"space_id": env.space.id, "user_id": "no-such-user"},
        headers=headers(owner),
    )
    assert missing.status_code == 400


def test_按人查行权限_非成员不给取值(env: Env, api: TestClient) -> None:

    t = env.tag
    env.publish([(f"zhangsan{t}", "C2"), (f"zhangsan{t}", "C1")])
    env.policy("code").name = "A 按工号"
    env.s.execute(
        delete(SpaceMember).where(
            SpaceMember.space_id == env.space.id, SpaceMember.user_id == env.users["zhang"].id
        )
    )
    env.s.flush()
    got = api.get(
        f"{URL}/person",
        params={"space_id": env.space.id, "user_id": env.users["zhang"].id},
        headers=headers(env.space.owner_id),
    )
    assert got.status_code == 200, got.text
    assert [(r["status"], r["values"], r["reason"]) for r in got.json()] == [
        ("not_member", [], None)
    ]
