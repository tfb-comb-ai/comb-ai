from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from apps.api.routers.mcp import GOVERNANCE_TOOLS, TOOL_SCOPES
from contracts.errors import AppError, ForbiddenError, NotFoundError
from contracts.mcp_oauth import SCOPE_QUERY
from contracts.query import QueryJoin
from db.authorization_models import ResourcePolicy
from modules.cube_gateway import joining
from modules.governance import cube_context, table_access, table_describe
from modules.governance.tokens import Principal
from tests import test_row_policy_values as base
from tests.test_data_scope import allow, api, headers  # noqa: F401
from tests.test_row_policy_values import TENANT, Env

env = base.env

pytestmark = pytest.mark.integration


def who(env: Env, key: str) -> Principal:
    return Principal(actor_type="user", actor_id=env.users[key].id, role="viewer", tenant_id=TENANT)


def rows(env: Env) -> None:
    t = env.tag
    env.publish([(f"zhangsan{t}", "C1"), (f"lisi{t}", "C1"), (f" wang{t} ", "C2")])


def test_join_resolver_bound_on_the_session_checks_table_use(env: Env) -> None:
    rows(env)
    allow(env, "zhang", ["tables.use"])
    cube_context.bind(env.s, who(env, "zhang"))
    resolve = env.s.info[joining.TABLE_RESOLVER]
    file = resolve(env.s, env.table.id)
    assert file.path.is_file() and file.version_id == "v1"
    assert [c.name for c in file.columns] == ["person", "company"]

    out, _, stats = joining.apply(
        env.s,
        [{"v.person": f"wang{env.tag}", "v.amount": "1"}],
        {
            "measures": {"v.amount": {"type": "number"}},
            "dimensions": {"v.person": {"type": "string"}},
        },
        QueryJoin.model_validate(
            {
                "table": env.table.id,
                "on": [{"member": "v.person", "column": "person"}],
                "columns": ["company"],
            }
        ),
        model={"cubes": [], "views": []},
        view="v",
        post_columns=set(),
        order=[],
        partial=False,
        timeout=10,
    )
    assert out[0][f"{env.table.id}.company"] == "C2" and stats.matched == 1


def test_without_table_use_or_outside_the_space_the_join_is_refused(env: Env) -> None:
    rows(env)

    cube_context.bind(env.s, who(env, "li"))
    with pytest.raises(NotFoundError, match="不存在或无权使用"):
        env.s.info[joining.TABLE_RESOLVER](env.s, env.table.id)
    with pytest.raises(NotFoundError):
        table_access.table_file(env.s, who(env, "li"), "no_such_table")

    allow(env, "zhang", ["tables.use"])
    env.s.add(
        ResourcePolicy(space_id=env.space.id, kind="table", resource_id=env.table.id, inherit=False)
    )
    env.s.flush()
    cube_context.bind(env.s, who(env, "zhang"))
    with pytest.raises(ForbiddenError):
        env.s.info[joining.TABLE_RESOLVER](env.s, env.table.id)
    assert table_access.can_use(env.s, who(env, "zhang"), env.table.id) is False


def test_table_in_the_recycle_bin_is_not_usable(env: Env) -> None:
    from datetime import UTC, datetime

    rows(env)
    allow(env, "zhang", ["tables.use"])
    assert table_access.can_use(env.s, who(env, "zhang"), env.table.id) is True
    env.table.deleted_at = datetime.now(UTC)
    env.s.flush()
    assert table_access.can_use(env.s, who(env, "zhang"), env.table.id) is False


