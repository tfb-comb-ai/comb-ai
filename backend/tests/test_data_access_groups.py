from __future__ import annotations

from collections.abc import Iterator
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.row_policy import RowPolicyChoice
from contracts.semantic_model import SemanticModelDraft
from core.settings import get_settings
from db.authorization_models import SpaceGroup, SpaceGroupMember
from db.code_models import CodeRepo
from db.models import SemanticModel
from db.row_policy_models import DataAccessGroup, DataAccessOverride
from db.space_models import SpaceMember
from modules.codebase import deploy
from modules.cube_gateway import view_access
from modules.governance.tokens import issue_token
from modules.semantic_models import service
from tests import test_row_policy_values as base
from tests.editions import DIRECTORY_SYNC
from tests.test_row_policy_publish import native
from tests.test_row_policy_values import Env

env = base.env


def _group(env: Env, user: str) -> SpaceGroup:
    group = SpaceGroup(space_id=env.space.id, id=str(uuid4()), name=f"组{uuid4().hex[:6]}")
    env.s.add(group)
    env.s.flush()
    if env.s.get(SpaceMember, (env.space.id, env.users[user].id)) is None:
        env.s.add(SpaceMember(space_id=env.space.id, user_id=env.users[user].id, actions=[]))
        env.s.flush()
    env.s.add(
        SpaceGroupMember(space_id=env.space.id, group_id=group.id, user_id=env.users[user].id)
    )
    env.s.flush()
    return group


@pytest.mark.integration
def test_看全部的人_点名的账号看全部_不查权限表(env: Env) -> None:
    env.publish([(env.users["li"].code, "C1")])
    policy = env.policy()
    assert env.values(policy, "zhang") == frozenset()
    policy.unrestricted_members = [{"kind": "user", "id": env.users["zhang"].id}]
    env.s.flush()
    assert env.values(policy, "zhang") == "*"
    assert env.values(policy, "li") == frozenset({"C1"}), "名单外的人照旧按权限表"


@pytest.mark.integration
def test_看全部的人_用户组里的人看全部(env: Env) -> None:
    env.publish([("nobody", "C1")])
    policy = env.policy()
    group = _group(env, "zhang")
    policy.unrestricted_members = [{"kind": "group", "id": group.id}]
    env.s.flush()
    assert env.values(policy, "zhang") == "*"
    assert env.values(policy, "li") == frozenset()


@pytest.mark.integration
def test_看全部的人_停用的账号不算(env: Env) -> None:
    env.publish([("nobody", "C1")])
    policy = env.policy()
    policy.unrestricted_members = [{"kind": "user", "id": env.users["gone"].id}]
    env.s.flush()
    assert env.values(policy, "gone") == frozenset()


@pytest.mark.integration
def test_看全部的人_接口客户端不算(env: Env) -> None:
    env.publish([("etl", "C1")])
    policy = env.policy()
    policy.unrestricted_members = [{"kind": "user", "id": "etl"}]
    env.s.flush()
    assert env.values(policy, "etl", actor_type="client") == frozenset()


@pytest.mark.integration
def test_调用者所在的访问组_点名或在用户组里(env: Env) -> None:
    group = _group(env, "li")
    direct = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="园区经理",
        members=[{"kind": "user", "id": env.users["zhang"].id}],
        views=[],
        created_by="t",
        updated_by="t",
    )
    via = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="租务",
        members=[{"kind": "group", "id": group.id}],
        views=[],
        created_by="t",
        updated_by="t",
    )
    env.s.add_all([direct, via])
    env.s.flush()
    assert view_access.groups_for(env.s, "default", env.space.id, env.users["zhang"].id) == [
        direct.id
    ]
    assert view_access.groups_for(env.s, "default", env.space.id, env.users["li"].id) == [via.id]
    assert view_access.groups_for(env.s, "default", env.space.id, env.users["wang1"].id) == []
    assert view_access.groups_for(env.s, "other", env.space.id, env.users["zhang"].id) == []


def _native() -> dict:
    model = native()
    model["views"] = [
        {"name": "v_park", "cubes": [{"join_path": "fact", "includes": ["amount"]}]},
        {"name": "v_lease", "cubes": [{"join_path": "fact", "includes": ["amount"]}]},
        {"name": "hidden", "public": False, "cubes": [{"join_path": "fact", "includes": "*"}]},
    ]
    return model


def test_生成策略_没有组包含的视图谁也查不了_不公开的视图不动() -> None:
    model = view_access.policies(_native(), {"v_park": ["dag_a", "dag_b"]})
    views = {v["name"]: v for v in model["views"]}
    assert views["v_park"]["access_policy"] == [
        {"group": "dag_a", "member_level": {"includes": "*"}},
        {"group": "dag_b", "member_level": {"includes": "*"}},
    ]
    assert views["v_lease"]["access_policy"] == [
        {"group": view_access.NOBODY, "member_level": {"includes": "*"}}
    ]
    assert "access_policy" not in views["hidden"]
    assert view_access.policy_groups(model) == sorted(["dag_a", "dag_b", view_access.NOBODY])
    assert view_access.visible(model, ["dag_a"]) == {"v_park", "hidden"}
    assert view_access.visible(model, ["user"]) == {"hidden"}


def test_模型开关_没打开不进语义哈希_打开了进() -> None:
    plain = RowPolicyChoice(unrestricted=True)
    assert "view_access" not in plain.model_dump()
    assert RowPolicyChoice(unrestricted=True, view_access=True).model_dump()["view_access"]


def test_view_groups_随投影草稿存下_验证发布读的是存下的那份() -> None:

    draft = SemanticModelDraft(
        id="m1", name="m", native=_native(), view_groups={"v_park": ["dag_a"]}
    )
    stored = SemanticModelDraft.model_validate(draft.model_dump(mode="json"))
    assert stored.view_groups is not None
    assert [g.group for g in stored.view_groups["v_park"]] == ["dag_a"]


def test_手写了access_policy又打开开关_拒绝(monkeypatch: pytest.MonkeyPatch) -> None:
    model = _native()
    model["views"][0]["access_policy"] = [{"group": "x", "member_level": {"includes": "*"}}]
    draft = SemanticModelDraft(id="m1", name="m", native=model, view_groups={})
    monkeypatch.setattr(service, "_one_source", lambda *a, **k: None)
    monkeypatch.setattr(service, "validate_native", lambda *a, **k: None)
    with pytest.raises(Exception, match="二选一"):
        service.bind_model(None, draft, None)  # type: ignore[arg-type]


URL = "/api/v1/data-access-groups"


@pytest.fixture
def api(env: Env, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_session] = lambda: env.s
    with TestClient(app) as client:
        yield client
    get_settings.cache_clear()


def _headers(actor: str, role: str = "viewer") -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=actor, role=role, tenant_id="default")
    return {"Authorization": "Bearer " + token}


def _model(env: Env, native: dict | None = None) -> str:
    model_id = f"m_{uuid4().hex[:8]}"
    env.s.add(
        SemanticModel(
            id=model_id,
            tenant_id="default",
            space_id=env.space.id,
            revision=1,
            draft={"id": model_id, "name": "m", "native": native or _native()},
        )
    )
    env.s.flush()
    return model_id


@pytest.mark.integration
def test_接口_管理行权限的人能建改删_成员只能看(env: Env, api: TestClient) -> None:
    owner, member = env.space.owner_id, env.users["zhang"].id
    model = _model(env)
    body = {
        "space_id": env.space.id,
        "name": "园区经理",
        "members": [{"kind": "user", "id": member}],
        "views": [{"model": model, "view": "v_park"}, {"model": model, "view": "v_park"}],
    }
    assert api.post(URL, json=body, headers=_headers(member)).status_code == 403
    created = api.post(URL, json=body, headers=_headers(owner))
    assert created.status_code == 200, created.text
    group = created.json()
    assert group["id"].startswith("dag_") and group["views"] == [
        {"model": model, "view": "v_park", "field_mode": "all", "fields": [], "masked": []}
    ]
    assert api.post(URL, json=body, headers=_headers(owner)).status_code == 409, "同名"
    listed = api.get(URL, params={"space_id": env.space.id}, headers=_headers(member))
    assert [g["id"] for g in listed.json()] == [group["id"]]
    save = {k: v for k, v in body.items() if k != "space_id"}
    stale = api.put(
        f"{URL}/{group['id']}", json={**save, "expected_revision": 0}, headers=_headers(owner)
    )
    assert stale.status_code == 409
    ok = api.put(
        f"{URL}/{group['id']}",
        json={**save, "members": [], "expected_revision": 1},
        headers=_headers(owner),
    )
    assert ok.status_code == 200 and ok.json()["members"] == []
    assert api.delete(f"{URL}/{group['id']}", headers=_headers(member)).status_code == 403
    assert api.delete(f"{URL}/{group['id']}", headers=_headers(owner)).status_code == 204


