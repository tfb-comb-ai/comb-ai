from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from contracts.errors import ForbiddenError
from contracts.flow import FlowNode, FlowSpec
from contracts.outbound_policy import OutboundPolicyRules
from core.settings import get_settings
from db.space_models import Space, SpaceMember
from db.variable_models import Variable, VariableGroup
from modules.data_platform import credentials as credential_store
from modules.data_platform import variables as variable_store
from modules.flow import graph as flow_graph
from modules.flow.engine import GraphEngine
from modules.governance.execution import bind_credential_use
from modules.governance.spaces import OWNER_ACTIONS
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration
TENANT = "default"
DSN = "postgresql+psycopg://u:p@db.invalid/x"


def _headers(actor: str, role: str = "admin") -> dict[str, str]:
    token = issue_token(actor_type="user", actor_id=actor, role=role, tenant_id=TENANT)
    return {"Authorization": f"Bearer {token}"}


class Env:
    def __init__(self, session: Session, client: TestClient) -> None:
        self.session, self.client = session, client
        tag = self.tag = uuid.uuid4().hex[:8]
        self.alice, self.bob = f"alice_{tag}", f"bob_{tag}"
        self.personal, self.team_a, self.team_t = (str(uuid.uuid4()) for _ in range(3))
        session.add_all(
            [
                Space(
                    id=self.personal,
                    tenant_id=TENANT,
                    name="个人空间",
                    kind="personal",
                    owner_id=self.alice,
                ),
                Space(id=self.team_a, tenant_id=TENANT, name="A", kind="team", owner_id=self.alice),
                Space(id=self.team_t, tenant_id=TENANT, name="T", kind="team", owner_id=self.alice),
            ]
        )
        session.flush()
        session.add(
            SpaceMember(space_id=self.team_t, user_id=self.bob, actions=sorted(OWNER_ACTIONS))
        )
        session.flush()

    def conn(self, name: str, space_id: str | None = None) -> dict:
        return {
            "id": f"c_{name}_{self.tag}",
            "name": name,
            "kind": "postgresql",
            "dsn": DSN,
            "space_id": space_id,
        }

    def put_conn(self, actor: str, spec: dict):
        return self.client.put(
            f"/api/v1/connections/{spec['id']}", json=spec, headers=_headers(actor)
        )

    def conn_ids(self, actor: str) -> set[str]:
        rows = self.client.get("/api/v1/connections", headers=_headers(actor)).json()
        return {r["spec"]["id"] for r in rows}

    def post_cred(
        self,
        actor: str,
        code: str,
        space_id: str | None = None,
        name: str = "",
        secret: str = "s3cret",
    ):
        return self.client.post(
            "/api/v1/credentials",
            json={"code": code, "name": name, "secret": secret, "space_id": space_id},
            headers=_headers(actor),
        )

    def cred_codes(self, actor: str) -> set[str]:
        rows = self.client.get("/api/v1/credentials", headers=_headers(actor)).json()
        return {r["code"] for r in rows}

    def put_group(
        self, actor: str, name: str, scope: str, space_id: str | None = None, role: str = "admin"
    ):
        return self.client.post(
            "/api/v1/variables/groups",
            json={"name": name, "scope": scope, "space_id": space_id},
            headers=_headers(actor, role),
        )

    def group_ids(self, actor: str) -> set[str]:
        rows = self.client.get("/api/v1/variables/groups", headers=_headers(actor)).json()
        return {r["id"] for r in rows}


@pytest.fixture
def env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    with (
        engine.connect() as connection,
        connection.begin() as transaction,
        Session(connection, info={"tenant_id": TENANT, "actor_id": "setup"}) as session,
    ):
        bind_credential_use(session)
        app = create_app()
        app.dependency_overrides[get_session] = lambda: session
        with TestClient(app) as client:
            yield Env(session, client)
        transaction.rollback()
    engine.dispose()
    get_settings.cache_clear()


