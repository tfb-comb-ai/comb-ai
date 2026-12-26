from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import duckdb
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text, update

from db.authorization_models import ResourcePolicy, SpaceGroup, SpaceGroupMember
from db.models import (
    ApiClient,
    AppUser,
    CollectionJob,
    CubeModelArtifact,
    DatasetCollection,
    DataVersion,
    SemanticModel,
    TableAsset,
)
from db.row_policy_models import RowPolicy
from db.space_models import SpaceMember
from db.task_models import TaskSchedule
from modules.codebase import inbox
from modules.data_platform.materialize import internal_asset_id
from modules.data_platform.storage import VersionLayout
from modules.governance import row_policy
from modules.governance.tokens import Principal
from tests import test_row_policy_api as api_base
from tests import test_row_policy_values as base
from tests.test_row_policy_values import TENANT, Env

env = base.env
api = api_base.api
headers = api_base.headers
pytestmark = pytest.mark.integration
URL = "/api/v1/row-policies"
UTC = timezone.utc


def table(env: Env, name: str, rows: list[tuple[str, str]] | None, **extra: object) -> TableAsset:

    asset = TableAsset(
        id=str(extra.pop("id", f"tbl_{uuid4().hex[:8]}")),
        tenant_id=TENANT,
        name=name,
        table_name=f"t_{uuid4().hex[:8]}",
        primary_key=["person", "company"],
        columns=[
            {"column": "person", "type": "string", "nullable": False},
            {"column": "company", "type": "string", "nullable": False},
        ],
        space_id=env.space.id,
        **extra,
    )
    env.s.add(asset)
    env.s.flush()
    if rows is not None:
        version(env, asset, rows)
    return asset


def version(
    env: Env, asset: TableAsset, rows: list[tuple[str, str]], at: datetime | None = None
) -> None:
    number = uuid4().hex[:8]
    env.s.query(DataVersion).filter(DataVersion.source_id == asset.id).update({"is_current": False})
    env.s.add(
        DataVersion(
            source_id=asset.id,
            version_id=number,
            path=str(env.root),
            status="ready",
            is_current=True,
            **({"created_at": at} if at else {}),
        )
    )
    env.s.flush()
    layout = VersionLayout(env.root, asset.id, number)
    layout.ensure_directory()
    body = (
        " UNION ALL ".join(f"SELECT '{u}' AS person, '{v}' AS company" for u, v in rows)
        if rows
        else "SELECT ''::VARCHAR AS person, ''::VARCHAR AS company WHERE false"
    )
    duckdb.connect().execute(
        f"COPY ({body}) TO '{layout.table_path(asset.table_name)}' (FORMAT PARQUET)"
    )


def rule(env: Env, asset: TableAsset, name: str = "基金权限") -> RowPolicy:
    policy = RowPolicy(
        id=f"rp_{uuid4().hex[:8]}",
        tenant_id=TENANT,
        space_id=env.space.id,
        name=name,
        dataset_id=asset.id,
        user_column="person",
        user_match="code",
        value_column="company",
        created_by="t",
        updated_by="t",
    )
    env.s.add(policy)
    env.s.flush()
    return policy


def live_model(
    env: Env, name: str, rules: list[tuple[RowPolicy, str]], model: dict | None = None
) -> None:
    model_id = f"m_{uuid4().hex[:8]}"
    choice = {"rules": [{"policy_id": p.id, "member": m} for p, m in rules]}
    artifact = CubeModelArtifact(
        id=f"art_{uuid4().hex[:8]}",
        model_key=f"k_{model_id}",
        semantic_revision="r",
        source_id=model_id,
        version_id="v1",
        definition={"row_policy": choice, "semantic_model": model_id},
        model=model or {},
    )
    env.s.add(artifact)
    env.s.add(
        SemanticModel(
            id=model_id,
            tenant_id=TENANT,
            space_id=env.space.id,
            revision=1,
            draft={"id": model_id, "name": name, "row_policy": choice},
            published_artifact_id=artifact.id,
        )
    )
    env.s.flush()


