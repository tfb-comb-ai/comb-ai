from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from apps.api.deps import get_session
from apps.api.main import create_app
from core.settings import get_settings
from db.models import AppUser, OidcProvider, UserIdentity
from db.space_models import SpacePerson
from modules.governance import people
from modules.governance.tokens import issue_token

pytestmark = pytest.mark.integration


@pytest.fixture
def world(monkeypatch):
    monkeypatch.setenv("DEV_SKIP_AUTH", "false")
    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    factory = sessionmaker(engine, expire_on_commit=False)
    tenant, other = "ps_" + uuid4().hex[:10], "ps_" + uuid4().hex[:10]
    ids = {
        k: str(uuid4())
        for k in ("zhang", "zhangsan2", "li", "off", "foreign", "keyed", "wangx", "wangb")
    }
    provider = "p_" + uuid4().hex[:10]
    with factory.begin() as s:
        s.add(
            OidcProvider(
                id=provider,
                tenant_id=tenant,
                display_name="Microsoft",
                issuer=f"https://login.example/{provider}",
                client_id="x",
                client_secret_enc="x",
            )
        )
        rows = [
            (ids["zhang"], tenant, "san.zhang", "san.zhang@corp.example", "张三", True, {}),
            (ids["zhangsan2"], tenant, "xsan.zhang", "xsan.zhang@corp.example", "小张", True, {}),
            (ids["li"], tenant, "lisi", "lisi@corp.example", "李四", True, {"emp": "E1007"}),
            (
                ids["off"],
                tenant,
                "san.zhang.off",
                "san.zhang.off@corp.example",
                "张三旧",
                False,
                {},
            ),
            (ids["foreign"], other, "san.zhang", "san.zhang@corp.example", "张三", True, {}),
            (ids["keyed"], tenant, "wangwu", "", "王五", True, {}),
            (ids["wangx"], tenant, "w001", "wang@corp.example", "王小", True, {}),
            (ids["wangb"], tenant, "wangbo", "", "Wang Bo", True, {}),
        ]
        for uid, ten, code, email, name, enabled, manual in rows:
            s.add(
                AppUser(
                    id=uid,
                    tenant_id=ten,
                    code=code,
                    email=email or None,
                    display_name=name,
                    enabled=enabled,
                    manual_keys=manual,
                )
            )
            s.add(SpacePerson(tenant_id=ten, user_id=uid, display_name=name))
        s.flush()
        s.add(
            UserIdentity(
                tenant_id=tenant,
                user_id=ids["zhang"],
                provider_id=provider,
                issuer=f"https://login.example/{provider}",
                subject="oid-" + uuid4().hex,
                email="san.zhang@corp.example",
            )
        )

        s.add(
            UserIdentity(
                tenant_id=tenant,
                user_id=ids["keyed"],
                provider_id=provider,
                issuer=f"https://login.example/{provider}",
                subject="oid-" + uuid4().hex,
                email="",
                keys={"emp": {"value": "W-0042", "rule": "r"}},
            )
        )
    yield factory, tenant, other, ids
    with engine.begin() as conn:
        for ten in (tenant, other):
            conn.execute(text("DELETE FROM workspace WHERE tenant_id=:t"), {"t": ten})
            conn.execute(text("DELETE FROM workspace_person WHERE tenant_id=:t"), {"t": ten})
            conn.execute(text("DELETE FROM app_user WHERE tenant_id=:t"), {"t": ten})
        conn.execute(text("DELETE FROM oidc_provider WHERE id=:p"), {"p": provider})
        conn.execute(
            text("DELETE FROM audit_log WHERE detail->>'tenant_id' = ANY(:t)"),
            {"t": [tenant, other]},
        )


def _ids(factory, tenant, q, **kw):
    with factory() as s:
        return [p.user_id for p in people.search(s, tenant, q, **kw)]


def test_email_prefix_name_and_keys_find_people(world):
    factory, tenant, _other, ids = world
    assert _ids(factory, tenant, "san.zhang")[:2] == [ids["zhang"], ids["zhangsan2"]]

    assert _ids(factory, tenant, "SAN.ZHANG@corp.example") == [ids["zhang"], ids["zhangsan2"]]
    assert _ids(factory, tenant, "张三") == [ids["zhang"]]
    assert _ids(factory, tenant, "e1007") == [ids["li"]]
    assert _ids(factory, tenant, "w-0042") == [ids["keyed"]]
    assert _ids(factory, tenant, ids["li"]) == [ids["li"]]
    assert _ids(factory, tenant, ids["li"][:4]) == []
    assert _ids(factory, tenant, "%") == []


def test_prefix_ranked_above_substring(world):
    factory, tenant, _other, ids = world
    assert _ids(factory, tenant, "wang")[:2] == [ids["wangx"], ids["wangb"]]

    assert _ids(factory, tenant, "xsan") == [ids["zhangsan2"]]
    found = _ids(factory, tenant, "san")
    assert found.index(ids["zhang"]) < found.index(ids["zhangsan2"])


