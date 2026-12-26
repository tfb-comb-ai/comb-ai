from __future__ import annotations

from uuid import NAMESPACE_URL, uuid4, uuid5

import pytest
from sqlalchemy import select

from db.authorization_models import ResourceGrant, ResourcePolicy, SpaceMemberRole
from db.portal_models import PortalNode
from modules.governance.tokens import Principal
from tests import test_space_authorization as base
from tests.test_report_library import create_report, dataapp_doc, deploy

authorization_api = base.authorization_api
pytestmark = pytest.mark.integration


def role_id(sid: str, key: str) -> str:
    return str(uuid5(NAMESPACE_URL, f"preset-role:{sid}:{key}"))


@pytest.fixture
def portal(authorization_api):

    client, auth, sid, _mid, sessions, tenant = authorization_api
    client.get("/api/v1/spaces", headers=auth("outsider"))
    assert (
        client.put(
            f"/api/v1/spaces/{sid}/members/outsider", json={"actions": []}, headers=auth()
        ).status_code
        == 200
    )
    curator = client.post(
        f"/api/v1/spaces/{sid}/roles",
        json={"name": "栏目维护", "actions": ["portal.edit"]},
        headers=auth(),
    )
    assert curator.status_code == 201, curator.text
    owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=tenant)
    with sessions() as s:
        s.info["tenant_id"] = tenant
        for user in ("reader", "delegate"):
            s.add(
                SpaceMemberRole(space_id=sid, user_id=user, role_id=role_id(sid, "report_viewer"))
            )
        s.add(SpaceMemberRole(space_id=sid, user_id="delegate", role_id=curator.json()["id"]))
        report = create_report(s, owner, sid, dataapp_doc(), kind="dataapp", name="经营周报")
        deploy(s, owner, report.id)
        hidden = create_report(s, owner, sid, dataapp_doc(), kind="dataapp", name="利润结构")
        deploy(s, owner, hidden.id)

        s.add(ResourcePolicy(space_id=sid, kind="report", resource_id=hidden.id, inherit=False))
        s.flush()
        s.add(
            ResourceGrant(
                space_id=sid,
                kind="report",
                resource_id=hidden.id,
                subject_type="user",
                subject_id="owner",
                actions=["view", "use", "share", "manage"],
                apply_to="self",
            )
        )
        ids = report.id, hidden.id
    return client, auth, sid, ids, sessions, tenant


def nodes(client, auth, user, sid):
    response = client.get(f"/api/v1/spaces/{sid}/portal", headers=auth(user))
    assert response.status_code == 200, response.text
    return response.json()["nodes"]


def add(client, auth, sid, user="owner", **body):
    return client.post(f"/api/v1/spaces/{sid}/portal/nodes", json=body, headers=auth(user))