@pytest.mark.integration
def test_接口_视图和人要在这个空间里(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    model = _model(env)

    def post(**extra: object) -> int:
        body = {"space_id": env.space.id, "name": f"g{uuid4().hex[:6]}", **extra}
        return api.post(URL, json=body, headers=_headers(owner)).status_code

    assert post(views=[{"model": model, "view": "nope"}]) == 400
    assert post(views=[{"model": "no_such_model", "view": "v_park"}]) == 400
    assert post(members=[{"kind": "user", "id": "no-such-user"}]) == 400
    assert post(members=[{"kind": "group", "id": "no-such-group"}]) == 400
    assert post(views=[{"model": model, "view": "v_lease"}]) == 200


@pytest.mark.integration
def test_接口_规则的看全部的人_不传等于不动(env: Env, api: TestClient) -> None:
    owner, member = env.space.owner_id, env.users["zhang"].id
    rule = {
        "space_id": env.space.id,
        "name": "权限",
        "dataset_id": env.table.id,
        "user_column": "person",
        "value_column": "company",
        "unrestricted_members": [{"kind": "user", "id": member}],
    }
    created = api.post("/api/v1/row-policies", json=rule, headers=_headers(owner))
    assert created.status_code == 200, created.text
    assert created.json()["unrestricted_members"] == [{"kind": "user", "id": member}]
    save = {k: v for k, v in rule.items() if k not in ("space_id", "unrestricted_members")}
    kept = api.put(
        f"/api/v1/row-policies/{created.json()['id']}",
        json={**save, "expected_revision": 1},
        headers=_headers(owner),
    )
    assert kept.json()["unrestricted_members"] == [{"kind": "user", "id": member}], "老页面不带字段"
    cleared = api.put(
        f"/api/v1/row-policies/{created.json()['id']}",
        json={**save, "unrestricted_members": [], "expected_revision": 2},
        headers=_headers(owner),
    )
    assert cleared.json()["unrestricted_members"] == []


@pytest.mark.integration
def test_接口_只加减人不排部署_改了视图才排(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from modules.codebase import deploy

    calls: list[str] = []
    monkeypatch.setattr(
        deploy,
        "redeploy_for_access_groups",
        lambda session, principal, space: calls.append(space),
    )
    owner, member = env.space.owner_id, env.users["zhang"].id
    model = _model(env)
    views = [{"model": model, "view": "v_park"}]
    created = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": views}, headers=_headers(owner)
    ).json()
    calls.clear()
    env.s.expire_all()
    body = {"name": "g", "views": views, "members": [{"kind": "user", "id": member}]}
    same = api.put(
        f"{URL}/{created['id']}", json={**body, "expected_revision": 1}, headers=_headers(owner)
    )
    assert same.status_code == 200, same.text
    assert calls == [], "只加人不该排部署"
    more = {**body, "views": [*views, {"model": model, "view": "v_lease"}], "expected_revision": 2}
    changed = api.put(f"{URL}/{created['id']}", json=more, headers=_headers(owner))
    assert changed.status_code == 200 and calls == [env.space.id]


def test_字段级_生成member_level_只给和除了() -> None:
    grants = [
        {"group": "dag_b", "includes": ["amount"], "excludes": []},
        {"group": "dag_a", "includes": "*", "excludes": ["amount"]},
        "dag_c",
    ]
    model = view_access.policies(_native(), {"v_park": grants})
    policy = next(v for v in model["views"] if v["name"] == "v_park")["access_policy"]
    assert policy == [
        {"group": "dag_a", "member_level": {"includes": "*", "excludes": ["amount"]}},
        {"group": "dag_b", "member_level": {"includes": ["amount"]}},
        {"group": "dag_c", "member_level": {"includes": "*"}},
    ]


def test_字段级_只给这些字段至少选一个_全部字段时清掉字段() -> None:
    from contracts.row_policy import AccessGroupView

    with pytest.raises(ValueError, match="至少要选一个"):
        AccessGroupView(model="m", view="v", field_mode="include", fields=[])
    assert AccessGroupView(model="m", view="v", field_mode="all", fields=["x"]).fields == []


@pytest.mark.integration
def test_字段级_部署读到每个组的字段设置(env: Env) -> None:
    from modules.governance import access_groups

    group = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="经理",
        members=[],
        views=[
            {"model": "m1", "view": "v_lease", "field_mode": "exclude", "fields": ["rent"]},
            {"model": "m1", "view": "v_park"},
            {"model": "m2", "view": "v_park", "field_mode": "include", "fields": ["area"]},
        ],
        created_by="t",
        updated_by="t",
    )
    env.s.add(group)
    env.s.flush()
    assert access_groups.view_groups(env.s, "default", env.space.id, "m1") == {
        "v_lease": [{"group": group.id, "includes": "*", "excludes": ["rent"]}],
        "v_park": [{"group": group.id, "includes": "*", "excludes": []}],
    }


@pytest.mark.integration
def test_接口_字段要在视图里_清单列出视图和字段(env: Env, api: TestClient) -> None:
    owner = env.space.owner_id
    model = _model(env)

    def post(view: dict) -> int:
        body = {"space_id": env.space.id, "name": f"g{uuid4().hex[:6]}", "views": [view]}
        return api.post(URL, json=body, headers=_headers(owner)).status_code

    base = {"model": model, "view": "v_park"}
    assert post({**base, "field_mode": "exclude", "fields": ["no_such"]}) == 400
    assert post({**base, "field_mode": "include", "fields": []}) == 422
    assert post({**base, "field_mode": "exclude", "fields": ["amount"]}) == 200
    catalog = api.get(f"{URL}/catalog", params={"space_id": env.space.id}, headers=_headers(owner))
    assert catalog.status_code == 200, catalog.text
    mine = next(m for m in catalog.json() if m["model"] == model)
    assert {v["view"]: v["fields"] for v in mine["views"]} == {
        "v_park": ["amount"],
        "v_lease": ["amount"],
    }, "不公开的视图不列"
    park = next(v for v in mine["views"] if v["view"] == "v_park")
    assert park["members"] == [
        {"name": "amount", "title": "", "description": "", "kind": "measure"}
    ]
    assert mine["view_access_enabled"] is False, "生产环境没开视图与字段权限"
    repo = env.s.scalar(select(CodeRepo).where(CodeRepo.space_id == env.space.id))
    if repo is None:
        repo = CodeRepo(
            id=str(uuid4()), tenant_id="default", space_id=env.space.id, created_by=owner
        )
        env.s.add(repo)
        env.s.flush()
    production = deploy.ensure_environment(env.s, repo)
    production.row_policies = {
        **(production.row_policies or {}),
        model: {"unrestricted": True, "view_access": True},
    }
    env.s.flush()
    catalog = api.get(f"{URL}/catalog", params={"space_id": env.space.id}, headers=_headers(owner))
    mine = next(m for m in catalog.json() if m["model"] == model)
    assert mine["view_access_enabled"] is True
    member = env.users["zhang"].id
    denied = api.get(f"{URL}/catalog", params={"space_id": env.space.id}, headers=_headers(member))
    assert denied.status_code == 403


def _titled_native() -> dict:

    return {
        "cubes": [
            {
                "name": "fact",
                "sql_table": "x",
                "dimensions": [
                    {"name": "id", "sql": "{CUBE}.id", "type": "string", "primary_key": True},
                    {
                        "name": "company_name",
                        "sql": "{CUBE}.company_name",
                        "type": "string",
                        "title": "项目公司",
                        "description": "所属项目公司",
                    },
                ],
                "measures": [
                    {"name": "amount", "sql": "{CUBE}.amount", "type": "sum", "title": "合同金额"},
                    {"name": "cnt", "type": "count"},
                ],
                "segments": [{"name": "active", "sql": "{CUBE}.active", "title": "有效"}],
            }
        ],
        "views": [
            {
                "name": "v_park",
                "title": "园区",
                "cubes": [
                    {"join_path": "fact", "includes": ["amount", "company_name", "cnt", "active"]}
                ],
            },
            {
                "name": "v_lease",
                "cubes": [
                    {
                        "join_path": "fact",
                        "includes": [
                            {
                                "name": "company_name",
                                "alias": "company",
                                "title": "公司（视图）",
                                "description": "视图里的说明",
                            },
                            {"name": "amount", "alias": "money"},
                        ],
                    }
                ],
            },
        ],
    }