def compare(api: TestClient, env: Env, policy: RowPolicy, asset: TableAsset, actor: str):
    return api.post(
        f"{URL}/{policy.id}/scope-change",
        json={"dataset_id": asset.id, "user_column": "person", "value_column": "company"},
        headers=headers(actor),
    )


def by_name(scope: dict) -> dict[str, dict]:
    return {p["name"]: p for p in scope["people"]}


def test_换权限表_列出谁多看到谁少看到_非成员只给个数(env: Env, api: TestClient) -> None:
    t = env.tag
    old = table(env, "老表", [(f"zhangsan{t}", "C1"), (f"zhangsan{t}", "C2"), (f"lisi{t}", "C3")])
    new = table(env, "新表", [(f"zhangsan{t}", "C2"), (f"zhangsan{t}", "C4"), (f"lisi{t}", "*")])
    policy = rule(env, old)
    response = compare(api, env, policy, new, env.space.owner_id)
    assert response.status_code == 200, response.text
    scope = response.json()["scope"]
    zhang = by_name(scope)[f"张三{t}"]
    assert (zhang["gained"], zhang["lost"]) == (["C4"], ["C1"])

    assert (scope["changed"], scope["hidden"]) == (2, 1)

    assert (response.json()["lost"], response.json()["gained"]) == (1, 2)
    assert f"李四{t}" not in response.text and f"lisi{t}" not in response.text
    assert scope["models"] == []
    assert (scope["before_problem"], scope["after_problem"]) == (None, None)

    env.s.refresh(policy)
    assert policy.dataset_id == old.id


def test_成员变成看全部_写成星号(env: Env, api: TestClient) -> None:
    t = env.tag
    env.s.add(SpaceMember(space_id=env.space.id, user_id=env.users["li"].id, actions=[]))
    old = table(env, "老表", [(f"lisi{t}", "C3")])
    new = table(env, "新表", [(f"lisi{t}", "*"), (f"lisi{t}", "C3")])
    scope = compare(api, env, rule(env, old), new, env.space.owner_id).json()["scope"]
    li = by_name(scope)[f"李四{t}"]
    assert (li["gained"], li["lost"]) == (["*"], [])


def test_同一模型上别的规则给他空的_这个模型对他没有变化(env: Env, api: TestClient) -> None:
    t = env.tag
    env.s.add(SpaceMember(space_id=env.space.id, user_id=env.users["li"].id, actions=[]))
    old = table(env, "老表", [(f"zhangsan{t}", "C1"), (f"lisi{t}", "C1")])
    new = table(env, "新表", [(f"zhangsan{t}", "C9"), (f"lisi{t}", "C9")])
    region = table(env, "区域表", [(f"zhangsan{t}", "华东")])
    policy = rule(env, old)
    live_model(env, "租赁", [(policy, "company.code"), (rule(env, region, "区域"), "park.region")])
    scope = compare(api, env, policy, new, env.space.owner_id).json()["scope"]
    assert scope["models"] == ["租赁"]

    assert set(by_name(scope)) == {f"张三{t}"}
    assert scope["changed"] == 1


def test_不能管理规则的人看不到差异(env: Env, api: TestClient) -> None:
    t = env.tag
    old = table(env, "老表", [(f"zhangsan{t}", "C1")])
    new = table(env, "新表", [(f"zhangsan{t}", "C2")])
    member = env.users["zhang"].id
    response = compare(api, env, rule(env, old), new, member)
    assert response.status_code == 403
    assert "C2" not in response.text


