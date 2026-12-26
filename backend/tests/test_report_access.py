from datetime import datetime
from uuid import uuid4

import pytest

from contracts.errors import ForbiddenError, InvalidRequestError
from contracts.query import NativeQueryRequest
from db.models import AppUser
from db.report_access_models import ReportAccessLog, ReportEmbedShare
from modules.governance import report_access as svc
from tests.test_report_library import create_report, dataapp_doc, deploy, library  # noqa: F401

HTML = '<script>shuzi.query({model_id:"demo_crowding", view:"crowding_v2", query:{}})</script>'


@pytest.fixture
def app_report(library):  # noqa: F811
    factory, owner, sid, _doc, client, auth = library
    code = "owner_" + uuid4().hex[:8]
    with factory.begin() as s:
        s.add(
            AppUser(id="owner", tenant_id=owner.tenant_id, code=code, role="viewer", auth_version=0)
        )
        s.flush()
        report = create_report(s, owner, sid, dataapp_doc(HTML), kind="dataapp", name="监控页")
        deploy(s, owner, report.id)
    yield factory, owner, sid, report.id, client, auth
    with factory.begin() as s:
        s.query(ReportAccessLog).filter(ReportAccessLog.tenant_id == owner.tenant_id).delete()
        s.query(ReportEmbedShare).filter(ReportEmbedShare.tenant_id == owner.tenant_id).delete()
        s.query(AppUser).filter(AppUser.tenant_id == owner.tenant_id).delete()


def _base(sid, fid):
    return f"/api/v1/spaces/{sid}/files/{fid}"


@pytest.mark.integration
def test_免登录分享_只认令牌_撤销即失效_并记访问(app_report):
    factory, owner, sid, fid, client, auth = app_report
    created = client.post(
        _base(sid, fid) + "/embeds", json={"mode": "sharer", "note": "官网"}, headers=auth()
    )
    assert created.status_code == 200, created.text
    body = created.json()
    token = body["token"]
    assert token.startswith("emb_") and body["path"] == f"/embed?t={token}" and body["active"]

    listed = client.get(_base(sid, fid) + "/embeds", headers=auth()).json()
    assert (
        listed[0]["token_hint"] == token[-6:]
        and "token" not in listed[0]
        and listed[0]["path"] == ""
    )

    got = client.get(
        "/api/v1/embed/report",
        headers={
            "X-Shuzi-Embed-Token": token,
            "X-Shuzi-Embed-Parent": "https://news.example.com",
            "User-Agent": "Mozilla/5.0 (iPhone) Safari",
        },
    )
    assert got.status_code == 200, got.text
    assert got.json()["html"] == HTML and got.json()["mode"] == "sharer"
    assert (
        client.get("/api/v1/embed/report", headers={"X-Shuzi-Embed-Token": "emb_wrong"}).status_code
        == 401
    )
    assert client.get("/api/v1/embed/report").status_code == 401

    log = client.get(_base(sid, fid) + "/access-log?days=7", headers=auth()).json()
    assert log["views"] == 1 and log["visitors"] == 1
    entry = log["recent"][0]
    assert entry["channel"] == "embed" and entry["share_mode"] == "sharer"
    assert entry["parent_origin"] == "https://news.example.com" and entry["visitor"].startswith(
        "免登录访客"
    )
    assert entry["device"] == "iPhone · Safari"
    assert any("news.example.com" in c["key"] for c in log["by_source"])

    assert (
        client.delete(_base(sid, fid) + f"/embeds/{body['id']}", headers=auth()).status_code == 204
    )
    assert (
        client.get("/api/v1/embed/report", headers={"X-Shuzi-Embed-Token": token}).status_code
        == 401
    )