def test_连接_个人空间只有本人和管理员_团队空间成员共享_平台级人人可见(env: Env) -> None:
    mine = env.conn("mine", env.personal)
    team = env.conn("team", env.team_t)
    platform = env.conn("plat")
    for spec in (mine, team, platform):
        assert env.put_conn(env.alice, spec).status_code == 200, spec

    assert {mine["id"], team["id"], platform["id"]} <= env.conn_ids(env.alice)
    seen = env.conn_ids(env.bob)
    assert team["id"] in seen and platform["id"] in seen
    assert mine["id"] in seen

    base = f"/api/v1/connections/{mine['id']}"
    assert env.client.get(base, headers=_headers(env.bob)).status_code == 200

    assert env.client.get(base, headers=_headers(env.bob, "viewer")).status_code == 404
    shared = f"/api/v1/connections/{team['id']}"
    assert env.client.get(shared, headers=_headers(env.bob)).status_code == 200


def test_连接_管理员能建进任何空间_保存后不能换空间(env: Env) -> None:
    sneak = env.put_conn(env.bob, env.conn("sneak", env.team_a))
    assert sneak.status_code == 200, sneak.text
    spec = env.conn("fixed", env.team_a)
    assert env.put_conn(env.alice, spec).status_code == 200
    moved = env.put_conn(env.alice, {**spec, "space_id": env.team_t})
    assert moved.status_code == 400 and "不能更换所属空间" in moved.text

    kept = env.put_conn(env.alice, {**spec, "space_id": None})
    assert kept.status_code == 200 and kept.json()["space_id"] == env.team_a


def test_连接_草稿试连不能借别人空间的名义(env: Env) -> None:

    draft = env.conn("probe", env.team_a)
    response = env.client.post(
        "/api/v1/connections/check", json=draft, headers=_headers(env.bob, "viewer")
    )
    assert response.status_code == 404


def test_凭证_个人隔离_团队共享_守卫挡住子资源(env: Env) -> None:
    ids = {}
    for code, space in (
        (f"mine_{env.tag}", env.personal),
        (f"team_{env.tag}", env.team_t),
        (f"plat_{env.tag}", None),
    ):
        created = env.post_cred(env.alice, code, space)
        assert created.status_code == 201, created.text
        ids[code] = created.json()["id"]
    seen = env.cred_codes(env.bob)
    assert f"team_{env.tag}" in seen and f"plat_{env.tag}" in seen

    assert f"mine_{env.tag}" in seen

    base = f"/api/v1/credentials/{ids[f'mine_{env.tag}']}"
    assert env.client.get(base + "/versions", headers=_headers(env.bob)).status_code == 200

    viewer = _headers(env.bob, "viewer")
    assert env.client.get(base + "/versions", headers=viewer).status_code == 404
    assert env.client.delete(base, headers=viewer).status_code == 404

    assert env.client.get(base + "/versions", headers=_headers(env.alice)).status_code == 200


def test_凭证_不能建进够不着的空间_编号和归属保存后不能改_空间里的凭证只能批给自己也在的空间(
    env: Env,
) -> None:

    assert env.post_cred(env.bob, f"x_{env.tag}", env.team_a).status_code == 201
    created = env.post_cred(env.alice, f"fixed_{env.tag}", env.team_a)
    assert created.status_code == 201
    cid = created.json()["id"]

    for field, value in (("code", "other"), ("space_id", env.team_t)):
        bad = env.client.put(
            f"/api/v1/credentials/{cid}", json={field: value}, headers=_headers(env.alice)
        )
        assert bad.status_code == 422, (field, bad.text)
    ok = env.client.put(
        f"/api/v1/credentials/{cid}",
        json={"name": "新显示名", "description": "改说明"},
        headers=_headers(env.alice),
    )
    assert ok.status_code == 200 and ok.json()["name"] == "新显示名"
    assert ok.json()["code"] == f"fixed_{env.tag}" and ok.json()["space_id"] == env.team_a

    bob_personal = str(uuid.uuid4())
    env.session.add(
        Space(id=bob_personal, tenant_id=TENANT, name="个人空间", kind="personal", owner_id=env.bob)
    )
    env.session.flush()
    into_personal = env.client.put(
        f"/api/v1/credentials/{cid}/spaces/{bob_personal}",
        json={"reason": "x"},
        headers=_headers(env.alice),
    )
    assert into_personal.status_code == 204, into_personal.text
    granted = env.client.put(
        f"/api/v1/credentials/{cid}/spaces/{env.team_t}",
        json={"reason": "共用"},
        headers=_headers(env.alice),
    )
    assert granted.status_code == 204, granted.text