def test_新表是空的或没有数据_说清楚_不当成没有变化(env: Env, api: TestClient) -> None:
    t = env.tag
    old = table(env, "老表", [(f"zhangsan{t}", "C1")])
    policy = rule(env, old)
    for asset, problem in (
        (table(env, "空表", []), "空的"),
        (table(env, "没数据的表", None), "没有可用的数据版本"),
    ):
        scope = compare(api, env, policy, asset, env.space.owner_id).json()["scope"]
        assert problem in scope["after_problem"]
        assert scope["changed"] == 1
        assert by_name(scope)[f"张三{t}"]["lost"] == ["C1"]


def test_现在的表读不出来也说明(env: Env, api: TestClient) -> None:
    t = env.tag
    policy = rule(env, table(env, "没数据的老表", None))
    scope = compare(
        api, env, policy, table(env, "新表", [(f"zhangsan{t}", "C1")]), env.space.owner_id
    ).json()["scope"]
    assert "没有可用的数据版本" in scope["before_problem"]
    assert by_name(scope)[f"张三{t}"]["gained"] == ["C1"]


def test_新表不合格直接拒绝(env: Env, api: TestClient) -> None:
    t = env.tag
    policy = rule(env, table(env, "老表", [(f"zhangsan{t}", "C1")]))
    path = f"{URL}/{policy.id}/scope-change"
    owner = headers(env.space.owner_id)
    bad = {"dataset_id": "nope", "user_column": "person", "value_column": "company"}
    assert api.post(path, json=bad, headers=owner).status_code == 400
    same = {"dataset_id": policy.dataset_id, "user_column": "person", "value_column": "person"}
    assert api.post(path, json=same, headers=owner).status_code == 400
    missing = {"dataset_id": policy.dataset_id, "user_column": "工号", "value_column": "company"}
    response = api.post(path, json=missing, headers=owner)
    assert response.status_code == 400 and "工号" in response.text


def test_人多值多有上限_截断写明(env: Env, api: TestClient, monkeypatch) -> None:
    t = env.tag
    env.s.add(SpaceMember(space_id=env.space.id, user_id=env.users["li"].id, actions=[]))
    old = table(env, "老表", [(f"zhangsan{t}", "C1"), (f"lisi{t}", "C1")])
    new = table(
        env,
        "新表",
        [(f"zhangsan{t}", "C2"), (f"zhangsan{t}", "C3"), (f"lisi{t}", "C2"), (f"lisi{t}", "C3")],
    )
    policy = rule(env, old)
    monkeypatch.setattr(row_policy, "SCOPE_VALUE_LIMIT", 1)
    monkeypatch.setattr(row_policy, "SCOPE_PEOPLE_LIMIT", 1)
    scope = compare(api, env, policy, new, env.space.owner_id).json()["scope"]
    assert (scope["changed"], len(scope["people"]), scope["more"]) == (2, 1, 1)
    shown = scope["people"][0]
    assert (len(shown["gained"]), shown["gained_more"]) == (1, 1)
    monkeypatch.setattr(row_policy, "SCOPE_CHECK_LIMIT", 1)
    scope = compare(api, env, policy, new, env.space.owner_id).json()["scope"]

    assert (scope["checked"], scope["changed"], scope["truncated"]) == (2, 1, True)


def test_只换匹配方式还走原来的比较(env: Env, api: TestClient) -> None:
    t = env.tag
    policy = rule(env, table(env, "老表", [(f"zhangsan{t}", "C1")]))
    response = api.get(
        f"{URL}/{policy.id}/match-change",
        params={"user_match": "email"},
        headers=headers(env.space.owner_id),
    )
    assert response.status_code == 200
    assert response.json()["scope"] is None


NOW = datetime(2026, 12, 24, 12, 0, tzinfo=UTC)
OLD_PLAN = datetime(2026, 1, 1, tzinfo=UTC)


def internal(env: Env, entry: str = "perm") -> tuple[DatasetCollection, TableAsset]:
    collection = DatasetCollection(
        id=f"ds_{uuid4().hex[:8]}",
        tenant_id=TENANT,
        space_id=env.space.id,
        draft={},
        created_by="t",
        updated_by="t",
    )
    env.s.add(collection)
    env.s.flush()
    asset = table(
        env,
        "人员权限",
        None,
        id=internal_asset_id(collection.id, entry),
        origin="dataset_internal",
        owner_dataset_id=collection.id,
    )
    return collection, asset


