from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import Mock

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session, sessionmaker

from contracts.semantic_model import PublishedSemanticModel
from core.settings import get_settings
from modules.cube_gateway import mcp
from modules.governance import mcp_spaces
from modules.governance.tokens import Principal


def _published(model_id: str, space: str | None) -> PublishedSemanticModel:
    return PublishedSemanticModel(
        id=model_id,
        name=model_id,
        semantic_revision="r",
        views=[],
        release_id="rel",
        artifact_id="art",
        members=[],
        space_id=space,
        space_name="个人空间" if space else None,
    )


def test_model_list_carries_a_space_object_next_to_the_old_fields() -> None:

    asked: list[set[str]] = []

    def describe(ids: set[str]) -> dict[str, dict[str, Any]]:
        asked.append(set(ids))
        return {
            i: {"id": i, "name": "个人空间", "kind": "personal", "mine": i == "s1",
                "display_name": "我的个人空间" if i == "s1" else f"其他成员的个人空间（{i}）"}
            for i in ids
        }  # fmt: skip

    service = Mock()
    service.published_native_models.return_value = [
        _published("a", "s1"),
        _published("b", "s2"),
        _published("c", "s1"),
        _published("shared", None),
    ]
    session = SimpleNamespace(info={mcp.SPACE_REFS: describe})
    call = SimpleNamespace(id=1, method="tools/call", params={"name": "cube_list_models"})
    items = mcp.dispatch(call, session, service)["structuredContent"]["items"]
    by_id = {m["id"]: m for m in items}
    assert asked == [{"s1", "s2"}], "按空间编号批量查一次，不每个模型查一次"
    assert by_id["a"]["space"]["display_name"] == "我的个人空间"
    assert by_id["b"]["space"]["display_name"] == "其他成员的个人空间（s2）"
    assert by_id["a"]["space_id"] == "s1" and by_id["a"]["space_name"] == "个人空间"
    assert by_id["shared"]["space"] is None and by_id["shared"]["space_id"] is None

    bare = mcp.dispatch(call, object(), service)["structuredContent"]["items"]
    assert all(m["space"] is None for m in bare)


def test_the_assistant_sees_the_tool_definitions_word_for_word_as_before() -> None:

    from apps.api.routers.mcp import all_tools

    tools = {t["name"]: t for t in all_tools()}
    listed = tools["cube_list_models"]
    assert "space_list" in listed["description"]
    assert mcp.for_assistant(listed)["description"] == (
        "List the semantic models you can use: id, name, description, and the measure / "
        "dimension counts of each view. search matches model names, descriptions, member "
        "names and synonyms; matching members are listed in matched. Get member details with "
        "cube_get_metadata."
    )
    space_arg = tools["code_list"]["inputSchema"]["properties"]["space_id"]
    assert "space_list" in space_arg["description"]
    own = mcp.for_assistant(tools["code_list"])["inputSchema"]["properties"]["space_id"]
    assert own["description"] == "Space id."
    assert "space_list" not in json.dumps(mcp.for_assistant(tools["report_search"]))

    assert mcp.for_assistant(tools["cube_values"]) is tools["cube_values"]


def test_space_list_is_a_read_only_query_tool_the_assistant_does_not_get() -> None:
    from apps.api.routers.mcp import ASSISTANT_HIDDEN, TOOL_SCOPES
    from contracts.mcp_oauth import SCOPE_QUERY

    assert TOOL_SCOPES[mcp_spaces.NAME] == SCOPE_QUERY
    assert mcp_spaces.NAME in ASSISTANT_HIDDEN