def test_凭证_编号同一归属内唯一_不同空间可以各有一份_显示名随便重复(env: Env) -> None:
    code = f"dup_{env.tag}"
    first = env.post_cred(env.alice, code, env.team_a, name="同一个显示名")
    assert first.status_code == 201, first.text
    again = env.post_cred(env.alice, code, env.team_a)
    assert again.status_code == 409 and "已经有了" in again.text

    assert env.post_cred(env.alice, code, env.team_t, name="同一个显示名").status_code == 201
    assert env.post_cred(env.alice, code, None, name="同一个显示名").status_code == 201
    rows = env.client.get("/api/v1/credentials", headers=_headers(env.alice)).json()
    mine = [r for r in rows if r["code"] == code]
    assert len(mine) == 3 and len({r["id"] for r in mine}) == 3
    assert {r["name"] for r in mine} == {"同一个显示名"}


def test_凭证解析_本空间优先_其次获准的_平台作用域只认平台级(env: Env) -> None:
    from contracts.errors import InvalidRequestError

    session, code = env.session, f"scoped_{env.tag}"
    own_a, _ = credential_store.save(session, code=code, secret="in-A", space_id=env.team_a)
    own_t, _ = credential_store.save(session, code=code, secret="in-T", space_id=env.team_t)
    plat, _ = credential_store.save(session, code=code, secret="platform")
    session.flush()

    assert credential_store.resolve(session, [code], space_id=env.team_a) == {code: "in-A"}
    assert credential_store.resolve(session, [code], space_id=env.team_t) == {code: "in-T"}
    assert credential_store.resolve(session, [code]) == {code: "platform"}

    other = env.personal
    with pytest.raises(ForbiddenError, match=code):
        credential_store.resolve(session, [code], space_id=other)
    credential_store.grant(session, plat.id, other, actor_id="x")
    assert credential_store.resolve(session, [code], space_id=other) == {code: "platform"}

    credential_store.grant(session, own_t.id, other, actor_id="x")
    with pytest.raises(InvalidRequestError, match="多个获准的来源"):
        credential_store.resolve(session, [code], space_id=other)

    credential_store.grant(session, plat.id, env.team_a, actor_id="x")
    assert credential_store.resolve(session, [code], space_id=env.team_a) == {code: "in-A"}
    assert own_a.id != own_t.id


def test_凭证使用规则_别的空间的凭证对外不可见_不泄露存在性(env: Env) -> None:
    session = env.session
    owned = f"owned_{env.tag}"
    cred, _ = credential_store.save(session, code=owned, secret="a", space_id=env.team_a)
    session.flush()

    assert credential_store.resolve(session, [owned], space_id=env.team_a) == {owned: "a"}

    assert credential_store.resolve(session, [owned], space_id=env.team_t) == {}
    assert credential_store.resolve(session, [owned]) == {}
    credential_store.grant(session, cred.id, env.team_t, actor_id="x")
    assert credential_store.resolve(session, [owned], space_id=env.team_t) == {owned: "a"}