def plan(env: Env, collection: DatasetCollection, **extra: object) -> TaskSchedule:
    row = TaskSchedule(
        id=str(uuid4()),
        tenant_id=TENANT,
        space_id=env.space.id,
        kind="dataset",
        target_id=collection.id,
        cron="0 6 * * *",
        timezone="Asia/Shanghai",
        **{"created_at": OLD_PLAN, "updated_at": OLD_PLAN, **extra},
    )
    env.s.add(row)
    env.s.flush()
    return row


def job(env: Env, collection: DatasetCollection, status: str, at: datetime) -> None:
    env.s.add(
        CollectionJob(
            tenant_id=TENANT,
            collection_id=collection.id,
            kind="refresh",
            status=status,
            created_at=at,
            finished_at=at,
        )
    )
    env.s.flush()


def test_没有计划的表是手动维护的_多久不变都不提醒(env: Env) -> None:
    _, asset = internal(env)
    version(env, asset, [("a", "C1")], at=NOW - timedelta(days=90))
    assert row_policy.table_stale(env.s, asset, NOW) is None
    shared = table(env, "共享权限表", None)
    version(env, shared, [("a", "C1")], at=NOW - timedelta(days=90))
    assert row_policy.table_stale(env.s, shared, NOW) is None


def test_错过两次计划时间才算停更(env: Env) -> None:
    collection, asset = internal(env)
    plan(env, collection)

    version(env, asset, [("a", "C1")], at=datetime(2026, 12, 22, 22, 30, tzinfo=UTC))
    second = datetime(2026, 12, 24, 22, 0, tzinfo=UTC)
    assert row_policy.table_stale(env.s, asset, second + timedelta(minutes=59)) is None
    found = row_policy.table_stale(env.s, asset, second + timedelta(hours=1, minutes=1))
    assert found is not None and found[0] == "stale"


def test_设了小时数按小时数算(env: Env) -> None:
    collection, asset = internal(env)
    plan(env, collection, stale_after_hours=6)
    version(env, asset, [("a", "C1")], at=NOW - timedelta(hours=5))
    assert row_policy.table_stale(env.s, asset, NOW) is None
    assert row_policy.table_stale(env.s, asset, NOW + timedelta(hours=2))[0] == "stale"


def test_刷新失败马上提醒_出了新数据就消掉(env: Env) -> None:
    collection, asset = internal(env)
    plan(env, collection)
    version(env, asset, [("a", "C1")], at=NOW - timedelta(hours=3))
    job(env, collection, "failed", NOW - timedelta(hours=1))
    assert row_policy.table_stale(env.s, asset, NOW)[0] == "failed"
    job(env, collection, "cancelled", NOW - timedelta(minutes=30))
    assert row_policy.table_stale(env.s, asset, NOW)[0] == "failed"
    version(env, asset, [("a", "C2")], at=NOW - timedelta(minutes=10))
    job(env, collection, "success", NOW - timedelta(minutes=10))
    assert row_policy.table_stale(env.s, asset, NOW) is None


def test_计划停了按停之前的计划算_删掉计划就不再提醒(env: Env) -> None:
    collection, asset = internal(env)
    row = plan(env, collection, enabled=False)
    version(env, asset, [("a", "C1")], at=NOW - timedelta(days=5))
    assert row_policy.table_stale(env.s, asset, NOW)[0] == "paused"
    env.s.delete(row)
    env.s.flush()
    assert row_policy.table_stale(env.s, asset, NOW) is None


def test_计划只刷别的表_这张表不算按计划刷新(env: Env) -> None:
    collection, asset = internal(env)
    plan(env, collection, tables=["other"])
    version(env, asset, [("a", "C1")], at=NOW - timedelta(days=5))
    assert row_policy.table_stale(env.s, asset, NOW) is None