@pytest.mark.integration
def test_接口_清单带字段中文名说明和维度度量(env: Env, api: TestClient) -> None:
    model = _model(env, _titled_native())
    catalog = api.get(
        f"{URL}/catalog", params={"space_id": env.space.id}, headers=_headers(env.space.owner_id)
    )
    assert catalog.status_code == 200, catalog.text
    views = {v["view"]: v for v in next(m for m in catalog.json() if m["model"] == model)["views"]}
    park = views["v_park"]
    assert park["fields"] == ["active", "amount", "cnt", "company_name"], "老字段不变"
    members = {m["name"]: m for m in park["members"]}
    assert [m["name"] for m in park["members"]] == park["fields"], "和 fields 同序同名"
    assert members["company_name"] == {
        "name": "company_name",
        "title": "项目公司",
        "description": "所属项目公司",
        "kind": "dimension",
    }
    assert members["amount"]["title"] == "合同金额" and members["amount"]["kind"] == "measure"
    assert members["cnt"]["kind"] == "measure" and members["cnt"]["title"] == ""
    assert members["active"]["kind"] == "dimension", "筛选归在维度里，免得树上放不下"
    lease = views["v_lease"]
    assert lease["fields"] == ["company", "money"]
    by_name = {m["name"]: m for m in lease["members"]}
    assert by_name["company"]["title"] == "公司（视图）", "视图里写的中文名优先"
    assert by_name["company"]["description"] == "视图里的说明"
    assert by_name["money"]["title"] == "合同金额", "视图没写就用 cube 里的"
    assert by_name["money"]["kind"] == "measure"


@pytest.mark.integration
def test_接口_只改字段设置也要重新上线(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from modules.codebase import deploy

    calls: list[str] = []
    monkeypatch.setattr(
        deploy,
        "redeploy_for_access_groups",
        lambda session, principal, space: calls.append(space),
    )
    owner = env.space.owner_id
    model = _model(env)
    view = {"model": model, "view": "v_park"}
    created = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": [view]}, headers=_headers(owner)
    ).json()
    calls.clear()
    env.s.expire_all()
    narrowed = {**view, "field_mode": "exclude", "fields": ["amount"]}
    saved = api.put(
        f"{URL}/{created['id']}",
        json={"name": "g", "views": [narrowed], "expected_revision": 1},
        headers=_headers(owner),
    )
    assert saved.status_code == 200, saved.text
    assert calls == [env.space.id]


def test_脱敏_生成member_level排除加member_masking收回() -> None:
    grants = [
        {"group": "dag_a", "includes": "*", "excludes": ["area"], "masked": ["amount"]},
        {"group": "dag_b", "includes": ["amount"], "excludes": [], "masked": ["amount"]},
    ]
    policy = next(
        v for v in view_access.policies(_native(), {"v_park": grants})["views"]
        if v["name"] == "v_park"
    )["access_policy"]  # fmt: skip
    assert policy == [
        {
            "group": "dag_a",
            "member_level": {"includes": "*", "excludes": ["amount", "area"]},
            "member_masking": {"includes": ["amount"]},
        },
        {
            "group": "dag_b",
            "member_level": {"includes": [view_access.NOBODY]},
            "member_masking": {"includes": ["amount"]},
        },
    ]

    assert view_access.grant_of({"group": "g", "includes": "*", "excludes": []}) == {
        "group": "g",
        "includes": "*",
        "excludes": [],
    }


def test_脱敏_同一个字段不能既隐藏又脱敏() -> None:
    from contracts.row_policy import AccessGroupView

    with pytest.raises(ValueError, match="既隐藏又脱敏"):
        AccessGroupView(model="m", view="v", field_mode="exclude", fields=["x"], masked=["x"])
    only = AccessGroupView(model="m", view="v", field_mode="include", fields=["x"], masked=["x"])
    assert only.fields == [] and only.masked == ["x"]