def section(client, auth, sid, title, parent=None, audience=None):
    response = add(
        client, auth, sid, kind="section", title=title, parent_id=parent, audience=audience
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_audience_decides_who_lists_searches_and_opens_the_item(portal):
    client, auth, sid, (report, _hidden), *_ = portal
    viewers = [{"type": "role", "id": role_id(sid, "report_viewer")}]
    top = section(client, auth, sid, "经营总览", audience=viewers)
    item = add(client, auth, sid, kind="item", parent_id=top["id"], ref={"file_id": report})
    assert item.status_code == 200, item.text
    item_id = item.json()["id"]
    assert item.json()["title"] == "经营周报" and item.json()["report"]["live"]

    assert {n["id"] for n in nodes(client, auth, "reader", sid)} == {top["id"], item_id}
    found = client.get("/api/v1/portal/search?q=周报", headers=auth("reader")).json()
    assert [h["node"]["id"] for h in found["items"]] == [item_id], found
    assert found["items"][0]["path"] == ["经营总览"]
    assert client.get(f"/api/v1/portal/items/{item_id}", headers=auth("reader")).status_code == 200
    forest = client.get("/api/v1/portal/tree", headers=auth("reader")).json()["spaces"]
    assert [t["space_id"] for t in forest] == [sid], "没有栏目的空间不出现在树里"

    here, elsewhere = {"space_id": sid}, {"space_id": str(uuid4())}
    for path, params, keys in (
        ("tree", {}, ("spaces",)),
        ("search", {"q": "周报"}, ("items",)),
        ("home", {}, ("new", "recent", "favorites", "pinned", "mine")),
    ):
        url = f"/api/v1/portal/{path}"
        inside = client.get(url, params={**params, **here}, headers=auth("reader")).json()
        outside = client.get(url, params={**params, **elsewhere}, headers=auth("reader")).json()
        assert inside[keys[0]], (path, inside)
        assert all(outside[k] == [] for k in keys), (path, outside)

    assert nodes(client, auth, "outsider", sid) == []
    assert (
        client.get("/api/v1/portal/search?q=周报", headers=auth("outsider")).json()["items"] == []
    )
    missing = client.get(f"/api/v1/portal/items/{item_id}", headers=auth("outsider"))
    nowhere = client.get(f"/api/v1/portal/items/{uuid4()}", headers=auth("outsider"))
    assert missing.status_code == nowhere.status_code == 404
    assert missing.json()["error"]["message"] == nowhere.json()["error"]["message"]
    assert (
        client.put(
            f"/api/v1/portal/marks/{item_id}", json={"favorite": True}, headers=auth("outsider")
        ).status_code
        == 404
    )

    everything = client.get(f"/api/v1/spaces/{sid}/portal?all=1", headers=auth()).json()
    assert len(everything["nodes"]) == 2 and everything["can_maintain"]


def test_listed_but_cannot_open_until_view_is_granted(portal):
    client, auth, sid, (_report, hidden), *_ = portal
    top = section(client, auth, sid, "管理层")
    refused = add(client, auth, sid, kind="item", parent_id=top["id"], ref={"file_id": hidden})
    assert refused.status_code == 409, refused.text
    check = refused.json()["error"]["params"]["check"]
    blocked = {p["user_id"] for p in check["reports"][0]["blocked"]}
    assert {"reader", "delegate", "outsider"} <= blocked and "owner" not in blocked
    assert check["reports"][0]["can_grant"]

    probe = add(
        client,
        auth,
        sid,
        kind="item",
        parent_id=top["id"],
        ref={"file_id": hidden},
        check_only=True,
    )
    assert probe.status_code == 200 and not probe.json()["ok"]
    assert len(nodes(client, auth, "owner", sid)) == 1

    kept = add(
        client,
        auth,
        sid,
        kind="item",
        parent_id=top["id"],
        ref={"file_id": hidden},
        accept_unreachable=True,
    )
    assert kept.status_code == 200 and kept.json()["unreachable"] >= 2
    listed = [n["id"] for n in nodes(client, auth, "reader", sid)]
    assert kept.json()["id"] in listed
    assert client.get(
        f"/api/v1/spaces/{sid}/files/{hidden}", headers=auth("reader")
    ).status_code in (403, 404)

    granted = add(
        client,
        auth,
        sid,
        kind="item",
        parent_id=top["id"],
        ref={"file_id": hidden},
        grant_view=True,
    )
    assert granted.status_code == 200, granted.text
    assert (
        client.get(f"/api/v1/spaces/{sid}/files/{hidden}", headers=auth("reader")).status_code
        == 200
    )


def test_granting_view_needs_share_on_the_report(portal):

    client, auth, sid, (report, hidden), *_ = portal
    top = section(client, auth, sid, "专题")
    assert (
        add(
            client,
            auth,
            sid,
            kind="item",
            parent_id=top["id"],
            ref={"file_id": hidden},
            accept_unreachable=True,
        ).status_code
        == 200
    )
    changed = client.patch(
        f"/api/v1/spaces/{sid}/portal/nodes/{top['id']}",
        json={"expected_revision": 1, "audience": [{"type": "everyone"}], "grant_view": True},
        headers=auth("delegate"),
    )
    assert changed.status_code == 403, changed.text

    refused = add(
        client, auth, sid, "delegate", kind="item", parent_id=top["id"], ref={"file_id": report}
    )
    assert refused.status_code == 403

    assert section(client, auth, sid, "delegate 建的")["title"] == "delegate 建的"

    assert add(client, auth, sid, "reader", kind="section", title="x").status_code == 403


def test_child_audience_can_only_narrow(portal):
    client, auth, sid, *_ = portal
    viewers = [{"type": "role", "id": role_id(sid, "report_viewer")}]
    top = section(client, auth, sid, "财务", audience=viewers)
    wider = add(
        client,
        auth,
        sid,
        kind="section",
        title="全员",
        parent_id=top["id"],
        audience=[{"type": "everyone"}],
    )
    assert wider.status_code == 400 and "更窄" in wider.text
    narrower = add(
        client,
        auth,
        sid,
        kind="section",
        title="只给 reader",
        parent_id=top["id"],
        audience=[{"type": "user", "id": "reader"}],
    )
    assert narrower.status_code == 200

    second = narrower.json()["id"]
    third = section(client, auth, sid, "三", parent=second)
    assert (
        add(client, auth, sid, kind="section", title="四", parent_id=third["id"]).status_code == 400
    )

    assert add(client, auth, sid, kind="item", ref={"file_id": "x"}).status_code in (400, 422)


def test_reports_of_another_space_are_rejected_and_nothing_returns_rows(portal):
    client, auth, sid, (report, _), sessions, tenant = portal
    owner = Principal(actor_type="user", actor_id="owner", role="viewer", tenant_id=tenant)
    personal = next(
        s for s in client.get("/api/v1/spaces", headers=auth()).json() if s["kind"] == "personal"
    )
    with sessions() as s:
        s.info["tenant_id"] = tenant
        elsewhere = create_report(
            s, owner, personal["id"], dataapp_doc(), kind="dataapp", name="个人的"
        )
        deploy(s, owner, elsewhere.id)
    top = section(client, auth, sid, "混")
    refused = add(
        client, auth, sid, kind="item", parent_id=top["id"], ref={"file_id": elsewhere.id}
    )
    assert refused.status_code == 400 and "分享" in refused.text
    added = add(client, auth, sid, kind="item", parent_id=top["id"], ref={"file_id": report}).json()
    home = client.get("/api/v1/portal/home", headers=auth()).json()
    assert added["id"] in [h["node"]["id"] for h in home["new"]]
    text_of_all = str([nodes(client, auth, "owner", sid), home, added])
    assert "<h1>hi</h1>" not in text_of_all and "html" not in text_of_all


def test_moves_need_the_current_revision_and_pins_are_capped(portal):
    client, auth, sid, (report, _), *_ = portal
    a, b = section(client, auth, sid, "A"), section(client, auth, sid, "B")
    moved = client.post(
        f"/api/v1/spaces/{sid}/portal/nodes/{b['id']}/move",
        json={"expected_revision": 1, "parent_id": None, "position": 0},
        headers=auth(),
    )
    assert moved.status_code == 200 and moved.json()["position"] == 0
    stale = client.post(
        f"/api/v1/spaces/{sid}/portal/nodes/{b['id']}/move",
        json={"expected_revision": 1, "parent_id": None, "position": 1},
        headers=auth(),
    )
    assert stale.status_code == 409
    assert [n["title"] for n in nodes(client, auth, "owner", sid)] == ["B", "A"]
    items = [
        add(
            client,
            auth,
            sid,
            kind="item",
            parent_id=a["id"],
            ref={"file_id": report},
            title=f"r{i}",
        ).json()["id"]
        for i in range(6)
    ]
    for node_id in items[:5]:
        assert (
            client.put(
                f"/api/v1/portal/marks/{node_id}",
                json={"pinned": True, "favorite": True},
                headers=auth(),
            ).status_code
            == 200
        )
    assert (
        client.put(
            f"/api/v1/portal/marks/{items[5]}", json={"pinned": True}, headers=auth()
        ).status_code
        == 409
    )
    home = client.get("/api/v1/portal/home", headers=auth()).json()
    assert len(home["pinned"]) == 5 and len(home["favorites"]) == 5

    assert (
        client.delete(f"/api/v1/spaces/{sid}/portal/nodes/{a['id']}", headers=auth()).status_code
        == 204
    )
    assert client.get("/api/v1/portal/home", headers=auth()).json()["pinned"] == []


def test_another_tenant_sees_nothing(portal):
    client, auth, sid, (report, _), sessions, tenant = portal
    top = section(client, auth, sid, "公开")
    item_id = add(
        client, auth, sid, kind="item", parent_id=top["id"], ref={"file_id": report}
    ).json()["id"]
    from modules.governance.tokens import issue_token

    other = {
        "Authorization": "Bearer "
        + issue_token(actor_type="user", actor_id="owner", role="admin", tenant_id=tenant + "_x")
    }
    assert client.get(f"/api/v1/portal/items/{item_id}", headers=other).status_code == 404
    assert client.get("/api/v1/portal/tree", headers=other).json()["spaces"] == [] or all(
        t["space_id"] != sid
        for t in client.get("/api/v1/portal/tree", headers=other).json()["spaces"]
    )
    assert client.get("/api/v1/portal/search?q=周报", headers=other).json()["items"] == []
    assert client.get(f"/api/v1/spaces/{sid}/portal", headers=other).status_code in (403, 404)
    assert (
        client.put(
            f"/api/v1/portal/marks/{item_id}", json={"favorite": True}, headers=other
        ).status_code
        == 404
    )
    with sessions() as s:
        s.info["tenant_id"] = tenant + "_x"
        assert s.scalars(select(PortalNode)).all() == [], "OWNED 按租户过滤"


def test_audience_options_are_for_maintainers_without_the_member_roster_permission(portal):
    client, auth, sid, *_ = portal
    got = client.get(f"/api/v1/spaces/{sid}/portal/audience-options", headers=auth("delegate"))
    assert got.status_code == 200, got.text
    body = got.json()
    assert {"reader", "delegate", "outsider", "owner"} <= {p["id"] for p in body["people"]}
    assert role_id(sid, "report_viewer") in {r["id"] for r in body["roles"]}

    assert client.get(f"/api/v1/spaces/{sid}/members", headers=auth("delegate")).status_code == 403
    assert (
        client.get(
            f"/api/v1/spaces/{sid}/portal/audience-options", headers=auth("reader")
        ).status_code
        == 403
    )


def test_ref_by_kind_and_code_resolves_to_the_production_projection(portal):

    client, auth, sid, *_ = portal
    top = section(client, auth, sid, "AI")
    missing = add(
        client, auth, sid, kind="item", parent_id=top["id"], ref={"kind": "dataapp", "code": "nope"}
    )
    assert missing.status_code == 400
    assert add(client, auth, sid, kind="item", parent_id=top["id"], ref={}).status_code == 422


def test_home_lists_mine_and_keeps_the_ai_origin_mark(portal):

    client, auth, sid, (report, _), *_ = portal
    top = section(client, auth, sid, "AI 页面")
    added = add(
        client,
        auth,
        sid,
        kind="item",
        parent_id=top["id"],
        ref={"file_id": report, "origin": "assistant"},
    )
    assert added.status_code == 200 and added.json()["ref"]["origin"] == "assistant"
    mine = client.get("/api/v1/portal/home", headers=auth()).json()["mine"]
    assert [h["node"]["id"] for h in mine] == [added.json()["id"]]
    assert client.get("/api/v1/portal/home", headers=auth("reader")).json()["mine"] == []
