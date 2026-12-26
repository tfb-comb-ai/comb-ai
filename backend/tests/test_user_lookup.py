from fastapi.testclient import TestClient
from sqlalchemy import text

from apps.api.deps import get_session
from apps.api.main import create_app
from modules.governance.tokens import issue_token
from tests.test_people_search import world  # noqa: F401


def _lookup(factory, tenant, actor, role, ids):

    with factory.begin() as s:
        s.execute(text("UPDATE app_user SET role=:r WHERE id=:u"), {"r": role, "u": actor})
    app = create_app()

    def sessions():
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = sessions
    token = issue_token(actor_type="user", actor_id=actor, role=role, tenant_id=tenant)
    with TestClient(app) as client:
        response = client.post(
            "/api/v1/users/lookup",
            json={"ids": ids},
            headers={"Authorization": "Bearer " + token},
        )
    assert response.status_code == 200, response.text
    return {row["id"]: row for row in response.json()}


def test_admin_gets_details_viewer_gets_name_only(world):  # noqa: F811
    factory, tenant, _other, ids = world
    full = _lookup(factory, tenant, ids["li"], "admin", [ids["zhang"], ids["off"]])
    zhang = full[ids["zhang"]]
    assert (zhang["kind"], zhang["display_name"]) == ("user", "张三")
    assert zhang["email"] == "san.zhang@corp.example"
    assert zhang["code"] == "san.zhang"
    assert zhang["sources"] == ["Microsoft"]
    assert full[ids["off"]]["enabled"] is False

    named = _lookup(factory, tenant, ids["li"], "viewer", [ids["zhang"]])[ids["zhang"]]
    assert named["display_name"] == "张三"
    assert (named["email"], named["code"], named["sources"], named["enabled"]) == (
        "",
        "",
        None,
        None,
    )


def test_other_tenant_ids_are_unknown(world):  # noqa: F811
    factory, tenant, other, ids = world

    rows = _lookup(factory, tenant, ids["li"], "admin", [ids["foreign"], "no-such-user"])
    assert rows[ids["foreign"]] == {
        "id": ids["foreign"],
        "kind": "unknown",
        "display_name": "",
        "code": "",
        "email": "",
        "sources": None,
        "enabled": None,
    }
    assert rows["no-such-user"]["kind"] == "unknown"

    back = _lookup(factory, other, ids["foreign"], "admin", [ids["zhang"]])
    assert back[ids["zhang"]]["kind"] == "unknown"


def test_system_actors_are_labelled(world):  # noqa: F811
    factory, tenant, _other, ids = world
    rows = _lookup(factory, tenant, ids["li"], "viewer", ["scheduler", "system", ids["li"]])
    assert rows["scheduler"]["kind"] == "system"
    assert rows["system"]["kind"] == "system"
    assert rows[ids["li"]]["display_name"] == "李四"