@pytest.mark.integration
def test_接口_脱敏字段要在视图里_改了脱敏要重新上线(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from modules.codebase import deploy

    calls: list[str] = []
    monkeypatch.setattr(
        deploy,
        "redeploy_for_access_groups",
        lambda session, principal, space: calls.append(space),
    )
    owner = env.space.owner_id
    model = _model(env)
    view = {"model": model, "view": "v_park"}
    bad = api.post(
        URL,
        json={"space_id": env.space.id, "name": "x", "views": [{**view, "masked": ["nope"]}]},
        headers=_headers(owner),
    )
    assert bad.status_code == 400
    created = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": [view]}, headers=_headers(owner)
    ).json()
    calls.clear()
    env.s.expire_all()
    saved = api.put(
        f"{URL}/{created['id']}",
        json={"name": "g", "views": [{**view, "masked": ["amount"]}], "expected_revision": 1},
        headers=_headers(owner),
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["views"][0]["masked"] == ["amount"]
    assert calls == [env.space.id]


@pytest.mark.integration
@pytest.mark.skipif(not DIRECTORY_SYNC, reason="这份构建没有目录同步")
def test_接口_按SSO组添加_一次性展开成空间里的人_保存后取数认得出(
    env: Env, api: TestClient
) -> None:

    from db.authorization_models import DirectoryGroup, DirectoryGroupMember
    from db.models import AppUser, OidcProvider

    owner, zhang = env.space.owner_id, env.users["zhang"]
    tag = uuid4().hex[:6]
    provider = f"sso-{tag}"
    env.s.add(
        OidcProvider(
            id=provider,
            tenant_id="default",
            display_name="公司 SSO",
            issuer="https://login.microsoftonline.com/x/v2.0",
            client_id="c",
            client_secret_enc="",
        )
    )
    outsider = AppUser(id=str(uuid4()), tenant_id="default", code=f"out_{tag}", role="viewer")
    env.s.add(outsider)
    env.s.flush()
    for n, user in enumerate([zhang, outsider]):
        user.source_provider_id, user.external_id = provider, f"oid-{tag}-{n}"
    group = DirectoryGroup(
        tenant_id="default", provider_id=provider, external_id=f"g-{tag}", name=f"财务{tag}"
    )
    env.s.add(group)
    env.s.flush()
    env.s.add_all(
        DirectoryGroupMember(group_id=group.id, member_id=m)
        for m in [f"oid-{tag}-0", f"oid-{tag}-1", f"oid-{tag}-nobody"]
    )
    env.s.flush()

    url = f"{URL}/sso-people"
    params = {"space_id": env.space.id, "group_id": group.id}
    assert api.get(url, params=params, headers=_headers(zhang.id)).status_code == 403
    got = api.get(url, params=params, headers=_headers(owner))
    assert got.status_code == 200, got.text
    assert got.json() == {"user_ids": [zhang.id], "outside_space": 1, "without_account": 1}
    missing = api.get(url, params={**params, "group_id": "no-such"}, headers=_headers(owner))
    assert missing.status_code == 400

    listed = api.get(f"/api/v1/spaces/{env.space.id}/directory-groups", headers=_headers(owner))
    assert listed.status_code == 200 and group.id in [g["id"] for g in listed.json()]

    body = {
        "space_id": env.space.id,
        "name": f"财务{tag}",
        "members": [{"kind": "user", "id": uid} for uid in got.json()["user_ids"]],
    }
    saved = api.post(URL, json=body, headers=_headers(owner))
    assert saved.status_code == 200, saved.text
    assert saved.json()["id"] in view_access.groups_for(env.s, "default", env.space.id, zhang.id)


def _rich_native() -> dict:
    return {
        "cubes": [
            {
                "name": "lease",
                "sql_table": "lease_tbl",
                "dimensions": [
                    {"name": "id", "sql": "{CUBE}.id", "type": "string", "primary_key": True},
                    {"name": "park", "sql": "{CUBE}.park", "type": "string"},
                ],
                "measures": [
                    {"name": "rent", "sql": "{CUBE}.rent", "type": "sum"},
                    {"name": "area", "sql": "{CUBE}.area", "type": "sum"},
                ],
            }
        ],
        "views": [
            {
                "name": "v_park",
                "title": "园区汇总",
                "cubes": [{"join_path": "lease", "includes": ["park", "area"]}],
            },
            {
                "name": "v_lease",
                "title": "租约明细",
                "cubes": [{"join_path": "lease", "includes": ["id", "park", "rent", "area"]}],
            },
            {
                "name": "v_extra",
                "title": "经营扩展",
                "cubes": [{"join_path": "lease", "includes": ["park", "rent"]}],
            },
        ],
    }


def _rich_model(
    env: Env, code: str | None = None, *, tenant: str = "default", space_id: str | None = None
) -> str:
    model_id = code or f"m_{uuid4().hex[:8]}"
    sid = space_id or env.space.id
    env.s.add(
        SemanticModel(
            id=model_id,
            tenant_id=tenant,
            space_id=sid,
            revision=1,
            draft={"id": model_id, "name": f"模型{model_id}", "native": _rich_native()},
        )
    )
    env.s.flush()
    return model_id


def test_并集纯函数_与Cube多组规则一致() -> None:
    universe = ["area", "id", "park", "rent"]
    assert view_access.union([]) is None

    inc_union = view_access.union(
        [
            {"includes": ["id", "park"], "excludes": []},
            {"includes": ["park", "area"], "excludes": []},
        ]
    )
    assert inc_union == {"includes": ["area", "id", "park"], "excludes": []}

    exc_inter = view_access.union(
        [
            {"includes": "*", "excludes": ["rent", "area"]},
            {"includes": "*", "excludes": ["rent", "id"]},
        ]
    )
    assert exc_inter == {"includes": "*", "excludes": ["rent"]}

    mixed = view_access.union(
        [
            {"includes": "*", "excludes": ["rent", "area"]},
            {"includes": ["area"], "excludes": []},
        ]
    )
    assert mixed == {"includes": "*", "excludes": ["rent"]}

    unmasked = view_access.union(
        [
            {"includes": "*", "excludes": [], "masked": ["rent"]},
            {"includes": ["rent"], "excludes": []},
        ]
    )
    assert unmasked == {"includes": "*", "excludes": []}

    masked_kept = view_access.union(
        [
            {"includes": "*", "excludes": ["rent"]},
            {"includes": [], "excludes": [], "masked": ["rent"]},
        ]
    )
    assert masked_kept == {"includes": "*", "excludes": [], "masked": ["rent"]}

    star_beats_mask = view_access.union(
        [
            {"includes": "*", "excludes": ["id", "park"]},
            {"includes": ["area"], "excludes": [], "masked": ["rent", "id"]},
        ]
    )
    assert star_beats_mask == {"includes": "*", "excludes": ["park"], "masked": ["id"]}

    samples = [
        {"includes": "*", "excludes": []},
        {"includes": "*", "excludes": ["rent", "id"]},
        {"includes": "*", "excludes": ["id"], "masked": ["rent"]},
        {"includes": ["id", "area"], "excludes": []},
        {"includes": ["park"], "excludes": [], "masked": ["rent", "area"]},
        {"includes": [], "excludes": [], "masked": ["id"]},
    ]
    for i, a in enumerate(samples):
        for b in samples[i:]:
            ra, ma, _ = view_access.resolve_fields(universe, a)
            rb, mb, _ = view_access.resolve_fields(universe, b)
            expected_read = sorted(set(ra) | set(rb))
            expected_mask = sorted((set(ma) | set(mb)) - set(expected_read))
            expected_hide = sorted(set(universe) - set(expected_read) - set(expected_mask))
            merged = view_access.union([a, b])
            assert view_access.resolve_fields(universe, merged) == (
                expected_read,
                expected_mask,
                expected_hide,
            )


@pytest.mark.integration
def test_个人合成组_命名与替换语义_收紧_放宽_禁用_全视图禁用不泄漏原组(env: Env) -> None:
    import hashlib

    from db.row_policy_models import DataAccessOverride
    from modules.governance import access_groups

    zhang, li = env.users["zhang"].id, env.users["li"].id
    m1 = _rich_model(env, f"m1_{env.tag}")

    syn = view_access.user_group(env.space.id, zhang, m1)
    want_hash = hashlib.sha256(f"{env.space.id}\n{zhang}\n{m1}".encode()).hexdigest()[:16]
    assert syn == f"dag_u_{want_hash}" and syn.startswith("dag_")
    assert syn != view_access.user_group(env.space.id, zhang, "other_model")
    assert syn == view_access.user_group(env.space.id, zhang, f"{m1}__deadbeef")

    g_park = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="园区组",
        members=[{"kind": "user", "id": zhang}, {"kind": "user", "id": li}],
        views=[{"model": m1, "view": "v_park", "field_mode": "all", "fields": [], "masked": []}],
        created_by="t",
        updated_by="t",
    )
    g_lease = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="租务全量组",
        members=[{"kind": "user", "id": zhang}],
        views=[{"model": m1, "view": "v_lease", "field_mode": "all", "fields": [], "masked": []}],
        created_by="t",
        updated_by="t",
    )
    env.s.add_all([g_park, g_lease])
    env.s.flush()

    env.s.add_all(
        [
            DataAccessOverride(
                id=f"dao_{uuid4().hex[:16]}",
                tenant_id="default",
                space_id=env.space.id,
                user_id=zhang,
                model=m1,
                view="v_lease",
                field_mode="include",
                fields=["id"],
                masked=["area"],
                denied=False,
                created_by="t",
                updated_by="t",
            ),
            DataAccessOverride(
                id=f"dao_{uuid4().hex[:16]}",
                tenant_id="default",
                space_id=env.space.id,
                user_id=zhang,
                model=m1,
                view="v_extra",
                field_mode="include",
                fields=["park"],
                masked=[],
                denied=False,
                created_by="t",
                updated_by="t",
            ),
            DataAccessOverride(
                id=f"dao_{uuid4().hex[:16]}",
                tenant_id="default",
                space_id=env.space.id,
                user_id=li,
                model=m1,
                view="v_park",
                field_mode="all",
                fields=[],
                masked=[],
                denied=True,
                created_by="t",
                updated_by="t",
            ),
        ]
    )
    env.s.flush()

    vg = access_groups.view_groups(env.s, "default", env.space.id, m1)
    compiled = view_access.policies(_rich_native(), vg)
    by_view = {v["name"]: v["access_policy"] for v in compiled["views"]}

    assert {"group": syn, "member_level": {"includes": "*"}} in by_view["v_park"]
    assert {
        "group": syn,
        "member_level": {"includes": ["id"]},
        "member_masking": {"includes": ["area"]},
    } in by_view["v_lease"]
    assert {"group": syn, "member_level": {"includes": ["park"]}} in by_view["v_extra"]

    li_syn = view_access.user_group(env.space.id, li, m1)
    assert li_syn not in view_access.policy_groups(compiled)
    li_groups = view_access.groups_for(env.s, "default", env.space.id, li, model=m1)
    assert li_groups == [li_syn], "全视图 denied 时也不能回退返回常规访问组"
    assert view_access.visible(compiled, li_groups) == set()


@pytest.mark.integration
def test_无个人覆盖零漂移_别的模型有覆盖也不影响本模型编译键(env: Env) -> None:
    import json

    from db.row_policy_models import DataAccessOverride
    from modules.cube_gateway import registry
    from modules.governance import access_groups

    zhang = env.users["zhang"].id
    m1 = _rich_model(env, f"m1_{env.tag}")
    m2 = _rich_model(env, f"m2_{env.tag}")
    g = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="分析师组",
        members=[{"kind": "user", "id": zhang}],
        views=[
            {
                "model": m1,
                "view": "v_lease",
                "field_mode": "exclude",
                "fields": ["rent"],
                "masked": ["area"],
            },
            {"model": m2, "view": "v_park", "field_mode": "all", "fields": [], "masked": []},
        ],
        created_by="t",
        updated_by="t",
    )
    env.s.add(g)
    env.s.flush()

    def compile_snapshot(code: str) -> tuple[str, str, str]:
        vg = access_groups.view_groups(env.s, "default", env.space.id, code)
        compiled = view_access.policies(_rich_native(), vg)
        semantic_view_access = {
            view: sorted(
                (view_access.grant_of(grant) for grant in grants), key=lambda item: item["group"]
            )
            for view, grants in sorted(vg.items())
        }
        return (
            json.dumps(vg, sort_keys=True, ensure_ascii=False),
            json.dumps(compiled, sort_keys=True, ensure_ascii=False),
            registry.digest({"native": compiled, "view_access": semantic_view_access}),
        )

    baseline = compile_snapshot(m1)

    ov_m2 = DataAccessOverride(
        id=f"dao_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        user_id=zhang,
        model=m2,
        view="v_park",
        denied=True,
        created_by="t",
        updated_by="t",
    )
    env.s.add(ov_m2)
    env.s.flush()
    assert compile_snapshot(m1) == baseline

    ov_m1 = DataAccessOverride(
        id=f"dao_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        user_id=zhang,
        model=m1,
        view="v_lease",
        field_mode="include",
        fields=["id"],
        created_by="t",
        updated_by="t",
    )
    env.s.add(ov_m1)
    env.s.flush()
    assert compile_snapshot(m1)[2] != baseline[2]

    env.s.delete(ov_m1)
    env.s.flush()
    assert compile_snapshot(m1) == baseline