def principal(user_id: str) -> Principal:
    return Principal(actor_type="user", actor_id=user_id, role="viewer", tenant_id=TENANT)


def test_铃铛只给能管理行权限的人_恢复后消掉(env: Env) -> None:
    collection, asset = internal(env)
    plan(env, collection)
    stale_at = datetime.now(UTC) - timedelta(days=5)
    version(env, asset, [("a", "C1")], at=stale_at)
    policy = rule(env, asset, "人员范围")
    items = inbox._stale_row_policies(env.s, principal(env.space.owner_id))
    assert [(i.kind, i.id, i.title, i.detail, i.stale) for i in items] == [
        ("row_policy_stale", policy.id, "人员范围", "人员权限", "stale")
    ]

    member = inbox._stale_row_policies(env.s, principal(env.users["zhang"].id))
    assert member == []

    table_now = row_policy.load_table(env.s, policy)
    assert not isinstance(table_now, str) and table_now.index == {"a": {"C1"}}
    version(env, asset, [("a", "C2")])
    assert inbox._stale_row_policies(env.s, principal(env.space.owner_id)) == []


def test_换表同时改看全部的人_按改后的名单比(env: Env, api: TestClient) -> None:
    t = env.tag
    li, zhang = env.users["li"].id, env.users["zhang"].id
    env.s.add(SpaceMember(space_id=env.space.id, user_id=li, actions=[]))
    group = SpaceGroup(space_id=env.space.id, id=f"g{t}", name="看全部组")
    env.s.add(group)
    env.s.flush()
    env.s.add(SpaceGroupMember(space_id=env.space.id, group_id=group.id, user_id=zhang))
    rows = [(f"zhangsan{t}", "C1")]
    policy = rule(env, table(env, "老表", rows))
    policy.unrestricted_members = [{"kind": "user", "id": li}]
    env.s.flush()
    same = table(env, "内容一样的新表", rows)
    response = api.post(
        f"{URL}/{policy.id}/scope-change",
        json={
            "dataset_id": same.id,
            "user_column": "person",
            "value_column": "company",
            "unrestricted_members": [{"kind": "group", "id": group.id}],
        },
        headers=headers(env.space.owner_id),
    )
    assert response.status_code == 200, response.text
    people = by_name(response.json()["scope"])
    assert (people[f"李四{t}"]["lost"], people[f"张三{t}"]["gained"]) == (["*"], ["*"])


def test_唯一变化的人排在上限之后也算到(env: Env, api: TestClient, monkeypatch) -> None:
    t = env.tag
    for uid in (f"a1_{t}", f"a2_{t}", f"zz_{t}"):
        env.s.add(AppUser(id=uid, tenant_id=TENANT, code=uid, display_name=uid, enabled=True))
        env.s.add(SpaceMember(space_id=env.space.id, user_id=uid, actions=[]))
    env.s.flush()
    old = table(env, "老表", [(f"a1_{t}", "C1"), (f"a2_{t}", "C1"), (f"zz_{t}", "C1")])
    new = table(env, "新表", [(f"a1_{t}", "C1"), (f"a2_{t}", "C1"), (f"zz_{t}", "C2")])
    monkeypatch.setattr(row_policy, "SCOPE_CHECK_LIMIT", 1)
    scope = compare(api, env, rule(env, old), new, env.space.owner_id).json()["scope"]
    assert (scope["changed"], scope["truncated"]) == (1, False)
    assert [p["id"] for p in scope["people"]] == [f"zz_{t}"]