def test_other_tenant_and_disabled_hidden(world):
    factory, tenant, other, ids = world
    assert ids["foreign"] not in _ids(factory, tenant, "san.zhang")
    assert ids["off"] not in _ids(factory, tenant, "san.zhang")
    assert ids["off"] in _ids(factory, tenant, "san.zhang", include_disabled=True)
    assert _ids(factory, other, "san.zhang") == [ids["foreign"]]
    assert _ids(factory, tenant, "san", among={ids["zhangsan2"]}) == [ids["zhangsan2"]]
    assert _ids(factory, tenant, "san", among=set()) == []


def test_sources_and_describe(world):
    factory, tenant, _other, ids = world
    with factory() as s:
        hit = people.search(s, tenant, "san.zhang", limit=1)[0]
        assert (hit.display_name, hit.email, hit.sources) == (
            "张三",
            "san.zhang@corp.example",
            ["Microsoft"],
        )
        known = people.describe(s, tenant, [ids["li"], ids["foreign"], "nobody"])
        assert list(known) == [ids["li"]]
        assert known[ids["li"]].sources == []


def test_space_people_endpoint_searches_and_keeps_gate(world):
    factory, tenant, _other, ids = world
    app = create_app()

    def sessions():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = sessions

    def auth(user):
        token = issue_token(
            actor_type="user",
            actor_id=user,
            role="viewer",
            tenant_id=tenant,
            scopes=("spaces.create",),
        )
        return {"Authorization": "Bearer " + token}

    owner = ids["li"]
    with TestClient(app) as client:
        response = client.post("/api/v1/spaces", json={"name": "选人"}, headers=auth(owner))
        assert response.status_code == 201, response.text
        sid = response.json()["id"]
        found = client.get(
            f"/api/v1/spaces/{sid}/people", params={"q": "san.zhang"}, headers=auth(owner)
        )
        assert found.status_code == 200, found.text
        assert found.json()[0]["user_id"] == ids["zhang"]
        assert found.json()[0]["email"] == "san.zhang@corp.example"
        assert found.json()[0]["sources"] == ["Microsoft"]

        added = client.put(
            f"/api/v1/spaces/{sid}/members/{ids['zhang']}",
            json={"actions": []},
            headers=auth(owner),
        )
        assert added.status_code == 200, added.text
        roster = client.get(f"/api/v1/spaces/{sid}/members", headers=auth(owner)).json()
        assert {m["user_id"]: m["email"] for m in roster}[ids["zhang"]] == "san.zhang@corp.example"

        denied = client.get(f"/api/v1/spaces/{sid}/people", headers=auth(ids["zhang"]))
        assert denied.status_code == 403

        metric = client.get("/api/v1/metrics/people", params={"q": "e1007"}, headers=auth(owner))
        assert metric.status_code == 200, metric.text
        assert [p["user_id"] for p in metric.json()] == [ids["li"]]


def _resolve_client(factory, tenant):

    app = create_app()

    def sessions():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = sessions

    def auth(user):
        token = issue_token(
            actor_type="user",
            actor_id=user,
            role="viewer",
            tenant_id=tenant,
            scopes=("spaces.create",),
        )
        return {"Authorization": "Bearer " + token}

    return app, auth


def _resolve(client, auth, sid, who, text_):
    return client.post(
        f"/api/v1/spaces/{sid}/people/resolve", json={"text": text_}, headers=auth(who)
    )


def test_批量解析_混合分隔符_重复_认不出(world):
    factory, tenant, _other, ids = world
    app, auth = _resolve_client(factory, tenant)
    with TestClient(app) as client:
        sid = client.post("/api/v1/spaces", json={"name": "批量"}, headers=auth(ids["li"])).json()[
            "id"
        ]
        client.put(
            f"/api/v1/spaces/{sid}/members/{ids['zhang']}",
            json={"actions": []},
            headers=auth(ids["li"]),
        )

        text_ = "san.zhang, LISI@corp.example；\r\n\r\nsan.zhang  nobody\t，SAN.ZHANG、　nobody;"
        res = _resolve(client, auth, sid, ids["li"], text_)
        assert res.status_code == 200, res.text
        body = res.json()

        assert [p["user_id"] for p in body["found"]] == [ids["zhang"], ids["li"]]
        assert body["found"][0]["email"] == "san.zhang@corp.example"
        assert body["unknown"] == ["nobody"]
        assert body["ambiguous"] == [] and body["outside"] == []