@pytest.fixture
def world() -> Iterator[SimpleNamespace]:

    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:  # pragma: no cover - 没有库时跳过
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    factory = sessionmaker(engine, expire_on_commit=False)
    tenant = "mcpsp_" + uuid.uuid4().hex[:10]
    ids = {k: str(uuid.uuid4()) for k in ("mine", "zhang", "ops", "fin", "old")}
    with factory.begin() as s:
        rows = [
            (ids["mine"], "个人空间", "personal", "me"),
            (ids["zhang"], "个人空间", "personal", "zhang"),
            (ids["ops"], "资产运营", "team", "zhang"),
            (ids["fin"], "财务", "team", "zhang"),
            (ids["old"], "旧项目", "team", "me"),
        ]
        for sid, name, kind, owner in rows:
            s.execute(
                text(
                    "INSERT INTO workspace (id, tenant_id, name, kind, owner_id, archived) "
                    "VALUES (:i, :t, :n, :k, :o, :a)"
                ),
                {"i": sid, "t": tenant, "n": name, "k": kind, "o": owner, "a": sid == ids["old"]},
            )
        for user, name in (("me", "我自己"), ("zhang", "张三")):
            s.execute(
                text(
                    "INSERT INTO workspace_person (tenant_id, user_id, display_name) "
                    "VALUES (:t, :u, :n)"
                ),
                {"t": tenant, "u": user, "n": name},
            )
        ops = ids["ops"]
        s.execute(
            text(
                "INSERT INTO workspace_member (space_id, user_id, actions) VALUES (:s, 'me', '[]')"
            ),
            {"s": ops},
        )
        for role, name in (("r1", "报表编辑员X"), ("r2", "数据分析师X")):
            s.execute(
                text("INSERT INTO workspace_role (space_id, id, name) VALUES (:s, :r, :n)"),
                {"s": ops, "r": role, "n": name},
            )
        s.execute(
            text(
                "INSERT INTO workspace_member_role (space_id, user_id, role_id) "
                "VALUES (:s, 'me', 'r1')"
            ),
            {"s": ops},
        )
        s.execute(
            text("INSERT INTO workspace_group (space_id, id, name) VALUES (:s, 'g1', '分析组')"),
            {"s": ops},
        )
        s.execute(
            text(
                "INSERT INTO workspace_group_member (space_id, group_id, user_id) "
                "VALUES (:s, 'g1', 'me')"
            ),
            {"s": ops},
        )
        s.execute(
            text(
                "INSERT INTO workspace_group_role (space_id, group_id, role_id) "
                "VALUES (:s, 'g1', 'r2')"
            ),
            {"s": ops},
        )
    try:
        yield SimpleNamespace(factory=factory, tenant=tenant, ids=ids)
    finally:
        with engine.begin() as conn:
            conn.execute(text("DELETE FROM workspace WHERE tenant_id = :t"), {"t": tenant})
            conn.execute(text("DELETE FROM workspace_person WHERE tenant_id = :t"), {"t": tenant})
        engine.dispose()
        get_settings.cache_clear()


def _who(world: SimpleNamespace, user: str, *, admin: bool = False) -> Principal:
    return Principal(
        actor_type="user",
        actor_id=user,
        role="admin" if admin else "viewer",
        tenant_id=world.tenant,
    )


def _list(
    session: Session,
    principal: Principal,
    *,
    people: bool = False,
    current: str | None = None,
    **arguments: Any,
) -> dict[str, Any]:
    session.info[mcp_spaces.PEOPLE_INFO] = people
    session.info.pop(mcp.SPACE_REFS, None)
    return mcp_spaces.call(session, principal, arguments, space_id=current)


@pytest.mark.integration
def test_a_member_sees_own_spaces_and_who_owns_them(world: SimpleNamespace) -> None:
    ids = world.ids
    with world.factory() as session:
        out = _list(session, _who(world, "me"))
    by_id = {s["id"]: s for s in out["spaces"]}

    assert set(by_id) == {ids["mine"], ids["ops"], ids["old"]}
    mine = by_id[ids["mine"]]
    assert mine == {
        "id": ids["mine"],
        "name": "个人空间",
        "kind": "personal",
        "mine": True,
        "display_name": "我的个人空间",
        "owner": "我",
        "access": "owner",
        "roles": [],
    }
    ops = by_id[ids["ops"]]
    assert ops["display_name"] == "资产运营" and ops["mine"] is False
    assert ops["access"] == "member" and "owner" not in ops, "团队空间不报主人"

    assert ops["roles"] == sorted(["数据分析师X", "报表编辑员X"])
    assert by_id[ids["old"]]["archived"] is True and by_id[ids["old"]]["access"] == "owner"

    assert [s["id"] for s in out["spaces"]] == [ids["mine"], ids["ops"], ids["old"]]
    assert "id" in out["note"]


@pytest.mark.integration
def test_an_admin_sees_everyones_personal_space_told_apart_without_names(
    world: SimpleNamespace,
) -> None:

    ids = world.ids
    with world.factory() as session:
        out = _list(session, _who(world, "boss", admin=True))
    by_id = {s["id"]: s for s in out["spaces"]}
    assert set(by_id) == set(ids.values())
    zhang = by_id[ids["zhang"]]
    assert zhang["display_name"] == f"其他成员的个人空间（{ids['zhang'][:8]}）"
    assert zhang["owner"] == "其他成员" and zhang["mine"] is False and zhang["access"] == "admin"
    me = by_id[ids["mine"]]
    assert me["display_name"] == f"其他成员的个人空间（{ids['mine'][:8]}）"
    assert me["display_name"] != zhang["display_name"], "同名的个人空间也要分得清"
    dumped = json.dumps(out, ensure_ascii=False)
    for secret in ("张三", "我自己", '"zhang"', '"me"'):
        assert secret not in dumped, secret

    kinds = [s["kind"] for s in out["spaces"]]
    assert kinds == sorted(kinds, key=lambda k: k != "team")


@pytest.mark.integration
def test_with_people_info_on_the_owners_name_is_shown(world: SimpleNamespace) -> None:
    ids = world.ids
    with world.factory() as session:
        out = _list(session, _who(world, "boss", admin=True), people=True)
    by_id = {s["id"]: s for s in out["spaces"]}
    assert by_id[ids["zhang"]]["display_name"] == "个人空间（张三）"
    assert by_id[ids["zhang"]]["owner"] == "张三"
    assert by_id[ids["mine"]]["display_name"] == "个人空间（我自己）"

    assert '"zhang"' not in json.dumps(out, ensure_ascii=False)