def test_同名的人带上登录码_登录码和客户端编号相同也算(env: Env, api: TestClient) -> None:
    t = env.tag
    for key in ("wang1", "wang2"):
        env.s.add(SpaceMember(space_id=env.space.id, user_id=env.users[key].id, actions=[]))
    env.s.add(ApiClient(name="同号客户端", client_id=f"wang1{t}", client_secret_hash="x"))
    env.s.flush()
    old = table(env, "老表", [(f"wang1{t}", "C1"), (f"wang2{t}", "C1")])
    new = table(env, "新表", [(f"wang1{t}", "C2"), (f"wang2{t}", "C2")])
    scope = compare(api, env, rule(env, old), new, env.space.owner_id).json()["scope"]
    names = {p["id"]: p["name"] for p in scope["people"]}
    assert names == {
        env.users["wang1"].id: f"王五{t}（wang1{t}）",
        env.users["wang2"].id: f"王五{t}（wang2{t}）",
    }
    assert scope["hidden"] == 1


def test_按姓名匹配_查询次数不随人数增长(env: Env) -> None:
    from sqlalchemy import event

    t = env.tag

    def setup(count: int):
        tag = f"{t}{count}"
        users = [f"n{i}_{tag}" for i in range(count)]
        for uid in users:
            env.s.add(AppUser(id=uid, tenant_id=TENANT, code=uid, display_name=uid, enabled=True))
        env.s.flush()
        old = table(env, "老表", [(u, "C1") for u in users])
        new = table(env, "新表", [(u, "C2") for u in users])
        policy = rule(env, old)
        policy.user_match = "name"
        other = rule(env, table(env, "区域表", [(u, "R") for u in users]), "区域")
        other.user_match = "name"
        env.s.flush()
        live_model(env, f"模型{count}", [(policy, "company.code"), (other, "park.region")])
        return count, policy, new

    def run(case) -> int:
        count, policy, new = case
        statements: list[str] = []
        connection = env.s.connection()

        def seen(*args: object) -> None:
            statements.append(str(args[2]))

        event.listen(connection, "before_cursor_execute", seen)
        try:
            change = row_policy.compare_scope(
                env.s, policy, dataset_id=new.id, user_column="person", value_column="company"
            )
        finally:
            event.remove(connection, "before_cursor_execute", seen)
        assert change.scope is not None and change.scope.changed == count
        return len(statements)

    warm, small, big = setup(2), setup(3), setup(15)
    run(warm)
    assert run(small) == run(big)