@pytest.mark.integration
def test_运行时_groups_for_与_execution_和_decide_传入model(env: Env) -> None:
    from db.models import SemanticModelRelease
    from db.row_policy_models import DataAccessOverride
    from modules.cube_gateway import execution, registry
    from modules.governance import access_groups, row_policy

    zhang, li = env.users["zhang"].id, env.users["li"].id
    env.s.add(SpaceMember(space_id=env.space.id, user_id=li, actions=["models.view"]))
    m1 = _rich_model(env, f"m1_{env.tag}")
    m2 = _rich_model(env, f"m2_{env.tag}")

    g = DataAccessGroup(
        id=f"dag_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        name="公用组",
        members=[{"kind": "user", "id": zhang}, {"kind": "user", "id": li}],
        views=[
            {"model": m1, "view": "v_park"},
            {"model": m2, "view": "v_park"},
        ],
        created_by="t",
        updated_by="t",
    )
    ov = DataAccessOverride(
        id=f"dao_{uuid4().hex[:16]}",
        tenant_id="default",
        space_id=env.space.id,
        user_id=zhang,
        model=m1,
        view="v_park",
        field_mode="include",
        fields=["park"],
        created_by="t",
        updated_by="t",
    )
    env.s.add_all([g, ov])
    env.s.flush()

    syn = view_access.user_group(env.space.id, zhang, m1)
    assert view_access.groups_for(env.s, "default", env.space.id, zhang, model=m1) == [syn]
    assert view_access.groups_for(
        env.s, "default", env.space.id, zhang, model=f"{m1}__abcd1234"
    ) == [syn]
    assert view_access.groups_for(env.s, "default", env.space.id, zhang, model=m2) == [g.id]
    assert view_access.groups_for(env.s, "default", env.space.id, zhang) == [g.id]
    assert view_access.groups_for(env.s, "default", env.space.id, li, model=m1) == [g.id]

    vg1 = access_groups.view_groups(env.s, "default", env.space.id, m1)
    compiled1 = view_access.policies(_rich_native(), vg1)
    art1 = registry.Artifact(
        id=f"art_{uuid4().hex[:16]}",
        semantic_revision="rev1",
        source_id=env.table.id,
        version_id="v1",
        definition={
            "semantic_model": m1,
            "row_policy": {"unrestricted": True, "view_access": True},
        },
        model=compiled1,
        model_key="k" * 64,
    )
    vg2 = access_groups.view_groups(env.s, "default", env.space.id, m2)
    compiled2 = view_access.policies(_rich_native(), vg2)
    art2 = registry.Artifact(
        id=f"art_{uuid4().hex[:16]}",
        semantic_revision="rev2",
        source_id=env.table.id,
        version_id="v1",
        definition={
            "semantic_model": m2,
            "row_policy": {"unrestricted": True, "view_access": True},
        },
        model=compiled2,
        model_key="h" * 64,
    )

    assert execution._access_groups(
        env.s, art1, {"tenant": "default", "actor": zhang, "actor_type": "user"}
    ) == [syn]
    assert execution._access_groups(
        env.s, art2, {"tenant": "default", "actor": zhang, "actor_type": "user"}
    ) == [g.id]
    assert execution._access_groups(
        env.s, art1, {"tenant": "default", "actor": li, "actor_type": "user", "view_as": zhang}
    ) == [syn]

    from db.models import AppUser, CubeModelArtifact

    env.s.add(
        AppUser(
            id=env.space.owner_id,
            tenant_id="default",
            code=f"own_{env.tag}",
            role="admin",
        )
    )

    env.s.add(
        CubeModelArtifact(
            id=art1.id,
            model_key=art1.compilation_key,
            semantic_revision="rev1",
            source_id=env.table.id,
            version_id="v1",
            definition=art1.definition,
            model=art1.model,
        )
    )
    env.s.flush()
    m1_row = env.s.get(SemanticModel, m1)
    assert m1_row is not None
    rel_id = f"rel_{uuid4().hex[:12]}"
    env.s.add(
        SemanticModelRelease(
            id=rel_id,
            model_id=m1,
            semantic_revision="rev1",
            artifact_id=art1.id,
            cube_metadata={},
        )
    )
    env.s.flush()
    m1_row.published_release_id = rel_id
    m1_row.published_artifact_id = art1.id
    env.s.flush()
    registry._FETCHED[art1.id] = art1
    try:
        dec_zhang = row_policy.decide(
            env.s,
            tenant="default",
            actor=env.space.owner_id,
            actor_type="user",
            artifact_id=art1.id,
            model_key=art1.compilation_key,
            view_as=zhang,
        )
        assert dec_zhang.groups == [syn]
        dec_li = row_policy.decide(
            env.s,
            tenant="default",
            actor=env.space.owner_id,
            actor_type="user",
            artifact_id=art1.id,
            model_key=art1.compilation_key,
            view_as=li,
        )
        assert dec_li.groups == [g.id]

        env.s.delete(ov)
        env.s.flush()
        assert view_access.groups_for(env.s, "default", env.space.id, zhang, model=m1) == [g.id]
        assert view_access.groups_for(
            env.s, "default", env.space.id, zhang, model=m1, compiled=compiled1
        ) == [syn]
        assert execution._access_groups(
            env.s, art1, {"tenant": "default", "actor": zhang, "actor_type": "user"}
        ) == [syn]
        dec_after = row_policy.decide(
            env.s,
            tenant="default",
            actor=env.space.owner_id,
            actor_type="user",
            artifact_id=art1.id,
            model_key=art1.compilation_key,
            view_as=zhang,
        )
        assert dec_after.groups == [syn]
    finally:
        registry._FETCHED.pop(art1.id, None)