@pytest.mark.integration
def test_filters_current_and_limit(world: SimpleNamespace) -> None:
    ids = world.ids
    boss = _who(world, "boss", admin=True)
    with world.factory() as session:
        team = _list(session, boss, kind="team")
        assert {s["kind"] for s in team["spaces"]} == {"team"} and len(team["spaces"]) == 3
        found = _list(session, boss, search="资产")
        assert [s["id"] for s in found["spaces"]] == [ids["ops"]]

        assert _list(session, boss, search="张三")["spaces"] == []
        assert [s["id"] for s in _list(session, boss, people=True, search="张三")["spaces"]] == [
            ids["zhang"]
        ]

        bound = _list(session, _who(world, "me"), current=ids["ops"])
        assert bound["spaces"][0]["id"] == ids["ops"] and bound["spaces"][0]["current"] is True
        assert len(bound["spaces"]) == 3
        assert sum(1 for s in bound["spaces"] if s.get("current")) == 1
        cut = _list(session, boss, limit=2)
        assert len(cut["spaces"]) == 2 and "5 spaces" in cut["truncated"]
        from contracts.errors import InvalidRequestError

        for bad in ({"kind": "x"}, {"limit": 0}, {"space_id": ids["ops"]}):
            with pytest.raises(InvalidRequestError):
                _list(session, boss, **bad)


@pytest.mark.integration
def test_space_refs_batch_and_stay_in_the_callers_tenant(world: SimpleNamespace) -> None:

    ids = world.ids
    with world.factory() as session:
        session.info[mcp_spaces.PEOPLE_INFO] = False
        refs = mcp_spaces.of(session, _who(world, "me"))
        assert mcp_spaces.of(session, _who(world, "me")) is refs
        got = refs.many([ids["mine"], ids["zhang"], "nope", None])
        assert set(got) == {ids["mine"], ids["zhang"]}
        assert got[ids["mine"]]["display_name"] == "我的个人空间"
        assert set(got[ids["zhang"]]) == {"id", "name", "kind", "mine", "display_name"}
        other = mcp_spaces.of(session, Principal(actor_type="user", actor_id="me", role="viewer",
                                                 tenant_id=world.tenant + "_x"))  # fmt: skip
        assert other is not refs and other.many([ids["mine"]]) == {}


@pytest.fixture
def http() -> Iterator[SimpleNamespace]:
    from fastapi.testclient import TestClient

    from apps.api.deps import get_session
    from apps.api.main import create_app
    from modules.governance.tokens import issue_token

    get_settings.cache_clear()
    engine = create_engine(get_settings().database_url)
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:  # pragma: no cover
        pytest.skip(f"无可用 PostgreSQL：{exc}")
    factory = sessionmaker(engine, expire_on_commit=False)
    app = create_app()

    def session_dependency() -> Iterator[Session]:
        with factory.begin() as session:
            yield session

    app.dependency_overrides[get_session] = session_dependency

    user = "mcpsp_" + uuid.uuid4().hex[:10]
    token = issue_token(actor_type="user", actor_id=user, role="viewer")
    with TestClient(app) as client:
        made = client.get("/api/v1/spaces", headers={"Authorization": f"Bearer {token}"})
        assert made.status_code == 200, made.text
        yield SimpleNamespace(client=client, token=token, user=user)
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM workspace WHERE owner_id = :u"), {"u": user})
        conn.execute(text("DELETE FROM workspace_person WHERE user_id = :u"), {"u": user})
    engine.dispose()
    get_settings.cache_clear()


def _rpc(h: SimpleNamespace, method: str, params: dict, **headers: str) -> dict:
    response = h.client.post(
        "/api/v1/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
        headers={"Authorization": f"Bearer {h.token}", **headers},
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


@pytest.mark.integration
def test_external_clients_get_space_list_and_the_assistant_does_not(http: SimpleNamespace) -> None:
    listed = {t["name"]: t for t in _rpc(http, "tools/list", {})["tools"]}
    assert listed["space_list"]["annotations"]["readOnlyHint"] is True
    own = {t["name"] for t in _rpc(http, "tools/list", {}, **{"X-Shuzi-Via": "assistant"})["tools"]}
    assert "space_list" not in own and "cube_list_models" in own
    result = _rpc(http, "tools/call", {"name": "space_list", "arguments": {}})
    [mine] = result["structuredContent"]["spaces"]
    assert mine["kind"] == "personal" and mine["display_name"] == "我的个人空间"
    assert http.user not in json.dumps(result, ensure_ascii=False), "用户编号不出站"

    bad = _rpc(http, "tools/call", {"name": "space_list", "arguments": {"kind": "x"}})
    assert bad["isError"] is True