def test_批量解析_各种写法都认_名字停用别租户不认(world):
    factory, tenant, _other, ids = world
    app, auth = _resolve_client(factory, tenant)
    with TestClient(app) as client:
        sid = client.post("/api/v1/spaces", json={"name": "写法"}, headers=auth(ids["li"])).json()[
            "id"
        ]

        res = _resolve(
            client, auth, sid, ids["li"], "w001 wang@corp.example wang e1007 W-0042 w-0042"
        )
        body = res.json()
        assert [p["user_id"] for p in body["found"]] == [ids["wangx"], ids["li"], ids["keyed"]]
        assert body["unknown"] == [] and body["ambiguous"] == []

        res = _resolve(
            client, auth, sid, ids["li"], f"张三 王小 san.zhang.off % {ids['li'][:8]} {ids['li']}"
        )
        body = res.json()
        assert body["found"] == []
        assert body["unknown"] == [
            "张三",
            "王小",
            "san.zhang.off",
            "%",
            ids["li"][:8],
            ids["li"],
        ]

        body = _resolve(client, auth, sid, ids["li"], "san.zhang").json()
        assert [p["user_id"] for p in body["found"]] == [ids["zhang"]]
        assert body["ambiguous"] == []


def test_批量解析_命中多人进ambiguous(world):
    factory, tenant, _other, ids = world
    dup = str(uuid4())
    with factory.begin() as s:
        s.add(
            AppUser(
                id=dup,
                tenant_id=tenant,
                code="zs-other",
                email="san.zhang@other.example",
                display_name="另一个张三",
                enabled=True,
            )
        )
        s.add(SpacePerson(tenant_id=tenant, user_id=dup, display_name="另一个张三"))
    app, auth = _resolve_client(factory, tenant)
    with TestClient(app) as client:
        sid = client.post("/api/v1/spaces", json={"name": "歧义"}, headers=auth(ids["li"])).json()[
            "id"
        ]
        body = _resolve(
            client, auth, sid, ids["li"], "san.zhang SAN.ZHANG@CORP.EXAMPLE zs-other"
        ).json()

        assert body["ambiguous"] == ["san.zhang"]
        assert [p["user_id"] for p in body["found"]] == [ids["zhang"], dup]
        assert body["unknown"] == []


def test_批量解析_不是成员列进outside(world):
    factory, tenant, _other, ids = world
    app, auth = _resolve_client(factory, tenant)
    with TestClient(app) as client:
        sid = client.post("/api/v1/spaces", json={"name": "外人"}, headers=auth(ids["li"])).json()[
            "id"
        ]
        client.put(
            f"/api/v1/spaces/{sid}/members/{ids['zhang']}",
            json={"actions": []},
            headers=auth(ids["li"]),
        )
        body = _resolve(client, auth, sid, ids["li"], "lisi san.zhang w001 wangwu nobody").json()

        found = [p["user_id"] for p in body["found"]]
        assert found == [ids["li"], ids["zhang"], ids["wangx"], ids["keyed"]]
        assert body["outside"] == [ids["wangx"], ids["keyed"]]
        assert body["unknown"] == ["nobody"]

        by_id = {p["user_id"]: p for p in body["found"]}
        assert by_id[ids["zhang"]]["email"] == "san.zhang@corp.example"
        assert by_id[ids["li"]]["code"] == "lisi"
        for outsider in (ids["wangx"], ids["keyed"]):
            assert (
                by_id[outsider]["code"],
                by_id[outsider]["email"],
                by_id[outsider]["sources"],
            ) == (
                "",
                "",
                [],
            )
        assert by_id[ids["wangx"]]["display_name"] == "王小"


def test_批量解析_空输入和过长(world):
    factory, tenant, _other, ids = world
    app, auth = _resolve_client(factory, tenant)
    with TestClient(app) as client:
        sid = client.post("/api/v1/spaces", json={"name": "空"}, headers=auth(ids["li"])).json()[
            "id"
        ]
        body = _resolve(client, auth, sid, ids["li"], " ,；\n　、 ").json()
        assert body == {"found": [], "outside": [], "unknown": [], "ambiguous": []}
        assert _resolve(client, auth, sid, ids["li"], "a" * 20001).status_code == 422


def test_批量解析_要管理行权限(world):
    factory, tenant, _other, ids = world
    app, auth = _resolve_client(factory, tenant)
    with TestClient(app) as client:
        sid = client.post("/api/v1/spaces", json={"name": "权限"}, headers=auth(ids["li"])).json()[
            "id"
        ]
        client.put(
            f"/api/v1/spaces/{sid}/members/{ids['zhang']}",
            json={"actions": []},
            headers=auth(ids["li"]),
        )
        assert _resolve(client, auth, sid, ids["zhang"], "lisi").status_code == 403

        client.put(
            f"/api/v1/spaces/{sid}/members/{ids['zhang']}",
            json={"actions": ["members.manage"]},
            headers=auth(ids["li"]),
        )
        assert _resolve(client, auth, sid, ids["zhang"], "lisi").status_code == 403
        client.put(
            f"/api/v1/spaces/{sid}/members/{ids['zhang']}",
            json={"actions": ["rowpolicy.manage"]},
            headers=auth(ids["li"]),
        )
        assert _resolve(client, auth, sid, ids["zhang"], "lisi").status_code == 200

        assert _resolve(client, auth, sid, ids["keyed"], "lisi").status_code == 404