@pytest.mark.integration
def test_限定网站_和_分享人停用(app_report):
    factory, owner, sid, fid, client, auth = app_report
    token = client.post(
        _base(sid, fid) + "/embeds",
        json={"mode": "sharer", "allowed_origins": ["https://a.example.com/"]},
        headers=auth(),
    ).json()["token"]
    other = client.get(
        "/api/v1/embed/report",
        headers={"X-Shuzi-Embed-Token": token, "X-Shuzi-Embed-Parent": "https://b.example.com"},
    )
    assert other.status_code == 403
    ok = client.get(
        "/api/v1/embed/report",
        headers={"X-Shuzi-Embed-Token": token, "X-Shuzi-Embed-Parent": "https://a.example.com"},
    )
    assert ok.status_code == 200
    with factory.begin() as s:
        s.query(AppUser).filter(AppUser.tenant_id == owner.tenant_id, AppUser.id == "owner").update(
            {"enabled": False}
        )
    assert (
        client.get(
            "/api/v1/embed/report",
            headers={"X-Shuzi-Embed-Token": token, "X-Shuzi-Embed-Parent": "https://a.example.com"},
        ).status_code
        == 401
    )


@pytest.mark.integration
def test_按访问者权限的分享要登录_没权限看不到(app_report):
    factory, owner, sid, fid, client, auth = app_report
    share = client.post(_base(sid, fid) + "/embeds", json={"mode": "viewer"}, headers=auth()).json()
    assert share["token"] is None and share["path"] == f"/embed?s={share['id']}"
    assert client.get(f"/api/v1/embed/shares/{share['id']}").status_code == 401
    mine = client.get(f"/api/v1/embed/shares/{share['id']}", headers=auth())
    assert mine.status_code == 200 and mine.json()["html"] == HTML

    assert client.get(
        f"/api/v1/embed/shares/{share['id']}", headers=auth("stranger")
    ).status_code in (403, 404)
    log = client.get(_base(sid, fid) + "/access-log", headers=auth()).json()
    assert log["recent"][0]["share_mode"] == "viewer" and log["recent"][0]["visitor"] == "owner"


@pytest.mark.integration
def test_另一租户拿不到分享(app_report):
    factory, owner, sid, fid, client, auth = app_report
    share = client.post(_base(sid, fid) + "/embeds", json={"mode": "viewer"}, headers=auth()).json()
    other = client.get(f"/api/v1/embed/shares/{share['id']}", headers=auth(different=True))
    assert other.status_code in (403, 404)
    assert client.get(_base(sid, fid) + "/embeds", headers=auth(different=True)).status_code in (
        403,
        404,
    )


@pytest.mark.integration
def test_平台内打开记一次访问_访问日志要编辑权(app_report):
    factory, owner, sid, fid, client, auth = app_report
    r = client.post(
        _base(sid, fid) + "/views",
        json={"channel": "app"},
        headers={**auth(), "X-Real-IP": "10.1.2.3", "X-Forwarded-For": "10.6.6.6"},
    )
    assert r.status_code == 204, r.text
    log = client.get(_base(sid, fid) + "/access-log", headers=auth()).json()
    assert log["views"] == 1 and log["recent"][0]["ip"] == "10.1.2.3"
    assert log["by_channel"][0]["key"] == "平台内" and len(log["daily"]) == 30
    assert client.get(_base(sid, fid) + "/access-log", headers=auth("stranger")).status_code in (
        403,
        404,
    )


@pytest.mark.integration
def test_只有数据应用能分享(library):  # noqa: F811
    factory, owner, sid, doc, client, auth = library
    with factory.begin() as s:
        report = create_report(s, owner, sid, doc)
    r = client.post(_base(sid, report.id) + "/embeds", json={"mode": "viewer"}, headers=auth())
    assert r.status_code == 400 and "数据应用" in r.text


def test_免登录查询只能落在报表用到的模型和视图上():
    scope = svc.embed_scope(HTML)
    q = {"measures": ["crowding_v2.x"]}
    ok = NativeQueryRequest(model_id="demo_crowding", view="crowding_v2", query=q)
    svc.check_embed_query(scope, ok)
    for bad in (
        NativeQueryRequest(model_id="finance", view="crowding_v2", query=q),
        NativeQueryRequest(model_id="demo_crowding", view="salary", query=q),
    ):
        with pytest.raises(ForbiddenError):
            svc.check_embed_query(scope, bad)


JOIN_HTML = (
    '<script>shuzi.query({model_id:"m_share", view:"v_share", query:{},'
    ' join:{table:"9sales_target", on:[{member:"v_share.region", column:"region"}]}})</script>'
)