def test_变量组_空间组由成员共享_个人组与别的空间的组看不见(env: Env) -> None:
    team = env.put_group(env.alice, f"团队_{env.tag}", "space", env.team_t)
    other = env.put_group(env.alice, f"A_{env.tag}", "space", env.team_a)
    mine = env.put_group(env.alice, f"个人_{env.tag}", "personal")
    for response in (team, other, mine):
        assert response.status_code == 201, response.text
    assert team.json()["space_id"] == env.team_t
    seen = env.group_ids(env.bob)
    assert team.json()["id"] in seen

    assert other.json()["id"] in seen and mine.json()["id"] not in seen

    rows = env.client.get("/api/v1/variables/groups", headers=_headers(env.bob)).json()
    assert next(r for r in rows if r["id"] == team.json()["id"])["editable"] is True


def test_变量组_建空间组要是管理员_管理员在任何空间都能建(env: Env) -> None:
    assert env.put_group(env.bob, "越界", "space", env.team_a).status_code == 201
    assert env.put_group(env.bob, "缺空间", "space", None).status_code == 404
    viewer = env.put_group(env.bob, "非管理员", "space", env.team_t, role="viewer")
    assert viewer.status_code == 403


def test_变量组_别的空间的组里普通用户不能改变量也不能删(env: Env) -> None:
    group = env.put_group(env.alice, f"A_{env.tag}", "space", env.team_a).json()
    outsider = _headers(env.bob, "viewer")
    saved = env.client.put(
        f"/api/v1/variables/groups/{group['id']}/items/rate",
        json={"name": "rate", "value": "1"},
        headers=outsider,
    )
    assert saved.status_code in (403, 404)
    deleted = env.client.delete(f"/api/v1/variables/groups/{group['id']}", headers=outsider)
    assert deleted.status_code in (403, 404)

    admin = env.client.put(
        f"/api/v1/variables/groups/{group['id']}/items/by_admin",
        json={"name": "by_admin", "value": "2"},
        headers=_headers(env.bob),
    )
    assert admin.status_code == 200, admin.text

    ok = env.client.put(
        f"/api/v1/variables/groups/{group['id']}/items/rate",
        json={"name": "rate", "value": "1"},
        headers=_headers(env.alice),
    )
    assert ok.status_code == 200, ok.text


def test_变量解析_空间变量组只准它自己的空间用(env: Env) -> None:
    session = env.session
    group = VariableGroup(tenant_id=TENANT, scope="space", owner_id=env.team_a, name=f"g_{env.tag}")
    session.add(group)
    session.flush()
    variable = Variable(group_id=group.id, name="rate", value="3")
    session.add(variable)
    session.flush()

    assert variable_store.resolve(session, [variable.id], space_id=env.team_a) == {"rate": "3"}
    for other in (env.team_t, None):
        with pytest.raises(ForbiddenError, match="属于另一个空间"):
            variable_store.resolve(session, [variable.id], space_id=other)


def _engine(session: Session, tmp_path: Path, space_id: str | None) -> GraphEngine:
    return GraphEngine(
        session=session,
        session_factory=sessionmaker(bind=session.get_bind(), expire_on_commit=False),
        data_root=tmp_path,
        outbound_policy=OutboundPolicyRules(site_rules=[]),
        space_id=space_id,
    )


def test_工作流只能用平台级或本空间的连接(env: Env, tmp_path: Path) -> None:
    from contracts.connection import ConnectionSpec
    from modules.data_platform import repository

    spec = ConnectionSpec(
        id=f"c_flow_{env.tag}", name="团队库", kind="postgresql", dsn=DSN, space_id=env.team_a
    )
    repository.save_connection(env.session, spec)
    env.session.flush()
    graph = flow_graph.normalize(
        FlowSpec.model_validate(
            {
                "nodes": [
                    FlowNode(
                        id="a", kind="http", label="x", config={"connection_id": spec.id}
                    ).model_dump()
                ],
                "edges": [],
            }
        )
    )
    assert _engine(env.session, tmp_path, env.team_a)._declared_secrets(graph) == set()
    for other in (env.team_t, None):
        with pytest.raises(ForbiddenError, match="属于另一个空间"):
            _engine(env.session, tmp_path, other)._declared_secrets(graph)