@pytest.mark.integration
def test_接口_个人覆盖增删改_有效权限计算_成员变动联动重新上线(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from types import SimpleNamespace

    from modules.codebase import deploy

    seq = 0
    calls: list[str] = []

    def fake_redeploy(session, principal, space: str):
        nonlocal seq
        seq += 1
        calls.append(space)
        return SimpleNamespace(id=f"dep_{seq}")

    monkeypatch.setattr(deploy, "redeploy_for_access_groups", fake_redeploy)
    owner = env.space.owner_id
    zhang, li, wang = env.users["zhang"].id, env.users["li"].id, env.users["wang1"].id
    m1 = _rich_model(env, f"m1_{env.tag}")

    g_mgr = api.post(
        URL,
        json={
            "space_id": env.space.id,
            "name": "经理组",
            "members": [{"kind": "user", "id": zhang}],
            "views": [
                {"model": m1, "view": "v_lease", "field_mode": "exclude", "fields": ["rent"]},
                {"model": m1, "view": "v_park", "field_mode": "all"},
            ],
        },
        headers=_headers(owner),
    ).json()
    g_mask = api.post(
        URL,
        json={
            "space_id": env.space.id,
            "name": "脱敏组",
            "members": [{"kind": "user", "id": zhang}],
            "views": [
                {
                    "model": m1,
                    "view": "v_lease",
                    "field_mode": "exclude",
                    "fields": ["id"],
                    "masked": ["rent"],
                }
            ],
        },
        headers=_headers(owner),
    ).json()

    assert (
        api.get(
            f"{URL}/effective",
            params={"space_id": env.space.id, "user_id": zhang, "model": m1},
            headers=_headers(zhang),
        ).status_code
        == 403
    )
    assert (
        api.post(
            f"{URL}/overrides",
            json={"space_id": env.space.id, "user_id": zhang, "model": m1, "view": "v_lease"},
            headers=_headers(zhang),
        ).status_code
        == 403
    )

    eff0 = api.get(
        f"{URL}/effective",
        params={"space_id": env.space.id, "user_id": zhang, "model": m1},
        headers=_headers(owner),
    )
    assert eff0.status_code == 200, eff0.text
    body0 = eff0.json()
    assert body0["has_override"] is False and body0["synthetic_group"] is None
    views0 = {v["view"]: v for v in body0["views"]}
    assert views0["v_lease"]["source"] == "groups"
    assert views0["v_lease"]["readable_fields"] == ["area", "id", "park"]
    assert views0["v_lease"]["masked_fields"] == ["rent"]
    assert views0["v_lease"]["hidden_fields"] == []
    assert sorted(views0["v_lease"]["groups"]) == sorted([g_mgr["id"], g_mask["id"]])
    assert views0["v_extra"]["source"] == "none" and views0["v_extra"]["accessible"] is False

    assert views0["v_lease"]["group_accessible"] is None
    assert views0["v_lease"]["group_readable_fields"] is None

    assert (
        api.post(
            f"{URL}/overrides",
            json={
                "space_id": env.space.id,
                "user_id": zhang,
                "model": m1,
                "view": "v_lease",
                "field_mode": "include",
                "fields": ["no_such"],
            },
            headers=_headers(owner),
        ).status_code
        == 400
    )
    assert (
        api.post(
            f"{URL}/overrides",
            json={
                "space_id": env.space.id,
                "user_id": zhang,
                "model": m1,
                "view": "v_lease",
                "field_mode": "include",
                "fields": [],
            },
            headers=_headers(owner),
        ).status_code
        == 422
    )

    calls.clear()
    created = api.post(
        f"{URL}/overrides",
        json={
            "space_id": env.space.id,
            "user_id": zhang,
            "model": m1,
            "view": "v_lease",
            "field_mode": "include",
            "fields": ["id"],
            "masked": ["area"],
        },
        headers=_headers(owner),
    )
    assert created.status_code == 200, created.text
    ov = created.json()
    assert ov["id"].startswith("dao_") and ov["deployment_id"] == f"dep_{seq}"
    assert calls == [env.space.id]

    assert (
        api.post(
            f"{URL}/overrides",
            json={"space_id": env.space.id, "user_id": zhang, "model": m1, "view": "v_lease"},
            headers=_headers(owner),
        ).status_code
        == 409
    )

    eff1 = api.get(
        f"{URL}/effective",
        params={"space_id": env.space.id, "user_id": zhang, "model": m1},
        headers=_headers(owner),
    ).json()
    assert eff1["has_override"] is True
    assert eff1["synthetic_group"] == view_access.user_group(env.space.id, zhang, m1)
    v_lease_1 = next(v for v in eff1["views"] if v["view"] == "v_lease")
    assert v_lease_1["source"] == "override" and v_lease_1["override_id"] == ov["id"]
    assert v_lease_1["readable_fields"] == ["id"]
    assert v_lease_1["masked_fields"] == ["area"]
    assert v_lease_1["hidden_fields"] == ["park", "rent"]

    assert v_lease_1["group_accessible"] is True
    assert v_lease_1["group_readable_fields"] == ["area", "id", "park"]
    assert v_lease_1["group_masked_fields"] == ["rent"]
    assert next(v for v in eff1["views"] if v["view"] == "v_park")["group_accessible"] is None

    assert (
        api.put(
            f"{URL}/overrides/{ov['id']}",
            json={"denied": True, "expected_revision": 0},
            headers=_headers(owner),
        ).status_code
        == 409
    )
    calls.clear()
    updated = api.put(
        f"{URL}/overrides/{ov['id']}",
        json={"denied": True, "field_mode": "include", "fields": ["id"], "expected_revision": 1},
        headers=_headers(owner),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["denied"] is True and updated.json()["fields"] == []
    assert updated.json()["deployment_id"] == f"dep_{seq}" and calls == [env.space.id]

    eff2 = api.get(
        f"{URL}/effective",
        params={"space_id": env.space.id, "user_id": zhang, "model": m1},
        headers=_headers(owner),
    ).json()
    v_lease_2 = next(v for v in eff2["views"] if v["view"] == "v_lease")
    assert v_lease_2["accessible"] is False and v_lease_2["readable_fields"] == []
    assert v_lease_2["group_accessible"] is True
    assert v_lease_2["group_readable_fields"] == ["area", "id", "park"]

    calls.clear()
    for who, code in ((zhang, 403), (li, 404)):
        assert (
            api.put(
                f"{URL}/overrides/{ov['id']}",
                json={"field_mode": "all", "expected_revision": 2},
                headers=_headers(who),
            ).status_code
            == code
        )
        assert api.delete(f"{URL}/overrides/{ov['id']}", headers=_headers(who)).status_code == code
    assert calls == []

    calls.clear()
    env.s.expire_all()
    r_no_ov = api.put(
        f"{URL}/{g_mgr['id']}",
        json={
            "name": g_mgr["name"],
            "members": [{"kind": "user", "id": zhang}, {"kind": "user", "id": wang}],
            "views": g_mgr["views"],
            "expected_revision": g_mgr["revision"],
        },
        headers=_headers(owner),
    )
    assert r_no_ov.status_code == 200 and r_no_ov.json()["deployment_id"] is None
    assert calls == []

    r_direct_ov = api.put(
        f"{URL}/{g_mgr['id']}",
        json={
            "name": g_mgr["name"],
            "members": [{"kind": "user", "id": wang}],
            "views": g_mgr["views"],
            "expected_revision": r_no_ov.json()["revision"],
        },
        headers=_headers(owner),
    )
    assert r_direct_ov.status_code == 200
    assert r_direct_ov.json()["deployment_id"] == f"dep_{seq}"
    assert calls == [env.space.id]

    calls.clear()
    sg = _group(env, "zhang")
    r_group_ov = api.put(
        f"{URL}/{g_mgr['id']}",
        json={
            "name": g_mgr["name"],
            "members": [{"kind": "user", "id": wang}, {"kind": "group", "id": sg.id}],
            "views": g_mgr["views"],
            "expected_revision": r_direct_ov.json()["revision"],
        },
        headers=_headers(owner),
    )
    assert r_group_ov.status_code == 200
    assert r_group_ov.json()["deployment_id"] == f"dep_{seq}"
    assert calls == [env.space.id]

    calls.clear()
    deleted = api.delete(f"{URL}/overrides/{ov['id']}", headers=_headers(owner))
    assert deleted.status_code == 200
    assert deleted.json()["deployment_id"] == f"dep_{seq}" and calls == [env.space.id]
    listed = api.get(
        f"{URL}/overrides",
        params={"space_id": env.space.id},
        headers=_headers(li if False else zhang),
    )
    assert listed.status_code == 200 and listed.json() == []


@pytest.mark.integration
def test_跨租户隔离_非默认租户可用_且看不到也不能改别的租户的访问组和个人覆盖(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:

    from sqlalchemy.orm import Session

    from db.models import AppUser
    from db.space_models import Space

    tag = uuid4().hex[:6]
    ta, tb = f"t_a_{tag}", f"t_b_{tag}"
    bind = env.s.get_bind()

    with Session(bind, join_transaction_mode="create_savepoint", expire_on_commit=False) as setup:
        ua_owner = AppUser(id=str(uuid4()), tenant_id=ta, code=f"oa_{tag}", role="admin")
        ua_member = AppUser(id=str(uuid4()), tenant_id=ta, code=f"ma_{tag}", role="viewer")
        ub_owner = AppUser(id=str(uuid4()), tenant_id=tb, code=f"ob_{tag}", role="admin")
        setup.add_all([ua_owner, ua_member, ub_owner])
        setup.flush()
        sa = Space(
            id=str(uuid4()), tenant_id=ta, name=f"空间A{tag}", kind="team", owner_id=ua_owner.id
        )
        sb = Space(
            id=str(uuid4()), tenant_id=tb, name=f"空间B{tag}", kind="team", owner_id=ub_owner.id
        )
        setup.add_all([sa, sb])
        setup.flush()
        setup.add(SpaceMember(space_id=sa.id, user_id=ua_member.id, actions=[]))
        setup.info["tenant_id"] = ta
        ma = f"ma_model__{uuid4().hex[:8]}"
        setup.add(
            SemanticModel(
                id=ma,
                tenant_id=ta,
                space_id=sa.id,
                revision=1,
                draft={"id": ma, "name": "A模型", "native": _rich_native()},
            )
        )
        setup.flush()
        setup.info["tenant_id"] = tb
        mb = f"mb_model__{uuid4().hex[:8]}"
        setup.add(
            SemanticModel(
                id=mb,
                tenant_id=tb,
                space_id=sb.id,
                revision=1,
                draft={"id": mb, "name": "B模型", "native": _rich_native()},
            )
        )
        setup.commit()

    def per_request_session() -> Iterator[Session]:
        s = Session(bind, join_transaction_mode="create_savepoint")
        try:
            yield s
            s.commit()
        except Exception:
            s.rollback()
            raise
        finally:
            s.close()

    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    app = create_app()
    app.dependency_overrides[get_session] = per_request_session

    def auth(uid: str, tenant: str, role: str = "admin") -> dict[str, str]:
        tok = issue_token(actor_type="user", actor_id=uid, role=role, tenant_id=tenant)
        return {"Authorization": f"Bearer {tok}"}

    with TestClient(app) as client:
        cat_a = client.get(
            f"{URL}/catalog", params={"space_id": sa.id}, headers=auth(ua_owner.id, ta)
        )
        assert cat_a.status_code == 200, cat_a.text
        assert [m["model"] for m in cat_a.json()] == ["ma_model"]

        grp_a = client.post(
            URL,
            json={
                "space_id": sa.id,
                "name": "A组",
                "members": [{"kind": "user", "id": ua_member.id}],
                "views": [{"model": "ma_model", "view": "v_park"}],
            },
            headers=auth(ua_owner.id, ta),
        )
        assert grp_a.status_code == 200, grp_a.text
        gid_a = grp_a.json()["id"]

        ov_a = client.post(
            f"{URL}/overrides",
            json={
                "space_id": sa.id,
                "user_id": ua_member.id,
                "model": "ma_model",
                "view": "v_lease",
                "field_mode": "include",
                "fields": ["id"],
            },
            headers=auth(ua_owner.id, ta),
        )
        assert ov_a.status_code == 200, ov_a.text
        oid_a = ov_a.json()["id"]

        eff_a = client.get(
            f"{URL}/effective",
            params={"space_id": sa.id, "user_id": ua_member.id, "model": "ma_model"},
            headers=auth(ua_owner.id, ta),
        )
        assert eff_a.status_code == 200 and eff_a.json()["has_override"] is True

        hb = auth(ub_owner.id, tb)
        assert client.get(URL, params={"space_id": sa.id}, headers=hb).status_code in (403, 404)
        assert client.get(
            f"{URL}/overrides", params={"space_id": sa.id}, headers=hb
        ).status_code in (403, 404)
        assert client.get(f"{URL}/catalog", params={"space_id": sa.id}, headers=hb).status_code in (
            403,
            404,
        )
        assert client.get(
            f"{URL}/effective",
            params={"space_id": sa.id, "user_id": ua_member.id, "model": "ma_model"},
            headers=hb,
        ).status_code in (403, 404)
        assert (
            client.put(
                f"{URL}/{gid_a}",
                json={"name": "篡改", "expected_revision": 1},
                headers=hb,
            ).status_code
            == 404
        )
        assert client.delete(f"{URL}/{gid_a}", headers=hb).status_code == 404
        assert (
            client.put(
                f"{URL}/overrides/{oid_a}",
                json={"denied": True, "expected_revision": 1},
                headers=hb,
            ).status_code
            == 404
        )
        assert client.delete(f"{URL}/overrides/{oid_a}", headers=hb).status_code == 404

        cross_user = client.post(
            f"{URL}/overrides",
            json={
                "space_id": sb.id,
                "user_id": ua_member.id,
                "model": "mb_model",
                "view": "v_park",
            },
            headers=hb,
        )
        assert cross_user.status_code == 400
    get_settings.cache_clear()


def _batch_setup(env: Env, monkeypatch: pytest.MonkeyPatch) -> tuple[list[str], str, str]:
    from types import SimpleNamespace

    from modules.codebase import deploy

    calls: list[str] = []

    def fake_redeploy(session, principal, space: str):
        calls.append(space)
        return SimpleNamespace(id=f"dep_{len(calls)}")

    monkeypatch.setattr(deploy, "redeploy_for_access_groups", fake_redeploy)
    return calls, env.users["zhang"].id, _rich_model(env, f"mb_{env.tag}")


def _person_overrides(api: TestClient, env: Env, user: str) -> list[dict]:
    got = api.get(
        f"{URL}/overrides",
        params={"space_id": env.space.id, "user_id": user},
        headers=_headers(env.space.owner_id),
    )
    return sorted(got.json(), key=lambda o: o["view"])


def _seed(api: TestClient, env: Env, user: str, model: str, view: str, **extra: object) -> dict:
    created = api.post(
        f"{URL}/overrides",
        json={"space_id": env.space.id, "user_id": user, "model": model, "view": view, **extra},
        headers=_headers(env.space.owner_id),
    )
    assert created.status_code == 200, created.text
    return created.json()


@pytest.mark.integration
def test_按人批量保存_混合三种动作只排一单部署(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls, zhang, model = _batch_setup(env, monkeypatch)
    park = _seed(api, env, zhang, model, "v_park", denied=True)
    lease = _seed(api, env, zhang, model, "v_lease", field_mode="include", fields=["park"])
    calls.clear()
    body = {
        "space_id": env.space.id,
        "user_id": zhang,
        "items": [
            {"model": model, "view": "v_park", "action": "inherit", "expected_revision": 1},
            {
                "model": model,
                "view": "v_lease",
                "action": "set",
                "field_mode": "include",
                "fields": ["park", "area"],
                "masked": ["rent"],
                "expected_revision": 1,
            },
            {"model": model, "view": "v_extra", "action": "deny", "expected_revision": 0},
        ],
    }
    assert api.put(f"{URL}/overrides/person", json=body, headers=_headers(zhang)).status_code == 403
    saved = api.put(f"{URL}/overrides/person", json=body, headers=_headers(env.space.owner_id))
    assert saved.status_code == 200, saved.text
    assert calls == [env.space.id], "几个视图一起改只上线一次"
    assert saved.json()["deployment_id"] == "dep_1"
    now = _person_overrides(api, env, zhang)
    assert [(o["view"], o["denied"], o["fields"], o["masked"], o["revision"]) for o in now] == [
        ("v_extra", True, [], [], 1),
        ("v_lease", False, ["park", "area"], ["rent"], 2),
    ]
    assert now[1]["id"] == lease["id"] and park["id"] not in {o["id"] for o in now}
    assert sorted(o["view"] for o in saved.json()["overrides"]) == ["v_extra", "v_lease"]

    bad = {**body, "items": [{"model": model, "view": "nope", "action": "deny"}]}
    assert (
        api.put(
            f"{URL}/overrides/person", json=bad, headers=_headers(env.space.owner_id)
        ).status_code
        == 400
    )
    dup = {**body, "items": [body["items"][2], body["items"][2]]}
    assert (
        api.put(
            f"{URL}/overrides/person", json=dup, headers=_headers(env.space.owner_id)
        ).status_code
        == 400
    )


@pytest.mark.integration
def test_按人批量保存_一条版本过期整批不写(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls, zhang, model = _batch_setup(env, monkeypatch)
    _seed(api, env, zhang, model, "v_park", denied=True)
    _seed(api, env, zhang, model, "v_lease", field_mode="include", fields=["park"])
    before = _person_overrides(api, env, zhang)
    calls.clear()
    for stale in (
        {"model": model, "view": "v_lease", "action": "inherit", "expected_revision": 5},
        {"model": model, "view": "v_park", "action": "set", "expected_revision": 0},
        {"model": model, "view": "v_extra", "action": "inherit", "expected_revision": 1},
    ):
        body = {
            "space_id": env.space.id,
            "user_id": zhang,
            "items": [
                {"model": model, "view": "v_extra", "action": "deny", "expected_revision": 0},
                stale,
            ]
            if stale["view"] != "v_extra"
            else [stale],
        }
        got = api.put(f"{URL}/overrides/person", json=body, headers=_headers(env.space.owner_id))
        assert got.status_code == 409, got.text
        assert _person_overrides(api, env, zhang) == before, "一条都不写"
    assert calls == []


@pytest.mark.integration
def test_按人批量保存_没有变化不排部署(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls, zhang, model = _batch_setup(env, monkeypatch)
    _seed(api, env, zhang, model, "v_lease", field_mode="include", fields=["park", "area"])
    calls.clear()
    env.s.expire_all()
    body = {
        "space_id": env.space.id,
        "user_id": zhang,
        "items": [
            {
                "model": model,
                "view": "v_lease",
                "action": "set",
                "field_mode": "include",
                "fields": ["area", "park"],
                "expected_revision": 1,
            },
            {"model": model, "view": "v_park", "action": "inherit", "expected_revision": 0},
        ],
    }
    saved = api.put(f"{URL}/overrides/person", json=body, headers=_headers(env.space.owner_id))
    assert saved.status_code == 200, saved.text
    assert calls == [] and saved.json()["deployment_id"] is None
    assert [o["revision"] for o in _person_overrides(api, env, zhang)] == [1], "没变不加版本"


@pytest.mark.integration
def test_有效权限_个人设置的视图没有任何访问组覆盖时_组给的是不可用(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    _calls, zhang, model = _batch_setup(env, monkeypatch)
    _seed(api, env, zhang, model, "v_extra", field_mode="include", fields=["park"])
    eff = api.get(
        f"{URL}/effective",
        params={"space_id": env.space.id, "user_id": zhang, "model": model},
        headers=_headers(env.space.owner_id),
    )
    assert eff.status_code == 200, eff.text
    extra = next(v for v in eff.json()["views"] if v["view"] == "v_extra")
    assert extra["source"] == "override" and extra["accessible"] is True
    assert extra["group_accessible"] is False
    assert extra["group_readable_fields"] == []
    assert extra["group_masked_fields"] == []
    other = next(v for v in eff.json()["views"] if v["view"] == "v_park")
    assert other["group_accessible"] is None


@pytest.mark.integration
def test_按人批量保存_同时首次设置撞唯一约束回409不是500(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from types import SimpleNamespace

    calls, zhang, model = _batch_setup(env, monkeypatch)

    def racing_redeploy(session, principal, space: str):
        calls.append(space)
        session.add(
            DataAccessOverride(
                id="dao_racing",
                tenant_id="default",
                space_id=space,
                user_id=zhang,
                model=model,
                view="v_lease",
                created_by="other",
                updated_by="other",
            )
        )
        session.flush()
        return SimpleNamespace(id="dep_racing")

    monkeypatch.setattr(deploy, "redeploy_for_access_groups", racing_redeploy)
    body = {
        "space_id": env.space.id,
        "user_id": zhang,
        "items": [{"model": model, "view": "v_lease", "action": "deny", "expected_revision": 0}],
    }
    got = api.put(f"{URL}/overrides/person", json=body, headers=_headers(env.space.owner_id))
    assert got.status_code == 409, got.text
    assert got.json()["error"]["code"] == "EDIT_CONFLICT"


def _retire(env: Env, model: str) -> None:
    from datetime import datetime, timezone

    env.s.get(SemanticModel, model).deleted_at = datetime.now(timezone.utc)
    env.s.flush()


@pytest.mark.integration
def test_失效授权_模型下线后列表标出来_原样保存不报错_新加的照常校验(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    calls, zhang, model = _batch_setup(env, monkeypatch)
    other = _rich_model(env)
    owner = _headers(env.space.owner_id)
    views = [
        {"model": model, "view": "v_park"},
        {"model": model, "view": "v_lease", "field_mode": "include", "fields": ["park"]},
    ]
    created = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": views}, headers=owner
    ).json()
    assert created["problems"] == []
    _retire(env, model)
    env.s.expire_all()

    listed = next(
        g
        for g in api.get(URL, params={"space_id": env.space.id}, headers=owner).json()
        if g["id"] == created["id"]
    )
    assert {
        (p["view"], p["status"], p["model_name"], p["view_title"]) for p in listed["problems"]
    } == {
        ("v_park", "model_retired", f"模型{model}", "园区汇总"),
        ("v_lease", "model_retired", f"模型{model}", "租约明细"),
    }

    body = {"name": "g", "members": [{"kind": "user", "id": zhang}], "views": listed["views"]}
    kept = api.put(f"{URL}/{created['id']}", json={**body, "expected_revision": 1}, headers=owner)
    assert kept.status_code == 200, kept.text

    changed = [
        listed["views"][0],
        {"model": model, "view": "v_lease", "field_mode": "include", "fields": ["park", "area"]},
    ]
    bad = api.put(
        f"{URL}/{created['id']}",
        json={**body, "views": changed, "expected_revision": 2},
        headers=owner,
    )
    assert bad.status_code == 400

    fresh = api.put(
        f"{URL}/{created['id']}",
        json={**body, "views": [{"model": other, "view": "v_park"}], "expected_revision": 2},
        headers=owner,
    )
    assert fresh.status_code == 200 and fresh.json()["problems"] == []


@pytest.mark.integration
def test_失效授权_视图和字段删了标出来_模型不在了标已删除(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls, zhang, model = _batch_setup(env, monkeypatch)
    owner = _headers(env.space.owner_id)
    views = [
        {"model": model, "view": "v_park"},
        {"model": model, "view": "v_lease", "field_mode": "include", "fields": ["park", "rent"]},
    ]
    created = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": views}, headers=owner
    ).json()
    row = env.s.get(SemanticModel, model)
    native = _rich_native()
    native["views"] = [v for v in native["views"] if v["name"] != "v_park"]
    native["views"][0]["cubes"][0]["includes"] = ["id", "park", "area"]
    row.draft = {**row.draft, "native": native}
    env.s.flush()
    env.s.expire_all()
    got = api.get(URL, params={"space_id": env.space.id}, headers=owner).json()
    problems = next(g for g in got if g["id"] == created["id"])["problems"]
    assert sorted((p["view"], p["status"], p["missing_fields"]) for p in problems) == [
        ("v_lease", "fields_missing", ["rent"]),
        ("v_park", "view_missing", []),
    ]
    kept = api.put(
        f"{URL}/{created['id']}",
        json={"name": "g2", "views": views, "expected_revision": 1},
        headers=owner,
    )
    assert kept.status_code == 200, kept.text

    env.s.delete(row)
    env.s.flush()
    env.s.expire_all()
    got = api.get(URL, params={"space_id": env.space.id}, headers=owner).json()
    problems = next(g for g in got if g["id"] == created["id"])["problems"]
    assert {p["status"] for p in problems} == {"model_missing"}


@pytest.mark.integration
def test_失效授权_个人设置标出来_原样批量保存不报错(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls, zhang, model = _batch_setup(env, monkeypatch)
    owner = _headers(env.space.owner_id)
    lease = _seed(api, env, zhang, model, "v_lease", field_mode="include", fields=["park"])
    assert lease["status"] == "ok" and lease["view_title"] == "租约明细"
    _retire(env, model)
    env.s.expire_all()
    [now] = _person_overrides(api, env, zhang)
    assert (now["status"], now["model_name"]) == ("model_retired", f"模型{model}")
    same = {
        "space_id": env.space.id,
        "user_id": zhang,
        "items": [
            {
                "model": model,
                "view": "v_lease",
                "action": "set",
                "field_mode": "include",
                "fields": ["park"],
                "expected_revision": 1,
            }
        ],
    }
    saved = api.put(f"{URL}/overrides/person", json=same, headers=owner)
    assert saved.status_code == 200, saved.text
    single = api.put(
        f"{URL}/overrides/{lease['id']}",
        json={"field_mode": "include", "fields": ["park"], "expected_revision": 1},
        headers=owner,
    )
    assert single.status_code == 200, single.text


@pytest.mark.integration
def test_失效授权_模型彻底删除时清掉访问组个人设置和行权限选择里的它(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from db.models import AuditLog
    from modules.governance import recycle

    calls, zhang, model = _batch_setup(env, monkeypatch)
    other = _rich_model(env)
    owner = _headers(env.space.owner_id)
    views = [{"model": model, "view": "v_park"}, {"model": other, "view": "v_lease"}]
    group = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": views}, headers=owner
    ).json()
    _seed(api, env, zhang, model, "v_lease", denied=True)
    kept_override = _seed(api, env, zhang, other, "v_park", denied=True)
    repo = env.s.scalar(select(CodeRepo).where(CodeRepo.space_id == env.space.id))
    if repo is None:
        repo = CodeRepo(id=str(uuid4()), tenant_id="default", space_id=env.space.id, created_by="t")
        env.s.add(repo)
        env.s.flush()
    production = deploy.ensure_environment(env.s, repo)
    production.row_policies = {
        **(production.row_policies or {}),
        model: {"unrestricted": True},
        other: {"unrestricted": True},
    }
    env.s.flush()

    _retire(env, model)
    env.s.expire_all()
    assert len(env.s.get(DataAccessGroup, group["id"]).views) == 2
    with recycle.including_recycled(env.s):
        recycle._hard_delete(env.s, "model", env.s.get(SemanticModel, model), "tester")
    env.s.expire_all()

    assert env.s.get(DataAccessGroup, group["id"]).views == [
        {"model": other, "view": "v_lease", "field_mode": "all", "fields": [], "masked": []}
    ]
    left = env.s.scalars(
        select(DataAccessOverride.id).where(DataAccessOverride.user_id == zhang)
    ).all()
    assert left == [kept_override["id"]]
    choices = env.s.get(type(production), production.id).row_policies
    assert model not in choices and other in choices
    audit = env.s.scalar(
        select(AuditLog).where(
            AuditLog.action == "data_access_group.cleanup", AuditLog.resource == model
        )
    )
    assert audit is not None and group["id"] in audit.detail["groups"]


@pytest.mark.integration
def test_失效授权_模型从回收站恢复后状态回到正常_部署生成的授权和下线前一致(
    env: Env, api: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:

    from contracts.recycle import DeleteOptions
    from db.recycle_models import RecycleEntry
    from modules.governance import access_groups, recycle
    from modules.governance.tokens import Principal

    calls, zhang, model = _batch_setup(env, monkeypatch)
    owner = _headers(env.space.owner_id)
    views = [
        {"model": model, "view": "v_park"},
        {"model": model, "view": "v_lease", "field_mode": "include", "fields": ["park"]},
    ]
    group = api.post(
        URL, json={"space_id": env.space.id, "name": "g", "views": views}, headers=owner
    ).json()
    _seed(api, env, zhang, model, "v_lease", denied=True)
    before = access_groups.view_groups(env.s, "default", env.space.id, model)
    assert before

    principal = Principal(actor_type="user", actor_id=env.space.owner_id, role="admin")
    recycle.remove(env.s, principal, "model", model, DeleteOptions())
    env.s.expire_all()

    def problems() -> list[dict]:
        listed = api.get(URL, params={"space_id": env.space.id}, headers=owner).json()
        return next(g for g in listed if g["id"] == group["id"])["problems"]

    assert {p["status"] for p in problems()} == {"model_retired"}
    assert _person_overrides(api, env, zhang)[0]["status"] == "model_retired"

    entry = env.s.scalar(select(RecycleEntry).where(RecycleEntry.resource_id == model))
    recycle.restore(env.s, principal, entry.id)
    env.s.flush()
    env.s.expire_all()

    assert problems() == []
    assert _person_overrides(api, env, zhang)[0]["status"] == "ok"
    assert access_groups.view_groups(env.s, "default", env.space.id, model) == before