def _join_request(table="9sales_target", **query):
    return NativeQueryRequest(
        model_id="m_share",
        view="v_share",
        query={"dimensions": ["v_share.region"], **query},
        join={"table": table, "on": [{"member": "v_share.region", "column": "region"}]},
    )


def test_免登录查询关联的数据表也要是报表用到的():
    scope = svc.embed_scope(JOIN_HTML)
    svc.check_embed_query(scope, _join_request())
    with pytest.raises(ForbiddenError) as denied:
        svc.check_embed_query(scope, _join_request("salary_detail"))

    assert all(word not in str(denied.value) for word in ("salary_detail", "region"))

    with pytest.raises(ForbiddenError):
        svc.check_embed_query(
            svc.embed_scope(JOIN_HTML.replace("9sales_target", "x")), _join_request()
        )


def test_免登录明细查询要报表的导出权限():
    scope = svc.embed_scope(JOIN_HTML)
    q = {"dimensions": ["v_share.region"], "ungrouped": True}
    detail = NativeQueryRequest(model_id="m_share", view="v_share", query=q)
    with pytest.raises(ForbiddenError):
        svc.check_embed_query(scope, detail, can_export=False)
    svc.check_embed_query(scope, detail, can_export=True)


@pytest.fixture
def join_report(app_report, monkeypatch):

    from apps.api import runtime

    factory, owner, sid, _fid, client, auth = app_report
    with factory.begin() as s:
        report = create_report(s, owner, sid, dataapp_doc(JOIN_HTML), kind="dataapp", name="关联")
        deploy(s, owner, report.id)
    token = client.post(
        _base(sid, report.id) + "/embeds", json={"mode": "sharer"}, headers=auth()
    ).json()["token"]
    sent: list[NativeQueryRequest] = []
    state: dict = {"raises": None}

    class Fake:
        def run_native(self, _session, request):
            sent.append(request)
            raise state["raises"]

    monkeypatch.setattr(runtime, "get_query_service", lambda: Fake())

    def query(body):
        return client.post("/api/v1/embed/query", headers={"X-Shuzi-Embed-Token": token}, json=body)

    return query, sent, state


@pytest.mark.integration
def test_免登录取数带报表没用到的数据表被拒(join_report):
    query, sent, _state = join_report
    r = query(
        _join_request("salary_detail").model_dump(mode="json", by_alias=True, exclude_none=True)
    )
    assert r.status_code == 403 and "salary_detail" not in r.text, r.text
    assert sent == []


@pytest.mark.integration
def test_免登录取数关联表的键重复_报错不带列名和键值(join_report):
    from contracts.errors import InvalidQueryError

    query, sent, state = join_report
    state["raises"] = InvalidQueryError(
        "数据表 9sales_target 里关联键（region）有重复，共 1 组，例如：华东区（2 行）"
    )
    r = query(_join_request().model_dump(mode="json", by_alias=True, exclude_none=True))
    assert r.status_code == 422 and sent, r.text
    assert all(word not in r.text for word in ("region", "华东区", "9sales_target")), r.text


@pytest.mark.integration
def test_免登录取数成员写错_报错不列相近的名字(join_report):
    from contracts.errors import InvalidQueryError

    query, sent, state = join_report
    state["raises"] = InvalidQueryError("成员 v_share.salry 不在视图里，相近的有 v_share.salary")
    body = {"model_id": "m_share", "view": "v_share", "query": {"measures": ["v_share.salry"]}}
    r = query(body)
    assert r.status_code == 422 and sent and "salary" not in r.text, r.text
    assert r.json()["error"]["message"] == svc.EMBED_QUERY_FAILED


@pytest.mark.integration
def test_免登录取数带旧发布编号_读当前发布(join_report):
    from contracts.errors import InvalidQueryError

    query, sent, state = join_report
    state["raises"] = InvalidQueryError("x")
    body = _join_request().model_dump(mode="json", by_alias=True, exclude_none=True) | {
        "release_id": "old-release",
        "snapshot_set_id": "a" * 64,
    }
    query(body)
    assert sent and sent[0].release_id is None and sent[0].snapshot_set_id is None


