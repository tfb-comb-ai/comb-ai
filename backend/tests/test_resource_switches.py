import pytest

from tests import test_folder_authorization as folders

authorization_api = folders.authorization_api
tree = folders.tree
pytestmark = pytest.mark.integration


def switches_url(tree, kind, rid):
    return folders.url(tree, kind, rid) + "/switches"


def set_switches(tree, kind, rid, disabled, actor="owner", revision=None, admin=False):
    client, auth = tree[:2]
    if revision is None:
        revision = client.get(folders.url(tree, kind, rid), headers=auth()).json()["revision"]
    return client.put(
        switches_url(tree, kind, rid),
        headers=auth(actor, admin=admin),
        json={"expected_revision": revision, "disabled_actions": disabled},
    )


def allowed(tree, kind, rid, actor="owner", admin=False):
    client, auth = tree[:2]
    got = client.get(folders.url(tree, kind, rid), headers=auth(actor, admin=admin))
    assert got.status_code == 200, got.text
    return got.json()


def member(tree, user):
    client, auth, sid = tree[:3]
    client.get("/api/v1/spaces", headers=auth(user))
    got = client.put(f"/api/v1/spaces/{sid}/members/{user}", json={"actions": []}, headers=auth())
    assert got.status_code == 200, got.text


GRANTS = [
    folders.grant("reader", ["view", "export", "copy"], scope="self"),
    folders.grant("owner", ["view", "export", "copy"], scope="self"),
]


def test_关掉导出_所有者和被授权的人都不能导出_打开后恢复(tree):
    client, auth, sid, ids = tree[:4]
    rid = ids["report"]
    folders.role(tree, "reader", ["reports.export"])
    assert folders.save(tree, "report", rid, grants=GRANTS).status_code == 200
    assert "export" in allowed(tree, "report", rid)["allowed_actions"]
    before = allowed(tree, "report", rid)
    assert before["switchable_actions"] == ["export", "share", "copy"]
    assert before["disabled_actions"] == []
    assert "export" in folders.access(tree, "report", rid)["allowed_actions"]

    saved = set_switches(tree, "report", rid, ["export"])
    assert saved.status_code == 200, saved.text
    assert saved.json()["disabled_actions"] == ["export"]

    owner = allowed(tree, "report", rid)
    assert "export" not in owner["allowed_actions"] and "view" in owner["allowed_actions"]
    decision = next(d for d in owner["explanation"] if d["action"] == "export")
    assert decision["reason_key"] == "element_disabled"

    reader = folders.access(tree, "report", rid)
    assert "export" not in reader["allowed_actions"] and "view" in reader["allowed_actions"]

    check = client.get(
        f"/api/v1/spaces/{sid}/resources/report/{rid}/export-check", headers=auth("reader")
    )
    assert check.status_code == 403, check.text

    assert folders.save(tree, "report", rid, grants=GRANTS).status_code == 200
    assert allowed(tree, "report", rid)["disabled_actions"] == ["export"]

    assert set_switches(tree, "report", rid, []).status_code == 200
    assert "export" in allowed(tree, "report", rid)["allowed_actions"]
    assert "export" in folders.access(tree, "report", rid)["allowed_actions"]


def test_平台管理员也受开关约束(tree):
    rid = tree[3]["report"]
    member(tree, "boss")
    grants = [folders.grant("boss", ["view", "export", "copy"], scope="self")]
    assert folders.save(tree, "report", rid, grants=grants).status_code == 200
    assert "export" in allowed(tree, "report", rid, "boss", admin=True)["allowed_actions"]
    assert set_switches(tree, "report", rid, ["export", "copy"]).status_code == 200
    admin = allowed(tree, "report", rid, "boss", admin=True)
    assert "export" not in admin["allowed_actions"] and "copy" not in admin["allowed_actions"]

    assert set_switches(tree, "report", rid, [], actor="boss", admin=True).status_code == 200
    assert "export" in allowed(tree, "report", rid, "boss", admin=True)["allowed_actions"]


def test_只有管理授权的人能改_类型不支持的操作和过期版本被拒(tree):
    ids = tree[3]
    folders.role(tree, "reader", ["reports.view"])
    denied = set_switches(tree, "report", ids["report"], ["export"], actor="reader")
    assert denied.status_code in (403, 404), denied.text

    bad = set_switches(tree, "table", ids["table"], ["share"])
    assert bad.status_code == 400, bad.text

    assert set_switches(tree, "folder", ids["root"], ["export"]).status_code == 400
    stale = set_switches(tree, "report", ids["report"], ["export"], revision=99)
    assert stale.status_code == 409, stale.text


@pytest.mark.parametrize("kind", ["model", "table", "collection"])
def test_模型数据集表资产_关掉导出后不能导出(tree, kind):
    rid = tree[3][kind]
    assert "export" in allowed(tree, kind, rid)["allowed_actions"]
    assert set_switches(tree, kind, rid, ["export"]).status_code == 200
    assert "export" not in allowed(tree, kind, rid)["allowed_actions"]
    assert set_switches(tree, kind, rid, []).status_code == 200