def test_table_describe_lists_columns_examples_and_key_candidates(env: Env) -> None:
    rows(env)
    allow(env, "zhang", ["tables.use"])
    out = table_describe.call(env.s, who(env, "zhang"), {"table": env.table.id}, space_id=None)
    assert out["table"] == env.table.id and out["rows"] == 3 and out["version"] == "v1"
    person, company = out["columns"]
    assert person["name"] == "person" and person["unique"] is True and person["nulls"] == 0
    assert company["unique"] is False and sorted(company["examples"]) == ["C1", "C2"]
    assert out["key_candidates"] == ["person"]
    assert out["space_id"] == env.space.id and out["space"]["id"] == env.space.id
    assert env.table.id in out["usage"]
    with pytest.raises(AppError):
        table_describe.call(env.s, who(env, "li"), {"table": env.table.id}, space_id=None)
    with pytest.raises(AppError, match="Unknown arguments"):
        table_describe.call(
            env.s, who(env, "zhang"), {"table": env.table.id, "x": 1}, space_id=None
        )
    with pytest.raises(AppError, match="数据表编号"):
        table_describe.call(env.s, who(env, "zhang"), {"table": "a.b"}, space_id=None)


def test_table_describe_carries_the_owners_notes_for_the_ai(env: Env, api: TestClient) -> None:  # noqa: F811

    rows(env)
    allow(env, "zhang", ["tables.use"])
    env.table.description = "本地文件上传: 工作簿1.xlsx"
    env.table.knowledge = "人员归属公司的对照表；C2 是已关停的公司"
    env.table.value_labels = {"company": {"C1": "总部", "C2": "华东分公司（已关停）"}}
    env.table.columns = [
        {**c, "description": "工号前缀小写"} if c["column"] == "person" else c
        for c in env.table.columns
    ]
    env.s.flush()
    out = table_describe.call(env.s, who(env, "zhang"), {"table": env.table.id}, space_id=None)
    assert out["description"] == "本地文件上传: 工作簿1.xlsx"
    assert out["knowledge"] == "人员归属公司的对照表；C2 是已关停的公司"
    person, company = out["columns"]
    assert person["description"] == "工号前缀小写" and person["values"] == {}
    assert company["values"] == {"C1": "总部", "C2": "华东分公司（已关停）"}
    assert company["distinct"] == 2 and company["min"] is None
    assert person["physical_type"] == "VARCHAR"
    assert "knowledge" in table_describe.TOOL["description"]

    page = api.get(f"/api/v1/table-data/{env.table.id}/profile", headers=headers(env, "zhang"))
    assert page.status_code == 200, page.text
    body = page.json()
    assert body["knowledge"] == out["knowledge"] and body["rows"] == 3
    assert body["columns"][1]["values"] == company["values"]
    denied = api.get(f"/api/v1/table-data/{env.table.id}/profile", headers=headers(env, "li"))
    assert denied.status_code in (403, 404)


def test_table_describe_is_registered_in_the_query_scope() -> None:
    assert table_describe.NAME in GOVERNANCE_TOOLS
    assert TOOL_SCOPES[table_describe.NAME] == SCOPE_QUERY


def test_data_scope_answers_tables_only_when_asked(env: Env, api: TestClient) -> None:  # noqa: F811
    rows(env)
    allow(env, "zhang", ["tables.use", "models.use"])
    url = f"/api/v1/spaces/{env.space.id}/data-scope"
    asked = api.post(
        url, json={"table_ids": [env.table.id, "no_such_table"]}, headers=headers(env, "zhang")
    )
    assert asked.status_code == 200, asked.text
    assert asked.json() == {
        "scopes": {},
        "tables": {env.table.id: "table:ok", "no_such_table": None},
    }
    env.s.add(
        ResourcePolicy(space_id=env.space.id, kind="table", resource_id=env.table.id, inherit=False)
    )
    env.s.flush()
    refused = api.post(url, json={"table_ids": [env.table.id]}, headers=headers(env, "zhang"))
    assert refused.json()["tables"] == {env.table.id: None}

    old = api.post(url, json={"model_ids": ["m_nope"]}, headers=headers(env, "zhang"))
    assert old.status_code == 200 and old.json() == {"scopes": {"m_nope": None}}
    assert api.post(url, json={}, headers=headers(env, "zhang")).status_code == 422