@pytest.mark.integration
def test_别的租户问分享_看不出报表在不在(app_report):
    factory, owner, sid, fid, client, auth = app_report
    real = client.get(_base(sid, fid) + "/embeds", headers=auth(different=True))
    ghost = client.get(_base(sid, str(uuid4())) + "/embeds", headers=auth(different=True))
    assert real.status_code == ghost.status_code == 404
    assert real.json()["error"]["message"] == ghost.json()["error"]["message"]


def test_允许嵌入的网站要写成来源():
    assert svc.normalize_origins([" https://A.com/ ", "http://b.cn:8080", ""]) == [
        "https://a.com",
        "http://b.cn:8080",
    ]
    with pytest.raises(InvalidRequestError):
        svc.normalize_origins(["javascript:alert(1)"])
    assert svc.device_of("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Edg/120") == "Windows · Edge"


def _switch(client, auth, sid, fid, disabled):
    url = f"/api/v1/spaces/{sid}/resources/report/{fid}/access"
    revision = client.get(url, headers=auth()).json()["revision"]
    got = client.put(
        url + "/switches",
        json={"expected_revision": revision, "disabled_actions": disabled},
        headers=auth(),
    )
    assert got.status_code == 200, got.text


@pytest.mark.integration
def test_报表关掉分享_不能新建链接_已有链接暂停_打开后恢复(app_report):
    factory, owner, sid, fid, client, auth = app_report
    token = client.post(
        _base(sid, fid) + "/embeds", json={"mode": "sharer"}, headers=auth()
    ).json()["token"]
    headers = {"X-Shuzi-Embed-Token": token}
    first = client.get("/api/v1/embed/report", headers=headers)
    assert first.status_code == 200, first.text
    exported = first.json()["can_export"]

    _switch(client, auth, sid, fid, ["share"])
    refused = client.post(_base(sid, fid) + "/embeds", json={"mode": "sharer"}, headers=auth())
    assert refused.status_code == 403, refused.text
    assert client.get("/api/v1/embed/report", headers=headers).status_code == 404

    _switch(client, auth, sid, fid, ["export"])
    again = client.get("/api/v1/embed/report", headers=headers)
    assert again.status_code == 200, again.text

    assert again.json()["can_export"] is False
    _switch(client, auth, sid, fid, [])
    assert client.get("/api/v1/embed/report", headers=headers).json()["can_export"] == exported


@pytest.mark.integration
def test_免登录分享默认不给分享人姓名_默认90天(app_report):

    factory, owner, sid, fid, client, auth = app_report
    body = client.post(_base(sid, fid) + "/embeds", json={"mode": "sharer"}, headers=auth()).json()
    assert body["hide_sharer"] is True
    days = (datetime.fromisoformat(body["expires_at"]) - svc._now()).days
    assert 88 <= days <= 90
    got = client.get("/api/v1/embed/report", headers={"X-Shuzi-Embed-Token": body["token"]})
    assert got.status_code == 200 and got.json()["shared_by"] == ""
    assert owner.actor_id not in got.text

    shown = client.post(
        _base(sid, fid) + "/embeds",
        json={"mode": "sharer", "expires_days": None, "hide_sharer": False},
        headers=auth(),
    ).json()
    assert shown["expires_at"] is None and shown["hide_sharer"] is False
    got = client.get("/api/v1/embed/report", headers={"X-Shuzi-Embed-Token": shown["token"]})
    assert got.json()["shared_by"] != ""


@pytest.mark.integration
def test_要登录的分享默认显示分享人_可隐藏_默认不过期(app_report):
    factory, owner, sid, fid, client, auth = app_report
    share = client.post(_base(sid, fid) + "/embeds", json={"mode": "viewer"}, headers=auth()).json()
    assert share["hide_sharer"] is False and share["expires_at"] is None
    got = client.get(f"/api/v1/embed/shares/{share['id']}", headers=auth()).json()
    assert got["shared_by"] != ""
    hidden = client.post(
        _base(sid, fid) + "/embeds", json={"mode": "viewer", "hide_sharer": True}, headers=auth()
    ).json()
    got = client.get(f"/api/v1/embed/shares/{hidden['id']}", headers=auth()).json()
    assert got["shared_by"] == ""