def test_比较不锁表(env: Env, api: TestClient) -> None:
    from sqlalchemy import event

    t = env.tag
    old = table(env, "老表", [(f"zhangsan{t}", "C1")])
    new = table(env, "新表", [(f"zhangsan{t}", "C2")])
    policy = rule(env, old)
    statements: list[str] = []
    connection = env.s.connection()

    def seen(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(connection, "before_cursor_execute", seen)
    try:
        assert compare(api, env, policy, new, env.space.owner_id).status_code == 200
    finally:
        event.remove(connection, "before_cursor_execute", seen)
    assert statements and not [s for s in statements if "FOR SHARE" in s or "FOR UPDATE" in s]


def test_调用者用不了的表_比较和换表保存都拒绝(env: Env, api: TestClient) -> None:
    t = env.tag
    zhang = env.users["zhang"].id
    env.s.execute(
        update(SpaceMember)
        .where(SpaceMember.space_id == env.space.id, SpaceMember.user_id == zhang)
        .values(actions=["rowpolicy.manage"])
    )
    old = table(env, "老表", [(f"zhangsan{t}", "C1")])
    closed = table(env, f"封闭表{t}", [(f"zhangsan{t}", f"SECRET{t}")])
    env.s.add(
        ResourcePolicy(space_id=env.space.id, kind="table", resource_id=closed.id, inherit=False)
    )
    env.s.flush()
    policy = rule(env, old)
    response = compare(api, env, policy, closed, zhang)
    assert response.status_code == 400
    assert f"SECRET{t}" not in response.text and f"封闭表{t}" not in response.text

    assert "规则所在空间里的数据集" in response.text and "使用权限" not in response.text
    save = {
        "name": policy.name,
        "dataset_id": closed.id,
        "user_column": "person",
        "value_column": "company",
        "expected_revision": policy.revision,
    }
    assert api.put(f"{URL}/{policy.id}", json=save, headers=headers(zhang)).status_code == 400
    env.s.refresh(policy)
    assert policy.dataset_id == old.id

    env.s.add(
        ResourcePolicy(space_id=env.space.id, kind="table", resource_id=old.id, inherit=False)
    )
    env.s.flush()
    rename = {**save, "name": "改个名", "dataset_id": old.id}
    response = api.put(f"{URL}/{policy.id}", json=rename, headers=headers(zhang))
    assert response.status_code == 200, response.text


def test_旧表新加计划_先给计划两次机会(env: Env) -> None:
    collection, asset = internal(env)
    added = NOW - timedelta(hours=1)
    plan(env, collection, created_at=added, updated_at=added)
    version(env, asset, [("a", "C1")], at=NOW - timedelta(days=30))
    assert row_policy.table_stale(env.s, asset, NOW) is None

    assert row_policy.table_stale(env.s, asset, NOW + timedelta(days=2))[0] == "stale"


def test_没有数据的表新加计划_不马上报(env: Env) -> None:
    collection, asset = internal(env)
    added = NOW - timedelta(hours=1)
    plan(env, collection, created_at=added, updated_at=added)
    assert row_policy.table_stale(env.s, asset, NOW) is None
    assert row_policy.table_stale(env.s, asset, NOW + timedelta(days=2))[0] == "stale"


def test_长期暂停后重新启用_从启用起算(env: Env) -> None:
    collection, asset = internal(env)
    row = plan(env, collection, enabled=False)
    version(env, asset, [("a", "C1")], at=NOW - timedelta(days=60))
    assert row_policy.table_stale(env.s, asset, NOW)[0] == "paused"
    row.enabled, row.updated_at = True, NOW - timedelta(hours=1)
    env.s.flush()
    assert row_policy.table_stale(env.s, asset, NOW) is None


def test_一条坏规则不影响铃铛(env: Env, monkeypatch) -> None:
    broken_collection, broken = internal(env, "broken")
    good_collection, good = internal(env, "good")
    for collection, asset in ((broken_collection, broken), (good_collection, good)):
        plan(env, collection)
        version(env, asset, [("a", "C1")], at=NOW - timedelta(days=5))
    rule(env, broken, "坏规则")
    rule(env, good, "好规则")
    real = row_policy.table_stale

    def flaky(session, asset, now):
        if asset.id == broken.id:
            session.execute(text("SELECT 1/0"))
        return real(session, asset, now)

    monkeypatch.setattr(row_policy, "table_stale", flaky)
    items = inbox._stale_row_policies(env.s, principal(env.space.owner_id))
    assert [i.title for i in items] == ["好规则"]


def test_用不了当前表_换列比较和保存都拒绝_只改名称能存(env: Env, api: TestClient) -> None:
    t = env.tag
    zhang = env.users["zhang"].id
    env.s.execute(
        update(SpaceMember)
        .where(SpaceMember.space_id == env.space.id, SpaceMember.user_id == zhang)
        .values(actions=["rowpolicy.manage"])
    )
    closed = table(env, f"封闭表{t}", [(f"SECRET{t}", f"C{t}")])
    env.s.add(
        ResourcePolicy(space_id=env.space.id, kind="table", resource_id=closed.id, inherit=False)
    )
    env.s.flush()
    policy = rule(env, closed)

    swap = {"user_column": "company", "value_column": "person"}
    response = api.post(f"{URL}/{policy.id}/scope-change", json=swap, headers=headers(zhang))
    assert response.status_code == 400
    assert f"SECRET{t}" not in response.text and f"封闭表{t}" not in response.text
    assert "没有这张权限表的使用权限" in response.text
    save = {
        "name": policy.name,
        "dataset_id": closed.id,
        "expected_revision": policy.revision,
        **swap,
    }
    response = api.put(f"{URL}/{policy.id}", json=save, headers=headers(zhang))
    assert response.status_code == 400 and "没有这张权限表的使用权限" in response.text
    env.s.refresh(policy)
    assert (policy.user_column, policy.value_column) == ("person", "company")
    rename = {
        **save,
        "name": "改个名",
        "user_column": "person",
        "value_column": "company",
        "user_match": "email",
        "unrestricted_members": [],
    }
    response = api.put(f"{URL}/{policy.id}", json=rename, headers=headers(zhang))
    assert response.status_code == 200, response.text


def test_没有代码仓库的空间也收到停更提醒_够不着的空间收不到(env: Env) -> None:
    from db.space_models import Space

    stale_at = datetime.now(UTC) - timedelta(days=5)
    collection, asset = internal(env, "mine")
    plan(env, collection)
    version(env, asset, [("a", "C1")], at=stale_at)
    rule(env, asset, "我的规则")
    home = env.space
    env.space = Space(
        id=str(uuid4()), tenant_id=TENANT, name=f"别人{env.tag}", kind="team", owner_id="nobody"
    )
    env.s.add(env.space)
    env.s.flush()
    try:
        collection, asset = internal(env, "other")
        plan(env, collection)
        version(env, asset, [("a", "C1")], at=stale_at)
        rule(env, asset, "别人的规则")
    finally:
        env.space = home
    items = inbox.load(env.s, principal(home.owner_id)).items
    assert [i.title for i in items if i.kind == "row_policy_stale"] == ["我的规则"]


def test_一条规则用在两个不同类型的成员上_任一为空就看不到(env: Env, api: TestClient) -> None:
    t = env.tag
    env.s.add(SpaceMember(space_id=env.space.id, user_id=env.users["li"].id, actions=[]))
    old = table(env, "老表", [(f"zhangsan{t}", "C1"), (f"lisi{t}", "1")])
    new = table(env, "新表", [(f"zhangsan{t}", "C9"), (f"lisi{t}", "2")])
    policy = rule(env, old)

    model = {
        "cubes": [
            {"name": "company", "dimensions": [{"name": "code", "type": "string", "sql": "code"}]},
            {
                "name": "fund",
                "data_source": "wh_mysql_x",
                "dimensions": [{"name": "id", "type": "number", "sql": "id"}],
            },
        ]
    }
    live_model(env, "基金", [(policy, "company.code"), (policy, "fund.id")], model)
    scope = compare(api, env, policy, new, env.space.owner_id).json()["scope"]
    assert set(by_name(scope)) == {f"李四{t}"}
    li = by_name(scope)[f"李四{t}"]
    assert (li["gained"], li["lost"]) == (["2"], ["1"])


def test_几百人的名单也能比较_有上限(env: Env, api: TestClient) -> None:
    t = env.tag
    people = [
        AppUser(
            id=str(uuid4()),
            tenant_id=TENANT,
            code=f"p{i}_{t}",
            display_name=f"人{i}{t}",
            enabled=True,
        )
        for i in range(200)
    ]
    env.s.add_all(people)
    env.s.flush()
    policy = rule(env, table(env, "老表", [(f"zhangsan{t}", "C1")]))
    new = table(env, "新表", [(f"zhangsan{t}", "C1")])
    members = [{"kind": "user", "id": p.id} for p in people]
    body = {
        "dataset_id": new.id,
        "user_column": "person",
        "value_column": "company",
        "unrestricted_members": members,
    }
    path = f"{URL}/{policy.id}/scope-change"
    response = api.post(path, json=body, headers=headers(env.space.owner_id))
    assert response.status_code == 200, response.text
    assert response.json()["scope"]["changed"] == 200
    too_many = {**body, "unrestricted_members": [*members, {"kind": "user", "id": "x"}]}
    assert api.post(path, json=too_many, headers=headers(env.space.owner_id)).status_code == 422
